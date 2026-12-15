'use strict';
/**
 * roadpath.js - a road as a line of points: resampled, smoothed, measured. Used for the way the car will drive
 * (osm.js puts it on the manoeuvre as m.path, scene.js draws the arrow along it).
 *
 *   resample(pts, step, end)   -> points every step along pts, up to end (its length) and the exact end
 *   smooth(pts, k)             -> each point the mean of k on each side, fewer near the ends (the ends stay)
 *   make(pts)                  -> { pts, s (metres along each point), len }
 *   at(path, d)                -> the point d along the path
 *   headingAt(path, d)         -> the direction there in degrees, right + (x right, y ahead)
 *   bendAhead(path, from, look)-> { deg, at }: the most the road turns away from its direction at `from` within look
 *
 * Points are [x, y]: x to the right, y ahead (or east / north: only the turning sense matters). Plain Node 8.
 */
const RAD = Math.PI / 180;
const wrap = (a) => { a = ((a + 180) % 360 + 360) % 360 - 180; return a === -180 ? 180 : a; };

function resample(pts, step, end) {
    if (!pts || !pts.length) return [];
    const out = [[pts[0][0], pts[0][1]]];
    const stop = end === undefined || end === null ? Infinity : end;
    let acc = 0, next = step;
    for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (!l) continue;
        while (next <= acc + l && next <= stop) {
            const t = (next - acc) / l;
            out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
            next += step;
        }
        if (acc + l >= stop) {
            const t = (stop - acc) / l, last = out[out.length - 1], e = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
            if (Math.hypot(e[0] - last[0], e[1] - last[1]) > step * 0.05) out.push(e);
            return out;
        }
        acc += l;
    }
    const last = out[out.length - 1], e = pts[pts.length - 1];
    if (Math.hypot(e[0] - last[0], e[1] - last[1]) > step * 0.05) out.push([e[0], e[1]]);
    return out;
}

function smooth(pts, k) {
    const n = pts.length;
    if (n < 3 || !k) return pts.slice();
    const out = [];
    for (let i = 0; i < n; i++) {
        const h = Math.min(k, i, n - 1 - i);
        let x = 0, y = 0;
        for (let j = i - h; j <= i + h; j++) { x += pts[j][0]; y += pts[j][1]; }
        out.push([x / (2 * h + 1), y / (2 * h + 1)]);
    }
    return out;
}

function make(pts) {
    const s = [0];
    for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    return { pts, s, len: s[s.length - 1] || 0 };
}

/** The index i with s[i] <= d < s[i + 1] (binary search). */
function seg(path, d) {
    const s = path.s;
    let lo = 0, hi = s.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (s[mid] <= d) lo = mid; else hi = mid; }
    return lo;
}

function at(path, d) {
    const p = path.pts, n = p.length;
    if (n === 1 || d <= 0) return p[0];
    if (d >= path.len) return p[n - 1];
    const i = seg(path, d), l = path.s[i + 1] - path.s[i], t = l ? (d - path.s[i]) / l : 0;
    return [p[i][0] + (p[i + 1][0] - p[i][0]) * t, p[i][1] + (p[i + 1][1] - p[i][1]) * t];
}

/** The direction at d: of the chord over the next 4 m (the last 4 m at the end). */
function headingAt(path, d) {
    const L = 4, a0 = Math.max(0, Math.min(d, path.len - L)), a = at(path, a0), b = at(path, Math.min(path.len, a0 + L));
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-6) return 0;
    return Math.atan2(b[0] - a[0], b[1] - a[1]) / RAD;
}

function bendAhead(path, from, look) {
    const h0 = headingAt(path, from), end = Math.min(path.len, from + look);
    let best = { deg: 0, at: 0 };
    for (let d = from; d <= end; d += 4) {
        const dev = wrap(headingAt(path, d) - h0);
        if (Math.abs(dev) > Math.abs(best.deg)) best = { deg: dev, at: d - from };
    }
    return best;
}

module.exports = { resample, smooth, make, at, headingAt, bendAhead, wrap, RAD };
