'use strict';
/**
 * updater.js - the two-weekly update of the camera packs, from the repository on GitHub.
 *
 * The index comes from the latest release on GitHub (releases/latest/download/index.json): GitHub counts its
 * downloads, and that count is the only way the authors see roughly how many cars use the app. Nothing else is sent.
 *
 * Two weeks after the last check that got everything it needed (and when the owner asks, or chooses a pack that is not
 * here yet) it reads the index the GitHub workflow publishes and downloads only the packs in use whose cameras changed:
 * a few kilobytes to a few hundred. It starts once the car is online; one that failed is repeated 6 hours later or
 * after the next start, never in a loop. The packs come from the commit the index names, so the two always match; an index without one (the
 * copy on the main branch) goes with the packs on that branch. Each file is checked against its sha256
 * before it replaces the old one; anything that fails leaves the packs as they were. No internet, a private
 * repository (404) or GitHub down: the packs built into the app are used and the page says why.
 *
 *   const u = new Updater({ packs, base, dataDir, log, wanted: () => [codes] });
 *   u.start()                       from 2 minutes after start-up: checks when two weeks have passed and the car is
 *                                   online; after a check that failed, again in 6 hours
 *   u.check(true)                   now -> Promise of the state
 *   u.state                         { checking, last, ok, error, updated, next }
 * Plain Node 8: https and zlib only.
 */
const fs = require('fs');
const path = require('path');
const dns = require('dns');
const https = require('https');
const zlib = require('zlib');
const urlLib = require('url');

const PERIOD = 14 * 24 * 3600 * 1000;
const FIRST_MS = 2 * 60 * 1000;
const LOOK_MS = 60 * 1000;
const RETRY_MS = 6 * 3600 * 1000;
const MAX_BYTES = 8 * 1024 * 1024;
const IDLE_MS = 20 * 1000;
const INDEX_MS = 30 * 1000;
const PACK_MS = 3 * 60 * 1000;
const SCHEMA = 1;                  // the index format this version reads

/**
 * A lookup through the DNS servers of the Store's uplink: the head unit's own resolver does not reach the internet.
 * The uplink keeps uplink.json in the app's data folder only while it is online.
 */
function uplinkLookup(file) {
    return (host, options, cb) => {
        let servers = null;
        try { servers = JSON.parse(fs.readFileSync(file, 'utf8')).dns; } catch (e) { /* offline */ }
        if (!servers || !servers.length) { cb(new Error('no internet in the car')); return; }
        const resolver = new dns.Resolver();
        try { resolver.setServers(servers); } catch (e) { cb(e); return; }
        resolver.resolve4(host, (err, list) => {
            if (err) cb(err);
            else if (options.all) cb(null, list.map((address) => ({ address, family: 4 })));
            else cb(null, list[0], 4);
        });
    };
}

/**
 * GET url -> Promise of a Buffer; follows redirects, gunzips. Always settles within totalMs, whatever the connection
 * does: Node's own socket timeout starts only once connected, and data that trickles in keeps resetting it.
 */
function get(url, totalMs, lookup) {
    return new Promise((resolve, reject) => {
        let req = null, done = false;
        const finish = (err, buf) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            if (err) { req.abort(); reject(err); } else resolve(buf);
        };
        const timer = setTimeout(() => finish(new Error('timeout')), totalMs);
        const open = (from, hops) => {
            const u = urlLib.parse(from);
            const r = req = https.get({ hostname: u.hostname, path: u.path, port: u.port || 443, lookup,
                headers: { 'User-Agent': 'SpeedCam-MGU', 'Accept-Encoding': 'gzip' } }, (res) => {
                if (done) return;
                if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && hops < 4) {
                    res.resume();
                    open(urlLib.resolve(from, res.headers.location), hops + 1);
                    return;
                }
                if (res.statusCode !== 200) { finish(new Error('HTTP ' + res.statusCode)); return; }
                res.on('aborted', () => finish(new Error('connection lost')));
                res.on('error', finish);
                const body = /gzip/.test(res.headers['content-encoding'] || '') ? res.pipe(zlib.createGunzip()) : res;
                const parts = [];
                let n = 0;
                body.on('data', (c) => {
                    n += c.length;
                    if (n > MAX_BYTES) { body.pause(); finish(new Error('too big')); } else parts.push(c);
                });
                body.on('end', () => finish(null, Buffer.concat(parts)));
                if (body !== res) body.on('error', finish);
            });
            const failed = (e) => { if (r === req) finish(e); };        // not the request a redirect left behind
            r.on('error', failed);
            r.setTimeout(IDLE_MS, () => failed(new Error('timeout')));
        };
        open(url, 0);
    });
}

