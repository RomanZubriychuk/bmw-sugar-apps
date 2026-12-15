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
 * The road's shape (m.path from the map, osm.js): the way runs along the real road from the car to the junction,
 * every bend of it, shrunk as the straight way is (the junction still at depth(dist)), and the junction's part (the
 * turn, the ring, the next manoeuvre) is turned to the road's direction there. With no manoeuvre near, m.type
 * 'ahead' is the road ahead alone (its bends). Without a map or GPS the way is straight to the junction, as before.
 *
 * Styles (opts.style):
 *   ribbon    a glowing flat band with a head (default)
 *   chevrons  chevrons running along the way, moving towards the turn
 *   solid     a raised 3D arrow with lit sides
 *   street    the street ahead and the one to take, as a small 3D map, with the band on it
 *   minimal   a thin line with a head
 * Plain Node 8.
 */
const RP = require('./roadpath');

const SIZE = [640, 280];
const CAM = { h: 7, z: 0, pitch: 42 * Math.PI / 180, f: 300, cx: 320, cy: 0 };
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
    // the exact angle of the street to take, from the road map (osm.js)
    if (typeof m.precise === 'number' && (m.type === 'turn' || m.type === 'fork')) return m.precise;
    if (m.type === 'uturn') return -180;
    if (m.type === 'roundabout' || m.type === 'arrive' || m.type === 'straight' || m.type === 'other' || m.type === 'ahead') return 0;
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

const RING = { R: 2.8 };

/** The roundabout's way round: how far anticlockwise (degrees) from the entry at the ring's bottom to the exit. */
function ringTravel(m) {
    const real = realExits(m);
    if (real) { const tk = real.filter((e) => e.take)[0]; if (tk) return tk.travel; }
    let t = ((180 - ((m && m.exit) || 360)) % 360 + 360) % 360;
    return t === 0 ? 360 : t;
}

/**
 * The exits of a roundabout on the ring, as how far round each one is: the route box names only the one to take
 * (its angle and number), so the ones before it are spread evenly between the entry and it.
 * [{ travel, number, take }]
 */
function ringExits(m) {
    const real = realExits(m);
    if (real) return real;
    const T = ringTravel(m), n = Math.max(1, Math.min(8, (m && m.exitNumber) || 1)), out = [];
    for (let k = 1; k <= n; k++) out.push({ travel: T * k / n, number: m && m.exitNumber ? k : 0, take: k === n });
    return out;
}
/**
 * The roundabout's real exits from the road map (osm.js: m.ringExits, how far round each is from the entry): the
 * one to take by its number, or else the one nearest the route box's angle. null: no map.
 */
function realExits(m) {
    const ex = m && m.ringExits;
    if (!ex || !ex.length) return null;
    const out = ex.map((e, i) => ({ travel: Math.max(1, Math.min(359, e.travel)), number: i + 1, take: !!e.take }));
    if (!out.some((e) => e.take)) {
        let t = ((180 - ((m && m.exit) || 360)) % 360 + 360) % 360;
        if (t === 0) t = 360;
        out.reduce((b, e) => (Math.abs(e.travel - t) < Math.abs(b.travel - t) ? e : b), out[0]).take = true;
    }
    // only up to the one to take
    return out.slice(0, out.findIndex((e) => e.take) + 1);
}

function ringPoint(zj, travel, r) {
    const phi = (-90 + travel) * RAD, R = r === undefined ? RING.R : r;
    return [R * Math.cos(phi), zj + RING.R + R * Math.sin(phi), Math.cos(phi), Math.sin(phi)];
}

/** An arc from p at heading h0 (degrees from straight ahead, right +) turning by delta, radius r: points after p. */
function arc(p, h0, delta, r) {
    const s = delta > 0 ? 1 : -1, rn = (h) => [Math.cos(h * RAD), -Math.sin(h * RAD)];
    const n0 = rn(h0), c = [p[0] + s * r * n0[0], p[1] + s * r * n0[1]], out = [];
    const n = Math.max(3, Math.ceil(Math.abs(delta) / 6));
    for (let i = 1; i <= n; i++) {
        const q = rn(h0 + delta * i / n);
        out.push([c[0] - s * r * q[0], c[1] - s * r * q[1]]);
    }
    return out;
}
function straight(p, h, len, step) {
    const out = [], hx = Math.sin(h * RAD), hz = Math.cos(h * RAD);
    for (let l = step; l <= len + 1e-6; l += step) out.push([p[0] + hx * l, p[1] + hz * l]);
    return out;
}
const radiusFor = (deg) => (Math.abs(deg) > 100 ? 1.9 : ARROW.r);

