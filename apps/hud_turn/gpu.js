'use strict';
/**
 * gpu.js - the arrow drawn by the car's GPU: a mesh layer of cluster-render over the picture's place on the HUD.
 *
 * The geometry is made once and never changes (the service takes new geometry once a second at most): a band of
 * N points with its two sides and walls, and the head as a small prism. Where they lie comes from uniforms: the
 * way (scene.wayOf, the same as the CPU picture) sampled at N points, the head's base and direction. The vertex
 * shader puts them on the road with the same camera as scene.project, so the GPU arrow sits exactly where the
 * CPU one would; the fragment shader makes the style (a glowing band with a spine, moving chevrons, a raised 3D
 * arrow, a thin line). The chevrons move by u_phase, sent with every tick (only that number).
 * Everything else on the picture (the distance, the road, the ring's exits, the streets) stays an image layer
 * under it (hud.js).
 *
 *   const g = new GpuArrow(cr, log);
 *   g.place(rect)            the layer's rect on the HUD (the picture's)
 *   g.show(view, look)       view and look as picture()'s; sends only what changed
 *   g.hide()
 *   g.failed                 a reason once the service refused something: draw on the CPU then
 * Plain Node 8.
 */
const scene = require('./scene');

const N = 96;
const MODES = { ribbon: 0, street: 0, chevrons: 1, solid: 2, minimal: 3 };
const PART = { glow: 1, band: 2, head: 3, chev: 4 };
const MAXC = 40;
const PULSE = { wave: 1, blink: 2 };     // chevrons on the way at most

const CAMERA = `
uniform vec4 u_cam;     // f, cx, cy, camera height
uniform vec4 u_cam2;    // cos pitch, sin pitch, picture w, h
uniform vec4 u_cam3;    // the camera's z (behind the car's place), -, -, -
vec4 place(vec3 p) {    // p: x right, y up, z ahead on the road; as scene.project, then the picture's pixels to clip
    float ry = p.y - u_cam.w, rz = p.z - u_cam3.x;
    float zc = max(0.3, -ry * u_cam2.y + rz * u_cam2.x);
    float yc = ry * u_cam2.x + rz * u_cam2.y;
    float sx = u_cam.y + u_cam.x * p.x / zc, sy = u_cam.z - u_cam.x * yc / zc;
    vec2 ndc = vec2(sx / u_cam2.z * 2.0 - 1.0, 1.0 - sy / u_cam2.w * 2.0);
    return vec4(ndc * zc, ((zc - 0.3) / 80.0 * 2.0 - 1.0) * zc, zc);
}
`;

const BAND_VS = `
attribute vec3 a_position;  // x: the point's number, y: side -1 / 1, z: 0 wall foot, 1 wall top, 2 the top
uniform vec4 u_path[${N}];   // x, z, the side's direction (normal) as an angle, metres along
uniform vec4 u_band;        // half width, height, the core's share of the width, length
varying float v_side;
varying float v_s;
varying float v_up;
varying float v_len;
${CAMERA}
void main() {
    v_len = u_band.w;
    vec4 q = u_path[int(a_position.x + 0.5)];
    vec2 n = vec2(cos(q.z), sin(q.z));
    vec2 g = q.xy + n * a_position.y * u_band.x;
    v_side = a_position.y;
    v_s = q.w;
    v_up = a_position.z;
    gl_Position = place(vec3(g.x, u_band.y * min(a_position.z, 1.0), g.y));
}
`;

const HEAD_VS = `
attribute vec3 a_position;  // x: side -1..1, y: 0 base, 1 tip, z: as the band's
uniform vec4 u_head;        // base x, z, direction x, z
uniform vec4 u_hsize;       // half width, length, height, back (how far the base goes back)
varying float v_side;
varying float v_s;
varying float v_up;
${CAMERA}
void main() {
    vec2 d = u_head.zw, n = vec2(d.y, -d.x);
    vec2 g = u_head.xy + n * a_position.x * u_hsize.x + d * (a_position.y * (u_hsize.y + u_hsize.w) - u_hsize.w);
    v_side = a_position.x;
    v_s = a_position.y;
    v_up = a_position.z;
    gl_Position = place(vec3(g.x, u_hsize.z * min(a_position.z, 1.0), g.y));
}
`;

