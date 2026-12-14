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
    // a name like a view's ("IC.RB.Main") shown; anything else (a road name) only by its length
    if (typeof v === 'string') return /^[\x21-\x7e]{1,40}$/.test(v) ? JSON.stringify(v) : 's' + v.length;
    return typeof v;
}

/** Every string inside a value (the registered views' names). */
function strings(v, out, depth) {
    out = out || [];
    depth = depth || 0;
    if (depth > 6 || out.length > 20) return out;
    if (typeof v === 'string') { if (v.length && v.length < 80) out.push(v); } else if (Array.isArray(v)) v.forEach((x) => strings(x, out, depth + 1));
    else if (v && typeof v === 'object' && !Buffer.isBuffer(v)) Object.keys(v).forEach((k) => strings(v[k], out, depth + 1));
    return out;
}

/** A view's name to ask the box for: the route box on the instrument cluster first. */
function rankViews(names) {
    const score = (n) => (/RB/.test(n) ? 4 : 0) + (/Main/i.test(n) ? 2 : 0) + (/^IC/i.test(n) ? 1 : 0) - (/HUD/i.test(n) ? 0 : 0);
    return names.slice().sort((a, b) => score(b) - score(a));
}

/** Every "$VIEW" in a skeleton replaced with the view's name. */
function fill(v, view) {
    if (v === '$VIEW') return view;
    if (Array.isArray(v)) return v.map((x) => fill(x, view));
    if (v && typeof v === 'object') { const o = {}; Object.keys(v).forEach((k) => { o[k] = fill(v[k], view); }); return o; }
    return v;
}

/** What the unit's error asks for ("viewId: Not an array"): { path, want } or null. */
function wantOf(msg) {
    const m = /([\w.[\]]+):\s*Not an? (\w+)/i.exec(String(msg || ''));
    return m ? { path: m[1], want: m[2].toLowerCase() } : null;
}

/** v as the kind the unit wants: an array of it, the string inside it, a struct, a number. */
function as(v, want, view) {
    if (want === 'array') return Array.isArray(v) ? v : [v === undefined || (v && typeof v === 'object' && !Object.keys(v).length) ? view : v];
    if (want === 'string') return Array.isArray(v) && typeof v[0] === 'string' ? v[0] : typeof v === 'string' ? v : view;
    if (want === 'struct' || want === 'object') return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    if (/int|number|float|double/.test(want)) return 0;
    if (/bool/.test(want)) return true;
    return v;
}

/** Sets the value at "a[0].b" (or "a.b") inside args to as(value there, want). */
function fixAt(args, path, want, view) {
    const keys = path.replace(/\[(\d+)\]/g, '.$1').split('.').filter((k) => k !== '');
    let o = args;
    for (let i = 0; i < keys.length - 1; i++) {
        let k = keys[i];
        if (Array.isArray(o) && !/^\d+$/.test(k)) o = o[0];
        if (!o || typeof o !== 'object') return;
        if (o[k] === undefined || o[k] === null || typeof o[k] !== 'object') o[k] = /^\d+$/.test(keys[i + 1]) ? [] : {};
        o = o[k];
    }
    let k = keys[keys.length - 1];
    if (Array.isArray(o) && !/^\d+$/.test(k)) { if (!o.length) o.push({}); o = o[0]; }
    if (o && typeof o === 'object') o[k] = as(o[k], want, view);
}

/**
 * A call's arguments: the skeleton the build made from the catalog's datatypes ("$VIEW" = the view's name), else from
 * the argument types, then what the unit's errors asked for so far (fixes: [{ path, want }]).
 */