/**
 * The way to go as points on the road [[x, z], ...]. chain: the manoeuvre after this one, close behind it
 * ({ m, gap } metres between them, see chainOf): drawn on from the first one's way out, as one path.
 */
function centerline(m, bend, zj, chain, leg) {
    const pts = [];
    for (let z = ARROW.z0; z < zj; z += 0.4) pts.push([0, z]);
    return pts.concat(junctionPart(m, bend, zj, chain, leg));
}

/**
 * The way from the junction on: from [0, zj] (going straight ahead into it) the turn, the ring, the way out and the
 * next manoeuvre. leg: the street taken after the junction from the map (m.path.leg, metres in the junction's frame).
 */
function junctionPart(m, bend, zj, chain, leg) {
    const step = 0.4;
    let pts = [[0, zj]];
    let h = 0;
    if (m && m.type === 'roundabout') {
        const T = ringTravel(m);
        for (let a = 6; a <= T; a += 6) { const q = ringPoint(zj, a); pts.push([q[0], q[1]]); }
        const e = ringPoint(zj, T);
        h = 90 - (-90 + T);         // the heading straight out of the ring at the exit
        pts = pts.concat(straight([e[0], e[1]], h, chain ? 1.2 : ARROW.leg, step));
    } else if (m && m.type === 'arrive') {
        pts.push([0, zj + 1.5]);
        return pts;
    } else if (m && m.type === 'ahead') {
        return pts;
    } else if (leg && leg.length > 2 && !chain && (m.type === 'turn' || m.type === 'fork' || m.type === 'straight')) {
        return pts.concat(realLeg(m, bend, zj, leg));
    } else if (Math.abs(bend) < 0.5) {
        pts = pts.concat(straight([0, zj], 0, chain ? 1.2 : 6, step));
    } else {
        pts = pts.concat(arc([0, zj], 0, bend, radiusFor(bend)));
        h = bend;
        pts = pts.concat(straight(pts[pts.length - 1], h, chain ? 1.2 : ARROW.leg, step));
    }
    if (chain) {
        // the gap to the next manoeuvre, shortened: 30 m of road to 1 unit, 1.5 to 6 units
        const gap = clamp((chain.gap || 60) / 30, 1.5, 6);
        pts = pts.concat(straight(pts[pts.length - 1], h, gap, step));
        const m2 = chain.m, d2 = m2.type === 'uturn' ? -180 : m2.type === 'roundabout' ? (m2.angle || 0) : finalAngle(m2);
        const k = chain.progress === undefined ? 1 : chain.progress;
        const turn = d2 * k;
        if (Math.abs(turn) >= 0.5) pts = pts.concat(arc(pts[pts.length - 1], h, turn, radiusFor(turn)));
        pts = pts.concat(straight(pts[pts.length - 1], h + turn, ARROW.leg * 0.85, step));
    }
    return pts;
}

/**
 * The street taken after the junction as it really goes (leg: a point a metre, x right, y ahead of the way in),
 * at U metres a unit as the "3D street" map: the turn into it as an arc, then its own bends. Turned only as far as
 * the arrow has bent so far (bend of the full angle), so it still comes round bit by bit as the junction nears.
 */
function realLeg(m, bend, zj, leg) {
    const full = finalAngle(m), p = Math.abs(full) > 0.5 ? clamp(bend / full, 0, 1) : 1;
    const raw = [];
    for (let i = 1; i < leg.length; i++) raw.push(Math.atan2(leg[i][0] - leg[i - 1][0], leg[i][1] - leg[i - 1][1]) / RAD);
    // a street's first metres at the node are rough: its direction over 2 m each side
    const hs = raw.map((h, i) => {
        let a = 0, n = 0;
        for (let j = Math.max(0, i - 2); j <= Math.min(raw.length - 1, i + 2); j++) { a += raw[0] + RP.wrap(raw[j] - raw[0]); n++; }
        return (a / n) * p;
    });
    const h0 = hs[Math.min(hs.length - 1, 3)];
    let pts = Math.abs(h0) >= 0.5 ? arc([0, zj], 0, h0, radiusFor(h0)) : [[0, zj + 0.4]];
    // the street's metres the arc stands for are behind; then a unit of the scene is U metres of it
    let i = Math.min(hs.length - 1, Math.round(radiusFor(h0) * Math.abs(h0) * RAD * U)), len = 0;
    while (len < ARROW.leg && i < hs.length) {
        const q = pts[pts.length - 1], h = hs[i];
        pts.push([q[0] + Math.sin(h * RAD) / U, q[1] + Math.cos(h * RAD) / U]);
        len += 1 / U;
        i++;
    }
    if (len < ARROW.leg) pts = pts.concat(straight(pts[pts.length - 1], hs[hs.length - 1], ARROW.leg - len, 0.4));
    return pts;
}

