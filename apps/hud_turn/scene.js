'use strict';
/**
 * scene.js - the turn arrow on the HUD in perspective, as if lying on the road ahead.
 *
 *   targetBend(dist, m, mode)  -> degrees the arrow bends now (right +): straight far away, then 15, 25, 35, 45 and at
 *                                 the junction the manoeuvre's own angle (90 for a turn, 40 slight, 135 sharp...)
 *   draw(cv, view, opts)       -> draws into a kit Canvas of SIZE; view = { m, dist, bend, phase }
 *   SIZE                       -> [w, h] of the picture
 *
 * The world: x to the right, z ahead, metres of a made-up scene (not the real distance: 400 m would be a dot). The
 * junction comes closer as the real distance runs out: depth(dist). A virtual camera 5 above the road, looking 30
 * degrees down, projects it. On the HUD black is see-through, so nothing is drawn where there is no arrow or road.
 * The HUD is a picture floating a few metres ahead, not laid onto the road: the scene says where to go, it does not
 * line up with the real street.
 *
 * Styles (opts.style):
 *   ribbon    a glowing flat band with a head (default)
 *   chevrons  chevrons running along the way, moving towards the turn
 *   solid     a raised 3D arrow with lit sides
 *   street    the street ahead and the one to take, as a small 3D map, with the band on it
 *   minimal   a thin line with a head
 * Plain Node 8.
 */
const SIZE = [640, 280];
const CAM = { h: 7, pitch: 42 * Math.PI / 180, f: 300, cx: 320, cy: 0 };
const ARROW = { w: 1.3, headW: 2.9, headL: 1.8, z0: 3.2, r: 2.2, leg: 4.2 };
const DEPTH = { near: 6.5, far: 14, range: 400 };
// the bends as the junction comes: [metres, degrees]; the last one is the manoeuvre's own angle
const STEPS = [[450, 0], [300, 15], [200, 25], [130, 35], [70, 45], [30, null]];
const COLORS = { cyan: [39, 211, 255], white: [240, 244, 248], green: [60, 255, 138], amber: [255, 179, 26], blue: [61, 139, 255] };

const RAD = Math.PI / 180;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

/** How deep the junction lies in the scene for a real distance in metres (unknown: halfway). */
function depth(dist) {
    if (dist === null || dist === undefined || !isFinite(dist)) return (DEPTH.near + DEPTH.far) / 2;
    return DEPTH.near + (DEPTH.far - DEPTH.near) * Math.sqrt(clamp(dist, 0, DEPTH.range) / DEPTH.range);
}

/** The manoeuvre's own angle (right +) that the arrow ends at, at the junction. */
function finalAngle(m) {
    if (!m) return 0;
    if (m.type === 'uturn') return -180;
    if (m.type === 'roundabout' || m.type === 'arrive' || m.type === 'straight' || m.type === 'other') return 0;
    return m.angle || 0;
}

/**
 * The bend for a distance. mode 'steps': 0, 15, 25, 35, 45 and the full angle at the STEPS distances (the picture
 * eases between them, see Bender); 'smooth': the same points joined by straight lines. Never more than the full angle.
 */
function targetBend(dist, m, mode) {
    const full = finalAngle(m), mag = Math.abs(full), sgn = full < 0 ? -1 : 1;
    if (!mag) return 0;
    if (dist === null || dist === undefined || !isFinite(dist)) return sgn * Math.min(mag, 25);
    const pts = STEPS.map((s) => [s[0], s[1] === null ? mag : Math.min(mag, s[1])]);
    let deg;
    if (dist >= pts[0][0]) deg = pts[0][1];
    else if (dist <= pts[pts.length - 1][0]) deg = mag;
    else if (mode === 'smooth') {
        let i = 0;
        while (i < pts.length - 1 && dist < pts[i + 1][0]) i++;
        const a = pts[i], b = pts[i + 1], t = (a[0] - dist) / (a[0] - b[0]);
        deg = a[1] + (b[1] - a[1]) * t;
    } else {
        deg = pts[0][1];
        for (const p of pts) if (dist <= p[0]) deg = p[1];
    }
    return sgn * Math.min(mag, deg);
}

/** Eases the drawn bend towards the target: degrees a second. */
class Bender {
    constructor(rate) { this.rate = rate || 90; this.v = 0; this.t = 0; }
    step(target, now) {
        const dt = this.t ? clamp((now - this.t) / 1000, 0, 1) : 0;
        this.t = now;
        const d = target - this.v, s = this.rate * dt;
        this.v = Math.abs(d) <= s ? target : this.v + Math.sign(d) * s;
        return this.v;
    }
    reset(v) { this.v = v || 0; this.t = 0; }
}