function callArgs(sig, view, fixes) {
    let a = {};
    (sig && sig.in || []).forEach((x) => {
        if (x.value !== undefined) a[x.name] = fill(x.value, view);
        else a[x.name] = x.type === 'string' ? view : x.type === 'bool' ? true : x.type === 'int' || x.type === 'float' || x.type === 'enum' ? 0 : x.type === 'array' ? [] : {};
    });
    (fixes || []).forEach((f) => fixAt(a, f.path, f.want, view));
    return a;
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

    /**
     * On firmware where the route box's events are read by a call (GuidanceEventList.getViewContent and the like,
     * seen in the car 2026-12-14: the service only sends registeredViews / viewsChanged), ask every second, for each
     * registered view in turn until one reads as a route box. calls: guidance_candidates.js "calls".
     */
    startCalls(calls) {
        if (!calls || !calls.methods || !Object.keys(calls.methods).length || !this.signals || !this.signals.proxy || !this.signals.call) return this;
        const names = Object.keys(calls.methods).sort((a, b) => (/content/i.test(b) ? 1 : 0) - (/content/i.test(a) ? 1 : 0));
        this.callCands = names.map((n) => Object.assign({ count: 0, hits: 0, misses: 0, error: null, logged: false, last: null, viewIx: 0 },
            { iface: calls.iface, inst: calls.inst, name: n, kind: 'method', role: 'list', sig: calls.methods[n] }));
        this.cands = this.cands.concat(this.callCands);
        Promise.resolve(this.signals.proxy(calls.iface, calls.inst || '1')).then((p) => {
            this.callProxy = p;
            this.log.info('guidance: calls on ' + calls.iface + ': ' + names.join(', '));
            const tick = () => this._ask().catch(() => {}).then(() => { this.callTimer = setTimeout(tick, 1000); });
            tick();
        }).catch((e) => this.callCands.forEach((c) => { c.error = 'proxy: ' + String(e && e.message || e).slice(0, 80); }));
        return this;
    }

    async _ask() {
        const views = rankViews(this.views && this.views.length ? this.views : ['IC.RB.Main']);
        for (const c of this.callCands) {
            const ok = c.hits > 0 && c.missRun < 5;
            const view = views[(ok ? c.goodIx : c.viewIx) % views.length];
            const args = callArgs(c.sig, view, c.fixes);
            c.args = args;
            try {
                const r = await Promise.race([this.signals.call(this.callProxy, c.name, args, 3000),
                    new Promise((res, rej) => setTimeout(() => rej(new Error('no answer in 4 s')), 4000))]);
                const before = c.hits;
                c.error = null;
                c.view = view;
                this._value(c, r);
                if (c.hits > before) { c.goodIx = views.indexOf(view); c.missRun = 0; return; }
                c.missRun = (c.missRun || 0) + 1;
            } catch (e) {
                c.count++;
                const msg = String(e && e.message || e);
                c.error = view + ': ' + msg.slice(0, 90);
                // the unit names the argument it wants otherwise ("viewId: Not an array"): try that next time
                const w = wantOf(msg);
                c.fixes = c.fixes || [];
                if (w && c.fixes.length < 12 && !c.fixes.some((f) => f.path === w.path && f.want === w.want)) {
                    c.fixes = c.fixes.filter((f) => f.path !== w.path).concat([w]);
                    this.log.info('guidance: ' + c.name + ' wants ' + w.path + ' as ' + w.want);
                    continue;      // same view again with the fix
                }
            }
            if (!ok) c.viewIx++;
        }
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
        if (c.kind !== 'method' && /view/i.test(c.name)) { const names = strings(v); if (names.length) this.views = names; }
        try {
            if (c.role === 'state') {
                const n = typeof v === 'number' || typeof v === 'string' ? v
                    : v && typeof v === 'object' ? Object.keys(v).map((k) => v[k]).find((x) => typeof x === 'number' || typeof x === 'string') : null;
                if (typeof n === 'number' || typeof n === 'string') { this.state[c.name] = n; c.hits++; }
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
            view: c.view || null, sig: c.sig ? c.sig.in.map((a) => a.name + ':' + a.type).join(',') + (c.sig.in.length ? '' : ' ' + (c.sig.raw || '').slice(0, 120)) : null,
            args: c.args ? JSON.stringify(c.args).slice(0, 200) : null,
        }));
    }
}

module.exports = { Guidance, shape, mono, strings, rankViews, callArgs, wantOf, fixAt };