/** A point of the plain picture (the junction at [0, zj], the way in straight ahead) moved to (x, z) turned by h. */
function poseT(x, z, h, zj, squeeze) {
    const c = Math.cos(h * RAD), s = Math.sin(h * RAD), k = squeeze || 1;
    return (q) => { const dx = q[0], dz = q[1] - zj; return [(x + dx * c + dz * s) * k, z - dx * s + dz * c]; };
}

/** How much the way is squeezed sideways (1: not) so that it stays inside the picture's sides. */
function squeezeOf(pts) {
    let k = 1;
    pts.forEach((p) => {
        const q = project(p[0], p[1]), off = Math.abs(q[0] - CAM.cx);
        if (p[1] >= ARROW.z0 - 0.5 && off > SIZE[0] / 2 - 24) k = Math.min(k, (SIZE[0] / 2 - 24) / off);
    });
    return Math.max(0.3, k);
}

/**
 * The way along the real road (view.m.path, osm.js; opts.shape false: not): from where the car is now (view.advance
 * metres on since the path was worked out) to the junction, every bend as it is, shrunk to the scene as the plain way
 * (its length depth(distance) - z0), smoothed a little; then the junction's part turned to the road's direction
 * there; squeezed sideways when a far bend would leave the picture. 'ahead': the road alone, path.look metres of it.
 * -> { pts, T (junctionPart's points -> the picture), zj (junctionPart's), real: true } | null
 */
function realWay(view, opts, chain) {
    const m = view.m, P = m && m.path;
    if (!P || !P.pts || P.pts.length < 2 || !(P.len > 1) || opts.shape === false) return null;
    const ahead = m.type === 'ahead';
    const total = !ahead && typeof P.sJ === 'number' ? P.sJ : P.len;
    const o = clamp(view.advance || 0, 0, Math.max(0, total - (ahead ? 30 : 5)));
    const end = ahead && P.look ? Math.min(total, o + P.look) : total;
    const D = Math.max(5, end - o), zEnd = depth(D), k = (zEnd - ARROW.z0) / D;
    // the car's place and direction on the road now: straight up the picture from z0
    const a = RP.at(P, o), h0 = RP.headingAt(P, o) * RAD, c = Math.cos(h0), s = Math.sin(h0);
    const toScene = (q) => { const x = q[0] - a[0], y = q[1] - a[1]; return [(x * c - y * s) * k, ARROW.z0 + (x * s + y * c) * k]; };
    const step = Math.max(0.5, 0.3 / k);
    let pts = [];
    for (let d = o; d < end - step * 0.3; d += step) pts.push(toScene(RP.at(P, d)));
    pts.push(toScene(RP.at(P, end)));
    if (pts.length < 2) pts.push([pts[0][0], pts[0][1] + 0.4]);
    pts = RP.smooth(pts, 2);
    // the junction's place and the road's direction into it (over its last 0.8 units)
    const pj = pts[pts.length - 1];
    let b = pts.length - 2;
    while (b > 0 && Math.hypot(pj[0] - pts[b][0], pj[1] - pts[b][1]) < 0.8) b--;
    const hj = Math.atan2(pj[0] - pts[b][0], pj[1] - pts[b][1]) / RAD;
    const ZL = 10;
    let T = poseT(pj[0], pj[1], hj, ZL);
    let way = pts;
    if (!ahead) way = pts.concat(junctionPart(m, view.bend || 0, ZL, chain, P.leg).slice(1).map(T));
    const sq = squeezeOf(way);
    if (sq < 1) {
        way = way.map((q) => [q[0] * sq, q[1]]);
        T = poseT(pj[0], pj[1], hj, ZL, sq);
    }
    return { pts: way, T, zj: ZL, real: true, approach: pts.map((q) => [q[0] * sq, q[1]]), squeeze: sq };
}