/* ---------- geometry on the road ---------- */

/** The way to go as points on the road [[x, z], ...]. */
function centerline(m, bend, zj) {
    const pts = [];
    const step = 0.4;
    for (let z = ARROW.z0; z < zj; z += step) pts.push([0, z]);
    pts.push([0, zj]);
    if (m && m.type === 'roundabout') {
        const R = 2.8, cz = zj + R, bearing = m.exit || 360;
        let travel = ((180 - bearing) % 360 + 360) % 360;
        if (travel === 0) travel = 360;
        // anticlockwise round the ring (traffic keeps right), from its bottom
        for (let a = 0; a <= travel; a += 6) {
            const phi = (-90 + a) * RAD;
            pts.push([R * Math.cos(phi), cz + R * Math.sin(phi)]);
        }
        const phi = (-90 + travel) * RAD, ex = R * Math.cos(phi), ez = cz + R * Math.sin(phi);
        const ux = Math.cos(phi), uz = Math.sin(phi);
        for (let l = step; l <= ARROW.leg; l += step) pts.push([ex + ux * l, ez + uz * l]);
        return pts;
    }
    if (m && m.type === 'arrive') { pts.push([0, zj + 1.5]); return pts; }
    const b = bend * RAD;
    if (Math.abs(bend) < 0.5) {
        for (let z = zj + step; z <= zj + 6; z += step) pts.push([0, z]);
        return pts;
    }
    const r = Math.abs(bend) > 100 ? 1.9 : ARROW.r, s = bend > 0 ? 1 : -1;
    // an arc from heading 0 to the bend, its centre to the side
    const n = Math.max(3, Math.ceil(Math.abs(bend) / 6));
    for (let i = 1; i <= n; i++) {
        const th = b * i / n;
        pts.push([s * r * (1 - Math.cos(th)), zj + r * Math.sin(Math.abs(th))]);
    }
    const last = pts[pts.length - 1], hx = Math.sin(b), hz = Math.cos(b);
    const leg = ARROW.leg;
    for (let l = step; l <= leg; l += step) pts.push([last[0] + hx * l, last[1] + hz * l]);
    return pts;
}

/** The arrow's outline on the road: the band of width w along pts, then a head. */
function outline(pts, w, headW, headL) {
    const n = pts.length;
    if (n < 2) return [];
    const L = [], Rt = [];
    const dirAt = (i) => {
        const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
        const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.sqrt(dx * dx + dz * dz) || 1;
        return [dx / l, dz / l];
    };
    // the band stops where the head starts
    let cut = n - 1, acc = 0;
    while (cut > 1 && acc < headL) { const a = pts[cut], b = pts[cut - 1]; acc += Math.hypot(a[0] - b[0], a[1] - b[1]); cut--; }
    for (let i = 0; i <= cut; i++) {
        const d = dirAt(i), nx = d[1], nz = -d[0];
        L.push([pts[i][0] - nx * w / 2, pts[i][1] - nz * w / 2]);
        Rt.push([pts[i][0] + nx * w / 2, pts[i][1] + nz * w / 2]);
    }
    const base = pts[cut], tip = pts[n - 1], dx = tip[0] - base[0], dz = tip[1] - base[1], l = Math.hypot(dx, dz) || 1;
    const nx = dz / l, nz = -dx / l;
    const head = [[base[0] - nx * headW / 2, base[1] - nz * headW / 2], [tip[0], tip[1]], [base[0] + nx * headW / 2, base[1] + nz * headW / 2]];
    return L.concat(head).concat(Rt.reverse());
}

/** The head's triangle of an outline (it sits between the band's two sides). */
function headOf(ring) { const k = (ring.length - 3) / 2; return ring.slice(k, k + 3); }

/** A point on the road (y up, 0 the road) on the picture: [sx, sy, depth]. */
function project(x, z, y) {
    const c = Math.cos(CAM.pitch), s = Math.sin(CAM.pitch);
    const ry = (y || 0) - CAM.h;
    const zc = Math.max(0.3, -ry * s + z * c), yc = ry * c + z * s;
    return [CAM.cx + CAM.f * x / zc, CAM.cy - CAM.f * yc / zc, zc];
}
// the start of the way at the bottom edge
CAM.cy = SIZE[1] - 8 - (project(0, ARROW.z0)[1] - CAM.cy);
const proj = (pts, y) => pts.map((p) => project(p[0], p[1], y));

/* ---------- drawing ---------- */

function rgba(c, a, k) { k = k === undefined ? 1 : k; return [Math.round(c[0] * k), Math.round(c[1] * k), Math.round(c[2] * k), Math.round(255 * clamp(a, 0, 1))]; }

