'use strict';
/**
 * sections.js - average speed sections: from the first camera to the last, the car's average so far.
 *
 *   const s = new Sections(); s.set(packs.sections(codes));
 *   s.update(fix, speedKmh, heading) -> null | { section, len (m), avg (km/h), left (m) }
 *   hold(that, limit) -> km/h | null    the most to drive from here to end within the limit
 *
 * The average is the way along the section's road divided by the time since its start. A section joined after its
 * start is not measured: the cameras did not see the car enter either. Plain Node 8.
 */
const geo = require('./geo');

const ON_M = 35;            // entering: this near to the road
const OFF_M = 60, OFF_FIXES = 3;    // left the road
const TURN_DEG = 45;
const MIN_KMH = 5;
const GAP_MS = 600000;      // no position for this long: given up
const FAST_MS = 70;
const SLOW_SHARE = 0.7;     // no advice to drive slower than this share of the limit

function measured(sec, path) {
    const at = [0];
    for (let i = 1; i < path.length; i++) at.push(at[i - 1] + geo.distance(path[i - 1][0], path[i - 1][1], path[i][0], path[i][1]));
    return { sec, path, at, len: at[at.length - 1], lat: path[0][0], lon: path[0][1] };
}

/** The point of the way nearest to the fix, looking only from `lo` to `hi` metres along it: { d, s, brg }. */
function project(way, fix, lo, hi) {
    const ky = 111320, kx = ky * Math.cos(fix.lat * Math.PI / 180);
    let best = null;
    for (let i = 1; i < way.path.length; i++) {
        if (way.at[i] < lo || way.at[i - 1] > hi) continue;
        const a = way.path[i - 1], b = way.path[i];
        const ax = (a[1] - fix.lon) * kx, ay = (a[0] - fix.lat) * ky, dx = (b[1] - a[1]) * kx, dy = (b[0] - a[0]) * ky, l2 = dx * dx + dy * dy;
        const f = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
        const d = Math.hypot(ax + f * dx, ay + f * dy);
        if (!best || d < best.d) best = { d, s: way.at[i - 1] + f * (way.at[i] - way.at[i - 1]), brg: geo.bearing(a[0], a[1], b[0], b[1]) };
    }
    return best;
}

/** The speed for the way left that brings the average down to the limit; null: not over it, or only by crawling. */
function hold(r, limit) {
    if (!(limit > 0) || !(r.avg > limit)) return null;
    const hours = r.len / limit - (r.len - r.left) / r.avg;
    const v = hours > 0 ? r.left / hours : 0;
    return v >= limit * SLOW_SHARE ? v : null;
}

class Sections {
    constructor() { this.set([]); this.on = null; }

    /** list: [{ id, path: [[lat, lon], ...], directed, ... }]; the one being driven goes on. */
    set(list) {
        const ways = [];
        list.forEach((sec) => {
            ways.push(measured(sec, sec.path));
            if (!sec.directed) ways.push(measured(sec, sec.path.slice().reverse()));
        });
        this.starts = new geo.GridIndex(ways);
    }

    update(fix, speedKmh, heading) {
        if (this.on) {
            const o = this.on, dt = fix.t - o.t;
            const p = dt < GAP_MS ? project(o.way, fix, o.s - 30, o.s + 100 + FAST_MS * dt / 1000) : null;
            o.t = fix.t;
            if (p && p.d <= OFF_M) { o.off = 0; o.s = Math.max(o.s, p.s); } else o.off++;
            if (!p || o.off >= OFF_FIXES || o.s >= o.way.len - 1) this.on = null;
        }
        if (!this.on) this._enter(fix, speedKmh, heading);
        if (!this.on) return null;
        const o = this.on, sec = (fix.t - o.t0) / 1000;
        return { section: o.way.sec, len: o.way.len, avg: sec > 0 ? o.s / sec * 3.6 : speedKmh, left: o.way.len - o.s };
    }

    _enter(fix, speedKmh, heading) {
        if (heading === null || !(speedKmh >= MIN_KMH)) return;
        const v = speedKmh / 3.6, reach = Math.max(80, v * 3);
        let best = null;
        this.starts.near(fix.lat, fix.lon, reach + ON_M).forEach((n) => {
            const p = project(n.item, fix, 0, reach);
            if (!p || p.d > ON_M || p.s <= 0 || p.s > reach || Math.abs(geo.angleDiff(heading, p.brg)) > TURN_DEG) return;
            if (!best || n.item.len > best.way.len) best = { way: n.item, s: p.s };
        });
        if (best) this.on = { way: best.way, s: best.s, t: fix.t, t0: fix.t - best.s / v * 1000, off: 0 };
    }
}

module.exports = { Sections, hold };