/**
 * The manoeuvre after m when it comes close behind it, so the two are drawn as one way (a complex junction):
 * { m, gap, progress } or null. m.next comes from decode.first (the route box's second event). Its distance is
 * taken from the car when it is more than m's, otherwise from m. maxGap: metres (the setting).
 */
function chainOf(m, maxGap, bend) {
    const n = m && m.next;
    if (!n || n.type === 'other' || n.type === 'arrive' || n.type === 'straight') return null;
    const gap = typeof n.gap === 'number' ? n.gap : n.dist !== null && n.dist !== undefined && m.dist !== null && m.dist !== undefined ? (n.dist > m.dist ? n.dist - m.dist : n.dist) : null;
    if (gap === null || gap > (maxGap || 200)) return null;
    // the second turn bends as much as the first has so far
    const full = Math.abs(finalAngle(m)), progress = full ? clamp(Math.abs(bend || 0) / full, 0, 1) : m.type === 'roundabout' ? 1 : 0.5;
    return { m: n, gap, progress };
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
    const ry = (y || 0) - CAM.h, rz = z - CAM.z;
    const zc = Math.max(0.3, -ry * s + rz * c), yc = ry * c + rz * s;
    return [CAM.cx + CAM.f * x / zc, CAM.cy - CAM.f * yc / zc, zc];
}
/**
 * The camera's tilt down from the horizon, degrees (the setting "tilt"): less makes the arrow lie flatter on the
 * road, seen more along it. The camera goes round the point it looks at (as far from it as always), and the
 * picture is fitted so the way starts at the bottom edge and the junction's far side reaches near the top.
 */
const ORBIT = { d: 7 / Math.sin(42 * RAD), z: 7 / Math.tan(42 * RAD) };
function setTilt(deg, bottom) {
    const d = clamp(Number(deg) || 42, 12, 60), b = clamp(Number(bottom) || 8, 0, 120);
    if (CAM.tilt === d && CAM.bottom === b) return;
    CAM.tilt = d;
    CAM.bottom = b;
    CAM.pitch = d * RAD;
    CAM.h = ORBIT.d * Math.sin(CAM.pitch);
    CAM.z = ORBIT.z - ORBIT.d * Math.cos(CAM.pitch);
    // fit: z0 at H - bottom (8, or above the text when it goes under the arrow), the junction's far side near the top
    CAM.f = 1; CAM.cy = 0;
    const H = SIZE[1], y0 = project(0, ARROW.z0)[1], y1 = project(0, DEPTH.far + 5.5)[1];
    CAM.f = (H - b - 14) / (y0 - y1);
    CAM.cy = H - b - CAM.f * y0;
}
/** Room kept under the arrow for the text in "below" (scene.SIZE's bottom pixels). */
const BELOW = 72;
setTilt(42);
const proj = (pts, y) => pts.map((p) => project(p[0], p[1], y));
const projectRaw = project;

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

const U = 2.5;      // metres of the real map to a unit of the scene
const WIDTH = { 1: 5, 2: 4.6, 3: 4.4, 4: 4, 5: 3.6, 6: 3.2, 7: 3, 8: 2.6, 9: 2.2 };

/**
 * The real streets around the junction (m.geo from osm.js) on the road, in grey, the ring as a ring. T: the plain
 * picture's points to this one's (wayInfo); along the real road only the streets near the junction (the road to it
 * is drawn along the way, roadBand).
 */
function drawRealStreets(cv, m, zj, T, real) {
    const surface = [34, 40, 50, 255], edge = [120, 130, 142, 255], P = (q) => proj(q.map(T)).map((p) => [p[0], p[1]]);
    const toScene = (p) => [p[0] / U, zj + p[1] / U];
    const keep = real ? (p) => p[1] > zj - 4 && p[1] < zj + 40 && Math.abs(p[0]) < 30 : (p) => p[1] > ARROW.z0 - 2 && p[1] < zj + 40 && Math.abs(p[0]) < 30;
    m.geo.streets.forEach((st) => {
        const pts = st.pts.map(toScene).filter(keep);
        if (pts.length < 2) return;
        const w = WIDTH[st.cls] || 3;
        const band = outline(pts, w, w, 0.01);
        cv.fill(P(band.slice(0, (band.length - 3) / 2 + 1).concat(band.slice((band.length - 3) / 2 + 2))), surface);
    });
    m.geo.streets.forEach((st) => {
        const pts = st.pts.map(toScene).filter(keep);
        if (pts.length >= 2) cv.stroke(P(pts), 1, edge);
    });
}