const FS = `
precision mediump float;
uniform vec4 u_color;
uniform vec4 u_look;        // mode (0 band, 1 chevrons, 2 solid, 3 thin, 5 glow), chevron size, brightness, the core's share
uniform float u_phase;      // 0..1, the chevrons' run (sent by the app)
varying float v_side;
varying float v_s;
varying float v_up;
varying float v_len;
void main() {
    float mode = u_look.x, a = abs(v_side);
    vec3 c = u_color.rgb;
    vec3 col = c;
    float al = 1.0;
    if (v_up < 1.5) {                                   // a wall of the raised arrow, lit from the upper left
        col = c * (v_side < 0.0 ? 0.62 : 0.4) * (0.75 + 0.25 * v_up);
    } else if (mode < 0.5) {                            // the glowing band: core, soft glow, a white spine
        float core = 1.0 - smoothstep(u_look.w - 0.05, u_look.w + 0.02, a);
        float glow = 0.36 * (1.0 - smoothstep(0.8, 1.0, a));
        float spine = (1.0 - smoothstep(0.03, 0.07, a)) * 0.9;
        al = max(max(core, glow), spine);
        col = mix(c, vec3(1.0), spine / max(al, 0.001));
    } else if (mode < 1.5) {                            // chevrons every 2 m, moving forward, the far ones dimmer
        float k = max(u_look.y, 0.5);
        float u = v_s - 0.9 * k * (1.0 - a);
        float t = fract(u / (2.0 * k) - u_phase);
        al = step(1.0 - 0.25, t) * (1.0 - smoothstep(0.92, 1.0, a));
        col = c * (1.0 - 0.45 * clamp(v_s / max(v_len, 0.1), 0.0, 1.0));
    } else if (mode < 2.5) {                            // the top of the raised arrow, a white rim
        col = mix(c, vec3(1.0), smoothstep(0.86, 0.98, a) * 0.8);
    } else if (mode > 4.5) {                            // the head's glow
        al = 0.33;
    }
    if (al < 0.01) discard;
    gl_FragColor = vec4(col * u_look.z, al);
}
`;

const HEAD_FS = `
precision mediump float;
uniform vec4 u_color;
uniform vec4 u_look;        // mode (2 solid: lit walls; 5 glow), -, brightness, -
varying float v_side;
varying float v_s;
varying float v_up;
void main() {
    vec3 c = u_color.rgb * (v_up < 1.5 ? (v_side < 0.0 ? 0.62 : 0.4) : 1.0);
    gl_FragColor = vec4(c * u_look.z, u_look.x > 4.5 ? 0.33 : 1.0);
}
`;

/*
 * The chevrons: each a flat V lying on the way, placed by the vertex shader at its distance along the way (the way's
 * points are equally spaced, so the shader finds a distance's place by index), moving with u_phase (sent by
 * the app with every tick). Their shape keeps whole on bends, unlike a pattern painted on the band.
 */
