'use strict';
/**
 * guidance.js - the next manoeuvre while a navigation guides, read from the head unit over SOME/IP. Read-only.
 *
 * The BMW navigation fills the route box (the next turns on the cluster) with its own route and with a phone's
 * (CarPlay / Android Auto: Google Maps, Waze, Apple Maps, when the app passes its guidance to the car). Which
 * interface and member carry it depends on the firmware, so the Store build on the car (tools/store_build.py) looks
 * for them in /etc/oap/someip/someip-interfaces.json and lists them in guidance_candidates.js: role "list" (the
 * route box: GuidanceEventList and the like) and role "state" (guidanceState, guidingProvider). Every candidate is
 * watched; decode.js finds the events in whatever comes.
 *
 * The box rounds its distance ("300", then "250", "1,5" km) and does not send it every second, so between two
 * values the distance runs down with the car's speed and starts again from each new value.
 * Plain Node 8.
 */
const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');
const decode = require('./decode');

const HOLD_MS = 3000;          // the box empties now and then while guiding (a recalculation): keep the turn that long
const SAMPLE_MAX = 6000;

function mono() { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; }

/**
 * A value's keys and types, short, for the log and the diagnostics page: numbers with their values (directions,
 * distances, counts), strings only by length, bytes by length and their first 40 as hex.
 */
function shape(v, depth) {
    depth = depth || 0;
    if (v === null || v === undefined) return String(v);
    if (Buffer.isBuffer(v) || v instanceof Uint8Array) return 'bytes(' + v.length + ':' + Buffer.from(v).slice(0, 40).toString('hex') + ')';
    if (Array.isArray(v)) return '[' + v.length + ': ' + (v.length && depth < 5 ? v.slice(0, 2).map((x) => shape(x, depth + 1)).join(' | ') : '') + ']';
    if (typeof v === 'object') return depth > 5 ? '{…}' : '{' + Object.keys(v).slice(0, 14).map((k) => k + ':' + shape(v[k], depth + 1)).join(',') + '}';
    if (typeof v === 'number') return String(Math.round(v * 1000) / 1000);
    if (typeof v === 'string') return 's' + v.length;
    return typeof v;
}

class Guidance extends EventEmitter {
    constructor(signals, log, candidates, dataDir) {
        super();
        this.signals = signals;
        this.log = log;
        this.dataDir = dataDir;
        this.cands = (candidates || []).map((c) => Object.assign({ count: 0, hits: 0, misses: 0, error: null, logged: false, last: null }, c));
        this.m = null;           // the manoeuvre now: decode.maneuver + src
        this.anchor = null;      // { d, t, key }: the last distance the box sent
        this.seenT = 0;
        this.state = {};         // guidanceState / guidingProvider as numbers
        this.sample = null;
    }

    start() {
        if (!this.signals || !this.signals.watch) return this;
        const groups = {};
        this.cands.forEach((c) => { const k = c.iface + '|' + (c.inst || '1'); (groups[k] = groups[k] || []).push(c); });
        Object.keys(groups).forEach((k) => {
            const list = groups[k], c0 = list[0], handlers = {};
            list.forEach((c) => { handlers[c.name] = (v) => this._value(c, v); });
            const poll = list.some((c) => c.poll);
            Promise.resolve(this.signals.watch(c0.iface, c0.inst || '1', handlers, this.log, poll ? { pollMs: 1000 } : undefined))
                .then((s) => {
                    const err = s && s.error ? String(s.error) : null;
                    list.forEach((c) => { c.error = err; });
                    this.log.info('guidance: ' + c0.iface + ' (' + list.map((c) => c.name).join(', ') + ')' + (err ? ' error: ' + err : ' watched'));
                })
                .catch((e) => list.forEach((c) => { c.error = String(e && e.message || e); }));
        });
        return this;
    }

    _keep(c, v) {
        try {
            const s = JSON.stringify(v, (k, x) => (x && x.type === 'Buffer' && Array.isArray(x.data) ? 'hex:' + Buffer.from(x.data).toString('hex') : x));
            this.sample = { src: c.iface + '.' + c.name, at: Date.now(), json: s.length > SAMPLE_MAX ? s.slice(0, SAMPLE_MAX) + '…' : s };
        } catch (e) { this.sample = { src: c.name, at: Date.now(), json: String(e) }; }
    }