/** The road along the way (the real road's bends), grey with its kerbs: the "3D street" style's road to the junction. */
function roadBand(cv, pts, w) {
    if (pts.length < 2) return;
    const band = outline(pts, w, w, 0.01), P = (q) => proj(q).map((p) => [p[0], p[1]]);
    cv.fill(P(band.slice(0, (band.length - 3) / 2 + 1).concat(band.slice((band.length - 3) / 2 + 2))), [34, 40, 50, 255]);
    const edge = rgba([150, 160, 172], 1), side = (sg) => {
        const out = [];
        for (let i = 0; i < pts.length; i++) {
            const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
            out.push([pts[i][0] + sg * (b[1] - a[1]) / l * w / 2, pts[i][1] - sg * (b[0] - a[0]) / l * w / 2]);
        }
        return out;
    };
    cv.stroke(P(side(1)), 2, edge);
    cv.stroke(P(side(-1)), 2, edge);
}

function drawStreet(cv, m, zj, col, info) {
    const T = info && info.T || ((q) => q), real = !!(info && info.real), PT = (q) => proj(q.map(T)).map((p) => [p[0], p[1]]);
    const pT = (x, z, y) => { const q = T([x, z]); return project(q[0], q[1], y); };
    // along the real road: the road band follows its bends, the junction's streets turned to its direction there
    if (real) roadBand(cv, info.approach, RW * 0.7);
    if (m && m.type === 'ahead') return;
    if (m && m.geo && m.geo.streets && m.geo.streets.length) return drawRealStreets(cv, m, zj, T, real);
    const surface = [34, 40, 50, 255], edge = rgba([150, 160, 172], 1), lane = rgba([110, 118, 130], 1);
    const full = finalAngle(m);
    const polys = [];
    if (!real) polys.push(strip(0, ARROW.z0 - 1, 0, zj - ARROW.z0 + 1 + (m && m.type === 'roundabout' ? 0 : 2.5), RW));
    if (m && m.type === 'roundabout') {
        const R = 2.8, cz = zj + R, ring = [];
        for (let a = 0; a <= 360; a += 8) ring.push([(R + 1.6) * Math.cos(a * RAD), cz + (R + 1.6) * Math.sin(a * RAD)]);
        cv.fill(PT(ring), surface);
        const island = [];
        for (let a = 0; a <= 360; a += 8) island.push([(R - 1.6) * Math.cos(a * RAD), cz + (R - 1.6) * Math.sin(a * RAD)]);
        cv.fill(PT(island), [0, 0, 0, 255]);
        cv.stroke(PT(island), 2, edge);
        // a road out at every exit up to the one to take
        ringExits(m).forEach((e) => {
            const q = ringPoint(zj, e.travel, R + 1.2);
            polys.push(strip(q[0], q[1], 90 - (-90 + e.travel), 6, e.take ? 5 : 4));
        });
    } else if (m && m.type !== 'straight' && m.type !== 'arrive' && m.type !== 'uturn' && Math.abs(full) > 1) {
        // the cross street: the one to take at its angle, and the other way when it is a plain turn
        const side = full > 0 ? 1 : -1;
        polys.push(strip(side * RW / 2, zj + 0.6, full, 14, RW * 0.9));
        if (Math.abs(full) >= 60 && Math.abs(full) <= 120) polys.push(strip(-side * RW / 2, zj + 0.6, -full, 12, RW * 0.9));
        polys.push(strip(0, zj + 1.5, 0, 16, RW));
    } else polys.push(strip(0, zj, 0, 22, RW));
    polys.forEach((q) => cv.fill(PT(q), surface));
    if (!real) {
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
    }
    if (m && m.type === 'arrive') {
        // the destination: a pin on its side
        const sx = m.side === 'left' ? -4 : m.side === 'right' ? 4 : 0, b = pT(sx, zj + 1.5), t = pT(sx, zj + 1.5, 2.2);
        cv.line(b[0], b[1], t[0], t[1], 3, col);
        cv.circle(t[0], t[1], Math.max(6, 60 / t[2] * 2), col);
    }
}