class Updater {
    constructor(o) {
        this.packs = o.packs;
        this.base = String(o.base || '').replace(/\/?$/, '/');
        this.indexUrl = o.indexUrl || '';
        this.log = o.log || { info: () => {}, warn: () => {} };
        this.wanted = o.wanted || (() => []);
        this.enabled = o.enabled || (() => true);
        this.onChange = o.onChange || (() => {});
        this.uplink = o.dataDir ? path.join(o.dataDir, 'uplink.json') : null;
        const lookup = this.uplink ? uplinkLookup(this.uplink) : undefined;
        this.get = o.get || ((url, ms) => get(url, ms, lookup));
        this.file = o.dataDir ? path.join(o.dataDir, 'update.json') : null;
        const saved = this._read();
        this.state = { checking: false, last: saved.last || 0, ok: saved.ok || 0, error: saved.error || null, updated: saved.updated || 0, checked: saved.checked || null };
        this.busy = null;
    }

    _read() { try { return JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (e) { return {}; } }

    _save() {
        if (!this.file) return;
        const s = this.state;
        try { fs.writeFileSync(this.file, JSON.stringify({ last: s.last, ok: s.ok, error: s.error, updated: s.updated, checked: s.checked })); } catch (e) { /* read-only */ }
    }

    next() { return (this.state.last || 0) + PERIOD; }

    /** A last check in the future was saved while the car's clock was wrong: due. */
    due(now) {
        const t = now || Date.now();
        return this.enabled() && (t >= this.next() || this.state.last > t);
    }

    start() {
        let retry = 0;                  // process.uptime(): the clock may be set meanwhile
        const tick = () => {
            if (process.uptime() * 1000 < retry || !this.due() || (this.uplink && !fs.existsSync(this.uplink))) return;
            retry = process.uptime() * 1000 + RETRY_MS;
            this.check(false).catch(() => {});
        };
        setTimeout(() => { tick(); setInterval(tick, LOOK_MS); }, FIRST_MS);
        return this;
    }

    /** Checks now (force) or when two weeks have passed; `codes`: packs to get as well (just chosen). */
    check(force, codes) {
        // a pack chosen while a check runs: that check does not know it, another one follows
        if (this.busy) return codes && codes.length ? this.busy.then(() => this.check(true, codes)) : this.busy;
        if (!force && !this.due()) return Promise.resolve(this.state);
        if (!this.base || this.base === '/') return Promise.resolve(this.state);
        const st = this.state;
        let complete = false;
        st.checking = true;
        // the index: the latest release first (its downloads are counted: roughly how many cars use the
        // app, docs/speedcam_ua/STATS.md), the copy on the main branch when that fails
        const urls = (this.indexUrl ? [this.indexUrl] : []).concat([this.base + 'index.json']);
        const getIndex = (i) => this.get(urls[i], INDEX_MS).catch((e) => {
            if (i + 1 >= urls.length) throw e;
            this.log.warn('update: ' + urls[i] + ': ' + e.message + ', trying the branch');
            return getIndex(i + 1);
        });
        this.busy = getIndex(0)
            .then((buf) => {
                const remote = JSON.parse(buf.toString('utf8'));
                if (!remote || !remote.packs) throw new Error('no index');
                if (remote.schema > SCHEMA) throw new Error('a newer app version is needed');
                const base = /^[0-9a-f]{40}$/.test(remote.commit || '') ? this.base.replace('/main/', '/' + remote.commit + '/') : this.base;
                this.packs.keepRemote(remote);
                const want = this.wanted().concat(codes || []).filter((k, i, a) => a.indexOf(k) === i && remote.packs[k]);
                const todo = want.filter((k) => remote.packs[k].sha256 && this.packs.outdated(k, remote.packs[k]));
                let n = 0;
                // one after another: a car's connection is slow, and a failure leaves the rest
                return todo.reduce((p, k) => p.then(() => this.get(base + k + '.json', PACK_MS)
                    .then((raw) => { if (this.packs.store(k, raw, remote.packs[k])) n++; this.log.info('update: ' + k + ' ' + remote.packs[k].updated); })
                    .catch((e) => { this.log.warn('update ' + k + ': ' + e.message); st.error = k + ': ' + e.message; })), Promise.resolve())
                    .then(() => {
                        st.updated = n;
                        st.ok = Date.now();
                        st.checked = remote.checked || null;
                        complete = n === todo.length;
                        if (complete) st.error = null;
                        this.log.info('update: checked, ' + n + ' of ' + todo.length + ' changed packs downloaded');
                    });
            })
            .catch((e) => { st.error = e.message; this.log.warn('update: ' + e.message); })
            .then(() => {
                st.checking = false;
                if (complete) st.last = Date.now();
                st.tried = Date.now();
                this._save();
                this.packs.reload();
                this.busy = null;
                this.onChange(st);
                return st;
            });
        return this.busy;
    }
}

module.exports = { Updater, get, PERIOD };
