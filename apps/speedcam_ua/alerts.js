'use strict';
/**
 * alerts.js - decides when a camera is coming up.
 *
 *   const eng = new AlertEngine(cameras, settings);
 *   eng.update({ lat, lon, t }, speedKmh)  -> the alert to show, or null:
 *       { id, cam, dist (m, rounded), limit, speed, over: 0 | 1 | 2, label }
 *       over 0: within the limit, 1: over it, 2: fast enough for a fine in the camera's country (fines.js)
 *
 * Heading comes from the track: the bearing between fixes at least HEAD_MIN_M apart. A camera is "ahead" when the
 * bearing to it is within AHEAD_DEG of the heading (wider when close, for bends). The warning starts at
 * lead seconds x speed (at least minWarn, at most maxWarn metres) and stays until the camera is passed: it was under
 * PASS_M and then falls behind or gets further again. A passed camera stays quiet for COOL_MS. One the car turns away
 * from before that is only dropped: it warns again when it is ahead again (a hairpin, a roundabout). A camera nearer
 * and straighter ahead (a slip road's) takes over from the one being warned about.
 * The official list has no travel direction per camera, so a camera for the other carriageway warns too.
 *
 * Plain Node 8.
 */
const geo = require('./geo');
const { isFine } = require('./fines');

const HEAD_MIN_M = 12;          // a heading from fixes this far apart (GPS noise at a crawl)
const AHEAD_DEG = 30;           // within this of the heading: ahead
const AHEAD_NEAR_DEG = 60;      // ... closer than NEAR_M
const NEAR_M = 200;
const CROSS_DEG = 60;           // the camera's road is more than this across the heading: another road
const PASS_M = 90;              // closer than this, then further again: passed
const COOL_MS = 120000;         // a passed camera is quiet this long
const PAIR_M = 200;             // ... and so are the cameras this close to it (the other carriageway's, 70 such pairs)
const AWAY_FIXES = 3;           // behind for this many fixes in a row: turned away from it
const LEAVE_M = 400;            // this much further than where its warning started: left it
const MIN_KMH = 8;              // no new alerts slower than this
const ZONE_M = 2000;            // a danger zone (France) starts this far before the camera ...
const ZONE_FAST_M = 4000;       // ... at motorway speed (110 km/h and over)

class Track {
    constructor() { this.anchor = null; this.heading = null; this.headingT = 0; }
    feed(fix) {
        if (!this.anchor) { this.anchor = fix; return this.heading; }
        const d = geo.distance(this.anchor.lat, this.anchor.lon, fix.lat, fix.lon);
        if (d >= HEAD_MIN_M) {
            this.heading = geo.bearing(this.anchor.lat, this.anchor.lon, fix.lat, fix.lon);
            this.headingT = fix.t;
            this.anchor = fix;
        }
        // a heading older than 20 s (stopped for long): unknown until the car moves again
        if (this.heading !== null && fix.t - this.headingT > 20000) this.heading = null;
        return this.heading;
    }
}

/** Does a camera take over from the one being warned about: nearer and straighter ahead, or about as near and much straighter? */
function better(n, d, off) {
    return (n.d < d - 30 && n.off < off - 5) || (d > PASS_M && n.d < d + 50 && n.off < off - 10);
}

/** Is the camera on a road that crosses the car's? Only where the pack knows that road's course. */
function crossing(cam, heading) {
    if (typeof cam.course !== 'number') return false;
    const d = Math.abs(geo.angleDiff(heading, cam.course));
    return d > CROSS_DEG && d < 180 - CROSS_DEG;
}

class AlertEngine {
    /**
     * cameras: [{ id, lat, lon, limit (km/h or null), label, legal ('ok' | 'zones'), units, iso }]; opts(): { lead (s), minWarn (m), maxWarn (m), tolerance (km/h) }
     * (read on every update, so a settings change works at once).
     */
    constructor(cameras, opts) {
        this.setCameras(cameras);
        this.opts = typeof opts === 'function' ? opts : () => (opts || {});
        this.track = new Track();
        this.active = null;        // { cam, reach, minD, lastD, growing, away }
        this.cool = new Map();     // id -> t until quiet
        this.lastFix = null;
    }

    /** A new camera list (the packs in use changed): the camera being warned about stays until it is passed. */
    setCameras(cameras) {
        this.index = new geo.GridIndex(cameras);
        this.count = cameras.length;
        this.hasZones = cameras.some((c) => c.legal === 'zones');
    }