const CHEV_VS = `
attribute vec3 a_position;  // x: the chevron's number, y: side -1..1, z: metres forward at size 1
uniform vec4 u_path[${N}];
uniform vec4 u_chev;        // size k, the way's length, on (1 / 0), half width at size 1
uniform float u_phase;
uniform vec4 u_pulse;       // mode (0 none, 1 a wave running along, 2 all blinking), seconds
varying float v_fade;
${CAMERA}
/* the pulse's brightness, 0.35..1: as scene.pulseAt */
float pulseAt(float mode, float t, float along) {
    if (mode < 0.5) return 1.0;
    float w = mode < 1.5 ? 0.5 + 0.5 * cos(6.2831853 * (t * 1.2 - along)) : 0.5 + 0.5 * cos(6.2831853 * t * 1.5);
    return 0.35 + 0.65 * w * w;
}
void main() {
    float k = u_chev.x, len = u_chev.y, gap = 2.0 * k;
    float s = (a_position.x + u_phase) * gap;
    v_fade = (s < len - 0.9 * k && u_chev.z > 0.5) ? (1.0 - 0.45 * clamp(s / max(len, 0.1), 0.0, 1.0)) * pulseAt(u_pulse.x, u_pulse.y, s / max(len, 0.1)) : 0.0;
    float fi = clamp(s / max(len, 0.001) * ${N - 1}.0, 0.0, ${N - 1}.0);
    int i0 = int(floor(fi));
    int i1 = int(min(float(i0) + 1.0, ${N - 1}.0));
    vec4 a = u_path[i0], b = u_path[i1];
    float t = fi - floor(fi);
    vec2 p = mix(a.xy, b.xy, t);
    vec2 n = normalize(mix(vec2(cos(a.z), sin(a.z)), vec2(cos(b.z), sin(b.z)), t) + vec2(0.00001, 0.0));
    vec2 d = vec2(-n.y, n.x);
    vec2 g = p + n * a_position.y * u_chev.w * k + d * a_position.z * k;
    gl_Position = v_fade > 0.0 ? place(vec3(g.x, 0.0, g.y)) : vec4(2.0, 2.0, 2.0, 1.0);
}
`;

const CHEV_FS = `
precision mediump float;
uniform vec4 u_color;
uniform vec4 u_look;        // -, -, brightness, -
varying float v_fade;
void main() {
    if (v_fade <= 0.0) discard;
    gl_FragColor = vec4(u_color.rgb * v_fade * u_look.z, 1.0);
}
`;

/** MAXC chevrons: left, tip, right and the same 0.5 m back; two quads each. */
function chevronGeometry() {
    const pts = [[-1, 0], [0, 0.9], [1, 0], [1, -0.5], [0, 0.4], [-1, -0.5]], positions = [], idx = [];
    for (let c = 0; c < MAXC; c++) {
        pts.forEach((q) => positions.push(c, q[0], q[1]));
        const v = c * 6;
        idx.push(v, v + 1, v + 4, v, v + 4, v + 5, v + 1, v + 2, v + 3, v + 1, v + 3, v + 4);
    }
    return { positions, indices: idx };
}

/** The band: N points, each the top's two sides and the walls' feet and tops; the walls first, then the top. */
function bandGeometry() {
    const positions = [], idx = [];
    for (let i = 0; i < N; i++) {
        positions.push(i, -1, 2, i, 1, 2, i, -1, 0, i, -1, 1, i, 1, 0, i, 1, 1);
    }
    const v = (i, k) => i * 6 + k;
    for (let i = 0; i < N - 1; i++) {
        // the walls (they have no height but on the raised arrow)
        idx.push(v(i, 2), v(i + 1, 2), v(i + 1, 3), v(i, 2), v(i + 1, 3), v(i, 3));
        idx.push(v(i, 4), v(i + 1, 4), v(i + 1, 5), v(i, 4), v(i + 1, 5), v(i, 5));
    }
    for (let i = 0; i < N - 1; i++) idx.push(v(i, 0), v(i + 1, 0), v(i + 1, 1), v(i, 0), v(i + 1, 1), v(i, 1));
    return { positions, indices: idx };
}

/** The head: a triangle (left, tip, right) with its walls. */
function headGeometry() {
    const corners = [[-1, 0], [0, 1], [1, 0]], positions = [], idx = [];
    [0, 1, 2].forEach((up) => corners.forEach((c) => positions.push(c[0], c[1], up)));
    for (let k = 0; k < 3; k++) { const a = k, b = (k + 1) % 3; idx.push(a, b, 3 + b, a, 3 + b, 3 + a); }
    idx.push(6, 7, 8);
    return { positions, indices: idx };
}