/** A band of road (a street) from (x, z) along heading th (degrees, right +), as a quad on the road. */
function strip(x, z, th, len, w) {
    const hx = Math.sin(th * RAD), hz = Math.cos(th * RAD), nx = hz, nz = -hx, pts = [];
    const k = Math.max(2, Math.ceil(len / 1.5));
    for (let i = 0; i <= k; i++) pts.push([x + hx * len * i / k - nx * w / 2, z + hz * len * i / k - nz * w / 2]);
    for (let i = k; i >= 0; i--) pts.push([x + hx * len * i / k + nx * w / 2, z + hz * len * i / k + nz * w / 2]);
    return pts;
}

const RW = 4.6;     // a street's width

function drawStreet(cv, m, zj, col) {
    const surface = [34, 40, 50, 255], edge = rgba([150, 160, 172], 1), lane = rgba([110, 118, 130], 1);
    const full = finalAngle(m);
    const polys = [];
    polys.push(strip(0, ARROW.z0 - 1, 0, zj - ARROW.z0 + 1 + (m && m.type === 'roundabout' ? 0 : 2.5), RW));
    if (m && m.type === 'roundabout') {
        const R = 2.8, cz = zj + R, ring = [];
        for (let a = 0; a <= 360; a += 8) ring.push([(R + 1.6) * Math.cos(a * RAD), cz + (R + 1.6) * Math.sin(a * RAD)]);
        cv.fill(proj(ring).map((p) => [p[0], p[1]]), surface);
        const island = [];
        for (let a = 0; a <= 360; a += 8) island.push([(R - 1.6) * Math.cos(a * RAD), cz + (R - 1.6) * Math.sin(a * RAD)]);
        cv.fill(proj(island).map((p) => [p[0], p[1]]), [0, 0, 0, 255]);
        cv.stroke(proj(island).map((p) => [p[0], p[1]]), 2, edge);
        // the exits: the one to take and straight on
        [m.exit || 360, 360, 90, 270].forEach((b, i) => {
            const phi = (90 - b) * RAD;
            polys.push(strip((R + 1.2) * Math.cos(phi), cz + (R + 1.2) * Math.sin(phi), b, 6, i ? 5 : 6));
        });
    } else if (m && m.type !== 'straight' && m.type !== 'arrive' && m.type !== 'uturn' && Math.abs(full) > 1) {
        // the cross street: the one to take at its angle, and the other way when it is a plain turn
        const side = full > 0 ? 1 : -1;
        polys.push(strip(side * RW / 2, zj + 0.6, full, 14, RW * 0.9));
        if (Math.abs(full) >= 60 && Math.abs(full) <= 120) polys.push(strip(-side * RW / 2, zj + 0.6, -full, 12, RW * 0.9));
        polys.push(strip(0, zj + 1.5, 0, 16, RW));
    } else polys.push(strip(0, zj, 0, 22, RW));
    polys.forEach((q) => cv.fill(proj(q).map((p) => [p[0], p[1]]), surface));
    // kerbs: the edges of the road ahead
    [-RW / 2, RW / 2].forEach((x) => {
        const e = [];
        for (let z = ARROW.z0 - 1; z <= zj - RW / 2; z += 1) e.push([x, z]);
        if (e.length > 1) cv.stroke(proj(e).map((p) => [p[0], p[1]]), 2, edge);
    });
    // a dashed middle line
    for (let z = ARROW.z0; z < zj - RW / 2; z += 2.4) {
        const a = project(0, z), b = project(0, Math.min(z + 1.2, zj - RW / 2));
        cv.line(a[0], a[1], b[0], b[1], Math.max(1, 2.2 * 4 / a[2]), lane);
    }
    if (m && m.type === 'arrive') {
        // the destination: a pin on its side
        const sx = m.side === 'left' ? -4 : m.side === 'right' ? 4 : 0, b = project(sx, zj + 1.5), t = project(sx, zj + 1.5, 2.2);
        cv.line(b[0], b[1], t[0], t[1], 3, col);
        cv.circle(t[0], t[1], Math.max(6, 60 / t[2] * 2), col);
    }
}