    /**
     * Where a camera's warning starts. A "zones" country (France) may only be told of a danger zone, never of the
     * camera's place: the zone starts 2 km before it, 4 km at motorway speed, so it does not give the place away.
     */
    warnFor(cam, speedKmh) {
        const d = this.warnDistance(speedKmh);
        return cam && cam.legal === 'zones' ? Math.max(d, speedKmh >= 110 ? ZONE_FAST_M : ZONE_M) : d;
    }

    warnDistance(speedKmh) {
        const o = this.opts();
        const lead = o.lead || 20, lo = o.minWarn || 300, hi = o.maxWarn || 1000;
        return Math.max(lo, Math.min(hi, (speedKmh / 3.6) * lead));
    }

    _over(speed, limit, iso) {
        const tol = this.opts().tolerance || 0;
        if (!(limit > 0) || !(speed >= 0)) return 0;
        if (isFine(speed, limit, iso)) return 2;
        return speed > limit + tol ? 1 : 0;
    }

    _alert(a, speed) {
        const d = Math.round(a.lastD / 10) * 10;
        return { id: a.cam.id, cam: a.cam, dist: d, limit: a.cam.limit, speed: Math.round(speed), over: this._over(speed, a.cam.limit, a.cam.iso), label: a.cam.label,
            zone: a.cam.legal === 'zones', units: a.cam.units || 'kmh' };
    }

    update(fix, speedKmh) {
        if (!fix) { return this.active ? this._alert(this.active, speedKmh || 0) : null; }
        this.lastFix = fix;
        const speed = speedKmh >= 0 ? speedKmh : 0;
        const heading = this.track.feed(fix);
        for (const k of Array.from(this.cool.keys())) if (this.cool.get(k) <= fix.t) this.cool.delete(k);

        // the camera being warned about: still coming, or passed?
        if (this.active) {
            const a = this.active, c = a.cam;
            const d = geo.distance(fix.lat, fix.lon, c.lat, c.lon);
            const off = heading === null ? 0 : Math.abs(geo.angleDiff(heading, geo.bearing(fix.lat, fix.lon, c.lat, c.lon)));
            const behind = d > 30 && off > 100;
            a.away = behind ? a.away + 1 : 0;
            a.growing = d > a.lastD + 3 ? a.growing + 1 : d < a.lastD - 3 ? 0 : a.growing;
            a.minD = Math.min(a.minD, d);
            a.lastD = d;
            const passed = a.minD < PASS_M && (behind || a.growing >= 2);
            if (!passed && a.away < AWAY_FIXES && d <= a.reach + LEAVE_M) {
                const n = this._ahead(fix, heading, speed);
                if (n && better(n, d, off)) this._start(n, speed);
                return this._alert(this.active, speed);
            }
            if (passed) {
                this.cool.set(c.id, fix.t + COOL_MS);
                this.index.near(c.lat, c.lon, PAIR_M).forEach((n) => this.cool.set(n.item.id, fix.t + COOL_MS));
            }
            this.active = null;
        }

        const n = this._ahead(fix, heading, speed);
        if (!n) return null;
        this._start(n, speed);
        return this._alert(this.active, speed);
    }

    _start(n, speed) {
        this.active = { cam: n.item, reach: this.warnFor(n.item, speed), minD: n.d, lastD: n.d, growing: 0, away: 0 };
    }

    /** The nearest camera to warn about now: { item, d, off (degrees from straight ahead) } or null. */
    _ahead(fix, heading, speed) {
        if (heading === null || speed < MIN_KMH) return null;
        const reach = this.hasZones ? this.warnFor({ legal: 'zones' }, speed) : this.warnDistance(speed);
        const near = this.index.near(fix.lat, fix.lon, reach);
        for (const n of near) {
            const c = n.item;
            if (this.cool.has(c.id) || n.d > this.warnFor(c, speed)) continue;
            const off = Math.abs(geo.angleDiff(heading, geo.bearing(fix.lat, fix.lon, c.lat, c.lon)));
            if (off > (n.d < NEAR_M ? AHEAD_NEAR_DEG : AHEAD_DEG)) continue;
            if (crossing(c, heading)) continue;
            return { item: c, d: n.d, off };
        }
        return null;
    }

    /** Nearest camera at any distance (the page): { cam, d } or null. */
    nearest(fix) {
        if (!fix) return null;
        const n = this.index.nearest(fix.lat, fix.lon);
        return n ? { cam: n.item, d: n.d } : null;
    }
}

module.exports = { AlertEngine, Track };