    _value(c, v) {
        c.count++;
        c.last = mono();
        try { c.shape = shape(v).slice(0, 900); } catch (e) { c.shape = '?'; }
        try {
            if (c.role === 'state') {
                const n = typeof v === 'number' ? v : v && typeof v === 'object' ? Object.keys(v).map((k) => v[k]).find((x) => typeof x === 'number') : null;
                if (typeof n === 'number') { this.state[c.name] = n; c.hits++; }
                return;
            }
            this._keep(c, v);
            const r = decode.fromValue(v);
            if (!r) {
                c.misses++;
                if (!c.logged) {
                    c.logged = true;
                    this.log.info('guidance: ' + c.name + ' sent nothing like a route box; its shape: ' + shape(v).slice(0, 600));
                    // kept for a look without pressing anything: guidance_sample_<member>.json in the app's data folder
                    if (this.dataDir) try { fs.writeFileSync(path.join(this.dataDir, 'guidance_sample_' + String(c.name).replace(/[^\w]/g, '_') + '.json'), JSON.stringify(this.sample, null, 1)); } catch (e) { /* read-only */ }
                }
                return;
            }
            c.hits++;
            this.set(decode.first(r.events), c.iface.split('.').pop() + '.' + c.name);
        } catch (e) {
            this.log.warn('guidance ' + c.name + ': ' + (e && e.stack || e));
        }
    }

    /** A manoeuvre from a source (or the test): m or null. */
    set(m, src) {
        const now = mono();
        if (!m) {
            // an empty box for a moment while guiding: keep the turn
            if (this.m && now - this.seenT < HOLD_MS) return;
            if (this.m) this.log.info('guidance: no manoeuvre');
            this.m = null;
            this.anchor = null;
            this.emit('change', null);
            return;
        }
        this.seenT = now;
        const key = [m.type, m.angle, m.exit, m.road, m.next ? m.next.type + m.next.angle : ''].join('|');
        const was = this.m ? [this.m.type, this.m.angle, this.m.exit, this.m.road, this.m.next ? this.m.next.type + this.m.next.angle : ''].join('|') : null;
        if (key !== was) this.log.info('guidance: ' + m.type + ' ' + (m.angle || 0) + '° in ' + (m.distText || '?') + ' (' + src + ')');
        if (!this.anchor || this.anchor.key !== key || this.anchor.text !== m.distText) this.anchor = { d: m.dist, t: now, key, text: m.distText };
        this.m = Object.assign({ src }, m);
        if (key !== was) this.emit('change', this.m);
    }

    /** The manoeuvre now with its distance run down at speed (km/h); null when there is none. */
    now(speed) {
        if (!this.m) return null;
        const t = mono();
        if (t - this.seenT > 60000) { this.m = null; this.anchor = null; return null; }
        let d = this.m.dist;
        if (this.anchor && typeof this.anchor.d === 'number') d = Math.max(0, this.anchor.d - (speed > 0 ? speed / 3.6 : 0) * (t - this.anchor.t) / 1000);
        return Object.assign({}, this.m, { dist: d });
    }

    /** Writes the last raw value for a look at its layout (the page's button); returns the file or null. */
    saveSample() {
        if (!this.sample || !this.dataDir) return null;
        const f = path.join(this.dataDir, 'guidance_sample.json');
        try { fs.writeFileSync(f, JSON.stringify(this.sample, null, 1)); return f; } catch (e) { return null; }
    }

    status() {
        const t = mono();
        return this.cands.map((c) => ({
            name: c.iface.split('.').slice(-1)[0] + '.' + c.name, role: c.role, count: c.count, hits: c.hits, misses: c.misses,
            error: c.error, age: c.last ? Math.round((t - c.last) / 1000) : null, kind: c.kind, shape: c.shape || null,
        }));
    }
}

module.exports = { Guidance, shape, mono };