/** A chevron's brightness for the pulse setting, 0.35..1 (as the GPU's pulseAt): along = 0..1 of the way. */
function pulseAt(mode, t, along) {
    if (mode !== 'wave' && mode !== 'blink') return 1;
    const w = mode === 'wave' ? 0.5 + 0.5 * Math.cos(2 * Math.PI * (t * 1.2 - along)) : 0.5 + 0.5 * Math.cos(2 * Math.PI * t * 1.5);
    return 0.35 + 0.65 * w * w;
}

function chevrons(cv, pts, col, phase, size, pulse, time) {
    // a chevron every 2 m along the way (k times it, the setting "chevron size"), moving forward with the phase,
    // the far ones dimmer; no arrow head at the end (the chevrons point the way themselves)
    const k = clamp(size || 1, 0.6, 2);
    let acc = 0;
    const cum = [0];
    for (let i = 1; i < pts.length; i++) { acc += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); cum.push(acc); }
    const at = (s) => {
        let i = 1;
        while (i < cum.length - 1 && cum[i] < s) i++;
        const t = (s - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1), a = pts[i - 1], b = pts[i];
        return [[a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], [b[0] - a[0], b[1] - a[1]]];
    };
    const gap = 2.0 * k, w = ARROW.w * 0.75 * k, len = 0.9 * k, th = 0.5 * k;
    for (let s = (phase || 0) * gap; s < acc - len; s += gap) {
        const r = at(s), p = r[0], dl = Math.hypot(r[1][0], r[1][1]) || 1, dx = r[1][0] / dl, dz = r[1][1] / dl, nx = dz, nz = -dx;
        const tip = [p[0] + dx * len, p[1] + dz * len];
        const shape = [[p[0] - nx * w, p[1] - nz * w], tip, [p[0] + nx * w, p[1] + nz * w],
            [p[0] + nx * w - dx * th, p[1] + nz * w - dz * th], [tip[0] - dx * th, tip[1] - dz * th], [p[0] - nx * w - dx * th, p[1] - nz * w - dz * th]];
        const fade = (1 - 0.45 * clamp(s / (acc || 1), 0, 1)) * pulseAt(pulse, time || 0, s / (acc || 1));
        cv.fill(proj(shape).map((q) => [q[0], q[1]]), rgba(col, 1, fade));
    }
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

/** The ring and every exit up to the one to take: the others grey and numbered, the one to take in the colour. */
function ringDecor(cv, m, zj, col, street, T) {
    T = T || ((q) => q);
    const grey = [92, 100, 112, 255], P = (q) => proj(q.map(T)).map((p) => [p[0], p[1]]);
    const project = (x, z) => { const q = T([x, z]); return projectRaw(q[0], q[1]); };
    if (!street) {
        const ring = [];
        for (let a = 0; a <= 360; a += 6) { const q = ringPoint(zj, a); ring.push([q[0], q[1]]); }
        cv.stroke(P(ring), 3, grey);
    }
    ringExits(m).forEach((e) => {
        const a = ringPoint(zj, e.travel), b = ringPoint(zj, e.travel, RING.R + 2.4);
        const pa = project(a[0], a[1]), pb = project(b[0], b[1]);
        cv.line(pa[0], pa[1], pb[0], pb[1], e.take ? 6 : 4, e.take ? rgba(col, 1) : grey);
        if (e.number && !e.take) {
            const l = ringPoint(zj, e.travel, RING.R + 3.3), t = project(l[0], l[1]);
            cv.text(String(e.number), t[0], t[1] + 8, 22, [150, 158, 170, 255], { font: 'bold', align: 'center', literal: true });
        }
    });
}

/** The number of the exit to take, big, in a disc of the colour at the end of its road. */
function ringBadge(cv, m, zj, col, T) {
    if (!m.exitNumber) return;
    const e = ringExits(m).filter((x) => x.take)[0], q = (T || ((p) => p))(ringPoint(zj, e.travel, RING.R + 3.6)), t = project(q[0], q[1]);
    const x = clamp(t[0], 34, SIZE[0] - 34), y = clamp(t[1] - 26, 30, SIZE[1] - 30);
    cv.circle(x, y, 27, [0, 0, 0, 255]);
    cv.circle(x, y, 24, rgba(col, 1));
    cv.text(String(m.exitNumber), x, y + 12, 34, [0, 0, 0, 255], { font: 'bold', align: 'center', literal: true });
}