/** What the uniforms are for this way: the band (N points up to the head) and the head. */
function shape(pts, style, chevronSize) {
    const A = scene.ARROW, n = pts.length, chev = style === 'chevrons';
    if (n < 2) return null;
    // the band stops where the head starts (as scene.outline); the chevrons have no head, they run to the end
    let cut = n - 1, acc = 0;
    while (!chev && cut > 1 && acc < A.headL) { const a = pts[cut], b = pts[cut - 1]; acc += Math.hypot(a[0] - b[0], a[1] - b[1]); cut--; }
    const band = pts.slice(0, cut + 1), cum = [0];
    for (let i = 1; i < band.length; i++) cum.push(cum[i - 1] + Math.hypot(band[i][0] - band[i - 1][0], band[i][1] - band[i - 1][1]));
    const len = cum[cum.length - 1] || 0.001, path = [];
    let j = 1;
    for (let i = 0; i < N; i++) {
        const s = len * i / (N - 1);
        while (j < band.length - 1 && cum[j] < s) j++;
        const a = band[j - 1], b = band[j], t = Math.max(0, Math.min(1, (s - cum[j - 1]) / ((cum[j] - cum[j - 1]) || 1)));
        const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
        path.push(+(a[0] + dx * t).toFixed(3), +(a[1] + dz * t).toFixed(3), +Math.atan2(-dx / l, dz / l).toFixed(4), +s.toFixed(2));
    }
    const base = chev ? pts[n - 2] : pts[cut], tip = pts[n - 1], hx = tip[0] - base[0], hz = tip[1] - base[1], hl = Math.hypot(hx, hz) || 1;
    const solid = style === 'solid', thin = style === 'minimal', glow = style === 'ribbon' || style === 'street';
    const k = Math.max(0.6, Math.min(2, chevronSize || 1));
    const w = thin ? 0.35 : A.w, half = chev ? A.w * 0.75 * k : (glow ? w * 1.55 : w) / 2;
    return {
        path,
        band: [+half.toFixed(3), solid ? 0.45 : 0, glow ? 0.645 : 1, +len.toFixed(2)],
        head: [+base[0].toFixed(3), +base[1].toFixed(3), +(hx / hl).toFixed(4), +(hz / hl).toFixed(4)],
        hsize: chev ? [0, 0, 0, 0] : [(thin ? A.headW * 0.7 : A.headW) / 2, +hl.toFixed(3), solid ? 0.45 : 0, 0.02],
        k: +k.toFixed(2),
        glow: glow ? [+(A.headW * 1.25 / 2).toFixed(3), +(hl * 1.15).toFixed(3), 0, +(hl * 0.1).toFixed(3)] : [0, 0, 0, 0],
    };
}

/** The camera (scene.CAM, the tilt setting) as the shaders' u_cam, u_cam2, u_cam3. */
function camUniforms() {
    const C = scene.CAM, r = (x) => +x.toFixed(5);
    return [[C.f, C.cx, C.cy, C.h].map(r), [Math.cos(C.pitch), Math.sin(C.pitch), scene.SIZE[0], scene.SIZE[1]].map(r), [r(C.z), 0, 0, 0]];
}

class GpuArrow {
    constructor(cr, log) {
        this.cr = cr;
        this.log = log || { info() {}, warn() {} };
        this.ref = 0;
        this.sent = {};
        this.failed = null;
        this.visible = false;
        this.anim = 0;
        cr.on('refused', (op, ref, reason) => {
            if (this.ref && (ref === this.ref || op === 'part' || op === 'mesh' || op === 'uniform')) {
                this.failed = op + ': ' + reason;
                this.log.warn('gpu: refused ' + this.failed + ', drawing on the CPU');
            }
        });
        cr.on('layer', (ref, state, reason) => {
            if (ref === this.ref && state === 'error') { this.failed = 'layer: ' + (reason || 'error'); this.log.warn('gpu: ' + this.failed); }
        });
    }