function chevrons(cv, pts, col, phase) {
    // a chevron every 2 m along the way, moving forward with the phase; the far ones dimmer
    let acc = 0;
    const cum = [0];
    for (let i = 1; i < pts.length; i++) { acc += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); cum.push(acc); }
    const at = (s) => {
        let i = 1;
        while (i < cum.length - 1 && cum[i] < s) i++;
        const t = (s - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1), a = pts[i - 1], b = pts[i];
        return [[a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], [b[0] - a[0], b[1] - a[1]]];
    };
    const gap = 2.0;
    for (let s = (phase || 0) * gap; s < acc - ARROW.headL; s += gap) {
        const r = at(s), p = r[0], dl = Math.hypot(r[1][0], r[1][1]) || 1, dx = r[1][0] / dl, dz = r[1][1] / dl, nx = dz, nz = -dx;
        const w = ARROW.w * 0.75, len = 0.9, th = 0.5;
        const tip = [p[0] + dx * len, p[1] + dz * len];
        const shape = [[p[0] - nx * w, p[1] - nz * w], tip, [p[0] + nx * w, p[1] + nz * w],
            [p[0] + nx * w - dx * th, p[1] + nz * w - dz * th], [tip[0] - dx * th, tip[1] - dz * th], [p[0] - nx * w - dx * th, p[1] - nz * w - dz * th]];
        const fade = 1 - 0.45 * clamp(s / (acc || 1), 0, 1);
        cv.fill(proj(shape).map((q) => [q[0], q[1]]), rgba(col, 1, fade));
    }
    cv.fill(proj(headOf(outline(pts, ARROW.w, ARROW.headW, ARROW.headL))).map((q) => [q[0], q[1]]), rgba(col, 1));
}

function solid(cv, ring, col) {
    const H = 0.45, low = proj(ring), high = proj(ring, H);
    // the sides, the far ones first
    const sides = [];
    for (let i = 0; i < ring.length; i++) {
        const j = (i + 1) % ring.length;
        sides.push({ z: (low[i][2] + low[j][2]) / 2, q: [low[i], low[j], high[j], high[i]], dx: ring[j][0] - ring[i][0], dz: ring[j][1] - ring[i][1] });
    }
    sides.sort((a, b) => b.z - a.z);
    sides.forEach((s) => {
        // lit from the upper left: a side facing left brighter
        const l = Math.hypot(s.dx, s.dz) || 1, light = 0.35 + 0.3 * Math.max(0, -s.dz / l);
        cv.fill(s.q.map((p) => [p[0], p[1]]), rgba(col, 1, light));
    });
    cv.fill(high.map((p) => [p[0], p[1]]), rgba(col, 1));
    cv.stroke(high.concat([high[0]]).map((p) => [p[0], p[1]]), 1.5, [255, 255, 255, 255]);
}

/**
 * The picture. view = { m, dist, bend, phase }; opts = { style, color, bright (0..1) }.
 * Returns cv. The distance and road are drawn by the caller (text, the kit's fonts).
 */
function draw(cv, view, opts) {
    opts = opts || {};
    const style = opts.style || 'ribbon', col = COLORS[opts.color] || COLORS.cyan;
    const m = view.m, zj = depth(view.dist), bend = view.bend || 0;
    const pts = centerline(m, bend, zj);
    const ring = outline(pts, ARROW.w, ARROW.headW, ARROW.headL);
    const P = (q) => proj(q).map((p) => [p[0], p[1]]);
    if (style === 'street') drawStreet(cv, m, zj, rgba(col, 1));
    if (style === 'ribbon' || style === 'street') {
        const glow = outline(pts, ARROW.w * 1.55, ARROW.headW * 1.25, ARROW.headL * 1.15);
        cv.fill(P(glow), rgba(col, 1, 0.33));
        cv.fill(P(ring), rgba(col, 1));
        // a bright spine
        const spine = P(pts.slice(0, Math.max(2, pts.length - Math.ceil(ARROW.headL / 0.4))));
        cv.stroke(spine, 2, [255, 255, 255, 230]);
    } else if (style === 'chevrons') chevrons(cv, pts, col, view.phase || 0);
    else if (style === 'solid') solid(cv, ring, col);
    else {
        const line = P(pts.slice(0, Math.max(2, pts.length - Math.ceil(ARROW.headL / 0.4) + 1)));
        cv.stroke(line, 5, rgba(col, 1));
        cv.fill(P(headOf(ring)), rgba(col, 1));
    }
    if (opts.bright !== undefined && opts.bright < 0.995) dim(cv, opts.bright);
    return cv;
}

/** Every pixel's colour times k (the HUD's brightness setting; black stays see-through). */
function dim(cv, k) {
    const d = cv.d;
    for (let i = 0; i < d.length; i += 4) { d[i] = d[i] * k; d[i + 1] = d[i + 1] * k; d[i + 2] = d[i + 2] * k; }
    return cv;
}

module.exports = { SIZE, STEPS, COLORS, STYLES: ['ribbon', 'chevrons', 'solid', 'street', 'minimal'], depth, finalAngle, targetBend, Bender, centerline, outline, project, draw, dim };