/**
 * The way the arrow goes for this view, as draw() draws it: { pts: [[x, z], ...] on the road, T (a point of the
 * plain picture, junction at [0, zj], to this one: the ring and the streets follow the road's direction), zj }.
 */
function wayInfo(view, opts) {
    opts = opts || {};
    const m = view.m, bend = view.bend || 0, auto = opts.complex !== 'off';
    const chain = auto ? (view.chain === undefined ? chainOf(m, opts.maxGap, bend) : view.chain) : null;
    const real = realWay(view, opts, chain);
    if (real) return real;
    const zj = depth(view.dist);
    return { pts: centerline(m, bend, zj, chain), T: (q) => q, zj, real: false };
}
function wayOf(view, opts) { return wayInfo(view, opts).pts; }

/**
 * The picture. view = { m, dist, bend, phase }; opts = { style, color, bright (0..1), arrow (false: all but the arrow) }.
 * Returns cv. The distance and road are drawn by the caller (text, the kit's fonts).
 */
function draw(cv, view, opts) {
    opts = opts || {};
    const style = opts.style || 'ribbon', col = COLORS[opts.color] || COLORS.cyan;
    const m = view.m, bend = view.bend || 0;
    const auto = opts.complex !== 'off';
    const info = wayInfo(view, opts), pts = info.pts, zj = info.zj, T = info.T;
    const ring = outline(pts, ARROW.w, ARROW.headW, ARROW.headL);
    const P = (q) => proj(q).map((p) => [p[0], p[1]]);
    if (style === 'street') drawStreet(cv, m, zj, rgba(col, 1), info);
    const round = m && m.type === 'roundabout';
    if (round && auto) ringDecor(cv, m, zj, col, style === 'street', T);
    // a fork: the branch not taken too, dim, so the way to keep to stands out
    if (auto && m && m.type === 'fork' && Math.abs(bend) >= 0.5) {
        const o = info.real ? junctionPart({ type: 'turn' }, -bend, zj).map(T) : centerline({ type: 'turn' }, -bend, zj);
        const other = outline(o, ARROW.w * 0.8, ARROW.headW * 0.7, ARROW.headL * 0.8);
        cv.fill(P(other), rgba([120, 128, 140], 1, 0.75));
    }
    if (opts.arrow === false) { /* the arrow itself drawn by the GPU (gpu.js) */ } else if (style === 'ribbon' || style === 'street') {
        const glow = outline(pts, ARROW.w * 1.55, ARROW.headW * 1.25, ARROW.headL * 1.15);
        cv.fill(P(glow), rgba(col, 1, 0.33));
        cv.fill(P(ring), rgba(col, 1));
        // a bright spine
        const spine = P(pts.slice(0, Math.max(2, pts.length - Math.ceil(ARROW.headL / 0.4))));
        cv.stroke(spine, 2, [255, 255, 255, 230]);
    } else if (style === 'chevrons') chevrons(cv, pts, col, view.phase || 0, opts.chevronSize, opts.pulse, view.time);
    else if (style === 'solid') solid(cv, ring, col);
    else {
        const line = P(pts.slice(0, Math.max(2, pts.length - Math.ceil(ARROW.headL / 0.4) + 1)));
        cv.stroke(line, 5, rgba(col, 1));
        cv.fill(P(headOf(ring)), rgba(col, 1));
    }
    if (round && auto) ringBadge(cv, m, zj, col, T);
    if (opts.bright !== undefined && opts.bright < 0.995) dim(cv, opts.bright);
    return cv;
}

/** Every pixel's colour times k (the HUD's brightness setting; black stays see-through). */
function dim(cv, k) {
    const d = cv.d;
    for (let i = 0; i < d.length; i += 4) { d[i] = d[i] * k; d[i + 1] = d[i + 1] * k; d[i + 2] = d[i + 2] * k; }
    return cv;
}

module.exports = { SIZE, CAM, ARROW, BELOW, setTilt, pulseAt, wayOf, wayInfo, realWay, junctionPart, STEPS, COLORS, STYLES: ['ribbon', 'chevrons', 'solid', 'street', 'minimal'], depth, finalAngle, targetBend, Bender, centerline, chainOf, ringExits, ringTravel, outline, project, draw, dim };
