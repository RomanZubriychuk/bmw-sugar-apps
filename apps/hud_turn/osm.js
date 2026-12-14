'use strict';
/**
 * osm.js - the manoeuvre made exact with the road map: where the car is (its GPS from the navigation, position.js),
 * the road it is on, the junction the route box's distance points at, the exact angle of the street to take, a
 * roundabout's real exits, and the streets around the junction for the "3D street" style.
 *
 *   const p = new Precise(map, log);
 *   p.update(fix)                           every GPS fix: keeps the heading
 *   p.resolve(m) -> m with .precise / .ring / .geo, or m as it was when the map has nothing to say
 * Worked out again once a second at most, and kept per junction, so the picture does not jump between fixes.
 * Plain Node 8.
 */
const roads = require('./roads');

const EVERY_MS = 1000, HEADING_M = 8;

class Precise {
    constructor(map, log) {
        this.map = map;
        this.log = log || { info() {}, warn() {} };
        this.track = [];
        this.heading = null;
        this.last = null;       // { t, key, out }
        this.stat = { matched: null, junction: null, angle: null, ms: 0, error: null };
    }

    /** A GPS fix: { lat, lon }. The heading from where the car was HEADING_M or more before. */
    update(fix) {
        if (!fix) return;
        const t = this.track;
        if (!t.length || t[t.length - 1].lat !== fix.lat || t[t.length - 1].lon !== fix.lon) t.push({ lat: fix.lat, lon: fix.lon });
        if (t.length > 30) t.shift();
        const F = roads.frame(fix.lat, fix.lon);
        for (let i = t.length - 2; i >= 0; i--) {
            const p = F.xy(t[i].lat, t[i].lon), d = Math.hypot(p[0], p[1]);
            if (d >= HEADING_M) { this.heading = (Math.atan2(-p[0], -p[1]) * 180 / Math.PI + 360) % 360; break; }
        }
        this.fix = fix;
    }

    /** m made exact where the map knows the junction; else m itself. */
    resolve(m) {
        if (!m || !this.fix || !this.map || !(m.dist >= 0)) return m;
        const now = Date.now(), key = [m.type, m.angle, m.exit, m.exitNumber, m.road].join('|');
        if (this.last && this.last.key === key && now - this.last.t < EVERY_MS) return this._apply(m, this.last.out);
        const t0 = Date.now();
        let out = null;
        try {
            const match = this.map.match(this.fix, this.heading);
            this.stat.matched = match ? match.way.name || '(без назви)' : null;
            if (match) {
                const j = this.map.junctionAhead(match, m.dist, this.heading);
                if (j) {
                    // the same junction as before: keep what was found when the car was further off (no jumping)
                    const jk = j.lat.toFixed(6) + ',' + j.lon.toFixed(6);
                    if (this.last && this.last.key === key && this.last.out && this.last.out.jk === jk) out = this.last.out;
                    else {
                        const take = roads.pickBranch(j, m);
                        out = { jk, precise: take ? Math.round(take.angle) : null, street: take ? take.name : null, geo: roads.localGeometry(j, 90, take, m) };
                        if (j.ring) out.ringExits = out.geo.ring.exits;
                        this.log.info('osm: junction ' + Math.round(j.along) + ' m ahead, ' + j.branches.length + ' ways out'
                            + (take ? ', the turn ' + Math.round(take.angle) + '°' : '') + (j.ring ? ', roundabout with ' + j.ring.exits.length + ' exits' : ''));
                    }
                }
            }
            this.stat.junction = out ? out.jk : null;
            this.stat.angle = out ? out.precise : null;
            this.stat.error = null;
        } catch (e) {
            this.stat.error = String(e && e.message || e);
            this.log.warn('osm: ' + (e && e.stack || e));
        }
        this.stat.ms = Date.now() - t0;
        this.last = { key, t: now, out };
        return this._apply(m, out);
    }

    _apply(m, out) {
        if (!out) return m;
        const r = Object.assign({}, m, { geo: out.geo });
        if (out.precise !== null && out.precise !== undefined && (m.type === 'turn' || m.type === 'fork')) r.precise = out.precise;
        if (out.ringExits && m.type === 'roundabout') r.ringExits = out.ringExits;
        if (out.street && !m.road) r.road = out.street;
        return r;
    }
}

module.exports = { Precise };