    /** Makes the layer (once) or moves it to rect. */
    place(r) {
        if (!this.ref) {
            this.ref = this.cr.mesh({ target: 'hud', klass: 'alert', z: 31, x: r.x, y: r.y, w: r.w, h: r.h, visible: false, near: 0.1, far: 100 });
            if (!this.ref) { this.failed = 'mesh layer refused here'; return; }
            const mk = (part, vs, fs, g) => {
                this.cr.part(this.ref, part, { vs, fs, depth: false, cull: 'none', blend: 'alpha' });
                this.cr.geometry(this.ref, part, g);
            };
            mk(PART.glow, HEAD_VS, HEAD_FS, headGeometry());
            mk(PART.band, BAND_VS, FS, bandGeometry());
            mk(PART.head, HEAD_VS, HEAD_FS, headGeometry());
            mk(PART.chev, CHEV_VS, CHEV_FS, chevronGeometry());
            this.at = r;
        } else if (!this.at || this.at.x !== r.x || this.at.y !== r.y || this.at.w !== r.w || this.at.h !== r.h) {
            this.cr.set(this.ref, { x: r.x, y: r.y, w: r.w, h: r.h });
            this.at = r;
        }
    }

    _u(part, name, v, type) {
        const k = part + ':' + name, s = v.join(' ');
        if (this.sent[k] === s) return;
        this.sent[k] = s;
        this.cr.uniform(this.ref, name, v, type ? { part, type } : { part });
    }

    /** view, look: as picture()'s. */
    show(view, look) {
        if (!this.ref || this.failed) return;
        const style = look.style || 'ribbon', sh = shape(scene.wayOf(view, look), style, look.chevronSize);
        if (!sh) { this.hide(); return; }
        const c = scene.COLORS[look.color] || scene.COLORS.cyan, col = [c[0] / 255, c[1] / 255, c[2] / 255, 1].map((x) => +x.toFixed(3));
        const bright = +(look.bright === undefined ? 1 : look.bright).toFixed(2), mode = MODES[style] === undefined ? 0 : MODES[style];
        const cams = camUniforms();
        const chev = style === 'chevrons';
        [PART.glow, PART.band, PART.head, PART.chev].forEach((p) => { this._u(p, 'u_cam', cams[0]); this._u(p, 'u_cam2', cams[1]); this._u(p, 'u_cam3', cams[2]); });
        // the way to the part that draws it: the chevrons' or the band's (the other one off)
        this._u(chev ? PART.chev : PART.band, 'u_path', sh.path, 'vec4');
        this._u(PART.chev, 'u_chev', [sh.k, sh.band[3], chev ? 1 : 0, +(scene.ARROW.w * 0.75).toFixed(3)]);
        this._u(PART.chev, 'u_look', [1, 0, bright, 1]);
        // the chevrons' run: sent by the app every tick (a renderer animation of a mesh part's uniform did not play
        // in the car, 0.4.0); "Шеврони рухаються" off holds them
        if (chev) this._u(PART.chev, 'u_phase', [+(view.phase || 0).toFixed(3)]);
        const pm = PULSE[look.pulse] || 0;
        if (chev) this._u(PART.chev, 'u_pulse', [pm, pm ? +((view.time || 0) % 100).toFixed(2) : 0, 0, 0]);
        this._u(PART.chev, 'u_color', col);
        this._u(PART.band, 'u_band', chev ? [0, 0, 1, sh.band[3]] : sh.band);
        this._u(PART.band, 'u_look', [mode, sh.k, bright, sh.band[2]]);
        this._u(PART.band, 'u_color', col);
        [PART.glow, PART.head].forEach((p) => {
            this._u(p, 'u_head', sh.head);
            this._u(p, 'u_hsize', p === PART.glow ? sh.glow : sh.hsize);
            this._u(p, 'u_look', [p === PART.glow ? 5 : mode, 0, bright, 1]);
            this._u(p, 'u_color', col);
        });
        if (!this.visible) { this.cr.set(this.ref, { visible: true }); this.visible = true; }
    }

    hide() {
        if (this.ref && this.visible) { this.cr.set(this.ref, { visible: false }); this.visible = false; }
    }

    /** After a reconnect the client sends the kept uniforms itself; only our cache of what went is reset. */
    reset() { this.sent = {}; }
}

module.exports = { GpuArrow, shape, camUniforms, bandGeometry, headGeometry, chevronGeometry, CHEV_VS, CHEV_FS, MAXC, N, BAND_VS, HEAD_VS, FS, HEAD_FS };
