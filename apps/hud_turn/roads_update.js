'use strict';
/**
 * roads_update.js - fetches the road tiles around the car from the repository's GitHub release "roads"
 * (the workflow .github/workflows/roads.yml builds them from OpenStreetMap once a month).
 *
 * The index (index.json: each 1 x 1 degree cell's file, size, sha256) is read at most once a day while it works,
 * every 30 minutes while it does not (no internet in the car yet). The cell the car is in and the ones within 25 km
 * of it are downloaded when missing or changed, one at a time, checked against their sha256 and only then put in
 * place. Nothing is sent but the requests. Without internet the tiles already here are used; without any, HUD Turn
 * draws as before (no exact angles, no real streets).
 *
 *   const u = new RoadsUpdater({ dir, url, log, fix: () => st.fix, onCell: (key) => map.reload(key) }).start();
 *   u.state -> { index, have, getting, error, last }
 * Plain Node 8.
 */
const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const urlLib = require('url');

const DAY = 24 * 3600 * 1000, RETRY = 30 * 60 * 1000, MAX_BYTES = 64 * 1024 * 1024, NEAR_KM = 25;

function get(url, timeoutMs, hops) {
    return new Promise((resolve, reject) => {
        const u = urlLib.parse(url);
        const req = https.get({ hostname: u.hostname, path: u.path, port: u.port || 443, headers: { 'User-Agent': 'HUD-Turn-MGU' } }, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && (hops || 0) < 5) {
                res.resume();
                return resolve(get(urlLib.resolve(url, res.headers.location), timeoutMs, (hops || 0) + 1));
            }
            if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
            const parts = [];
            let n = 0;
            res.on('data', (c) => { n += c.length; if (n > MAX_BYTES) { req.abort(); reject(new Error('too big')); } else parts.push(c); });
            res.on('end', () => resolve(Buffer.concat(parts)));
            res.on('error', reject);
            return null;
        });
        req.on('error', reject);
        req.setTimeout(timeoutMs || 60000, () => { req.abort(); reject(new Error('timeout')); });
    });
}

/** The cells within km of (lat, lon): the one it is in first. */
function cellsAround(lat, lon, km) {
    const dLat = km / 111.2, dLon = km / (111.2 * Math.cos(lat * Math.PI / 180)), out = [Math.floor(lat) + '_' + Math.floor(lon)];
    [[-dLat, -dLon], [-dLat, 0], [-dLat, dLon], [0, -dLon], [0, dLon], [dLat, -dLon], [dLat, 0], [dLat, dLon]].forEach((d) => {
        const k = Math.floor(lat + d[0]) + '_' + Math.floor(lon + d[1]);
        if (out.indexOf(k) < 0) out.push(k);
    });
    return out;
}

class RoadsUpdater {
    constructor(o) {
        this.o = o;
        this.dir = o.dir;
        this.state = { index: null, have: [], getting: null, error: null, last: 0, tried: 0 };
        this.get = o.get || get;
        try { fs.mkdirSync(this.dir); } catch (e) { /* there */ }
        this._scan();
    }

    _scan() {
        try { this.state.have = fs.readdirSync(this.dir).filter((f) => /^r-?\d+_-?\d+\.bin$/.test(f)).map((f) => f.slice(1, -4)); } catch (e) { this.state.have = []; }
    }

    start() {
        this.timer = setInterval(() => { this.tick().catch(() => {}); }, 60000);
        setTimeout(() => { this.tick().catch(() => {}); }, this.o.firstMs === undefined ? 30000 : this.o.firstMs);
        return this;
    }
    stop() { clearInterval(this.timer); }

    _sha(file) {
        try { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); } catch (e) { return null; }
    }

    /** Reads the index when it is due, then gets the cells around the car that are missing or changed. */
    async tick() {
        if (this.busy || !this.o.url) return this.state;
        const fix = this.o.fix && this.o.fix();
        this.busy = true;
        try {
            const now = Date.now();
            const due = !this.state.index ? now - this.state.tried > RETRY : now - this.state.last > DAY;
            if (due) {
                this.state.tried = now;
                const buf = await this.get(this.o.url.replace(/\/?$/, '/') + 'index.json', 30000);
                this.state.index = JSON.parse(buf.toString('utf8'));
                this.state.last = now;
                this.state.error = null;
                this.shas = {};
            }
            const idx = this.state.index;
            if (!idx || !fix) return this.state;
            for (const key of cellsAround(fix.lat, fix.lon, NEAR_KM)) {
                const c = idx.cells && idx.cells[key];
                if (!c) continue;
                const file = path.join(this.dir, 'r' + key + '.bin');
                this.shas = this.shas || {};
                if (this.shas[key] === undefined) this.shas[key] = this._sha(file);
                if (this.shas[key] === c.sha256) continue;
                this.state.getting = key;
                const data = await this.get(this.o.url.replace(/\/?$/, '/') + c.file, 300000);
                const sha = crypto.createHash('sha256').update(data).digest('hex');
                if (sha !== c.sha256) throw new Error('checksum of ' + c.file);
                fs.writeFileSync(file + '.part', data);
                fs.renameSync(file + '.part', file);
                this.shas[key] = sha;
                this._scan();
                if (this.o.log) this.o.log.info('roads: ' + c.file + ' (' + Math.round(data.length / 1024) + ' KB)');
                if (this.o.onCell) this.o.onCell(key);
                break;          // one a minute at most
            }
        } catch (e) {
            this.state.error = String(e && e.message || e);
            if (this.o.log) this.o.log.warn('roads update: ' + this.state.error);
        } finally {
            this.state.getting = null;
            this.busy = false;
        }
        return this.state;
    }
}

module.exports = { RoadsUpdater, cellsAround, get };
