'use strict';
/**
 * roads.js - the road tiles from OpenStreetMap (tools/hud_turn/build_roads.py writes them, GitHub publishes them in
 * the release "roads"), read in the car: the ways around a point, and the junction ahead on the road the car is on.
 *
 *   const map = new RoadMap(dir, log, pack);   dir: where the downloaded cells r<lat>_<lon>.bin are kept; pack: the
 *                                              map built into the app (roads_builtin.pack, Western Ukraine), read
 *                                              for a cell not downloaded (the car's apps often have no internet)
 *   map.near(lat, lon, radius)                 -> [{ id, cls, flags, name, pts: [[lat, lon], ...] }]
 *   map.match(fix, heading)                    -> { way, i, t, d, lat, lon, bearing } | null   (the road the car is on)
 *   map.junctionAhead(match, dist, heading)    -> { lat, lon, inBearing, branches: [...], ring, walk } | null
 *   map.roadAhead(match, look)                 -> the road ahead as the car goes on it (walk), look metres
 *   carPath(walk, bearing, end)                -> that road from the car: x right, y ahead, metres (roadpath.make)
 *   branchLocal(junction, branch, len)         -> a way out of a junction in its frame, metres
 *   pickBranch(junction, m)                    -> the branch the manoeuvre m takes, with its exact angle
 *   localGeometry(junction, radius)            -> streets and the ring in the junction's frame (metres)
 *
 * Distances in metres on a local flat projection; bearings in degrees clockwise from north; angles of a branch
 * relative to the way in, right +. (c) OpenStreetMap contributors, ODbL. Plain Node 8.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const RP = require('./roadpath');

const R = 6371008.8, RAD = Math.PI / 180;
const ONEWAY = 1, ONEWAY_REV = 2, ROUND = 4, LINK = 8;

function cellKey(lat, lon) { return Math.floor(lat) + '_' + Math.floor(lon); }
function wrap(a) { a = ((a + 180) % 360 + 360) % 360 - 180; return a === -180 ? 180 : a; }

/** A flat frame around (lat0, lon0): metres east (x) and north (y). */
function frame(lat0, lon0) {
    const kx = R * RAD * Math.cos(lat0 * RAD), ky = R * RAD;
    return { xy: (lat, lon) => [(lon - lon0) * kx, (lat - lat0) * ky], ll: (x, y) => [lat0 + y / ky, lon0 + x / kx] };
}
function bearingXY(a, b) { return (Math.atan2(b[0] - a[0], b[1] - a[1]) / RAD + 360) % 360; }

class Cell {
    constructor(buf) {
        if (buf.slice(0, 4).toString('latin1') !== 'HTR1') throw new Error('not a road tile');
        this.buf = buf;
        this.lat0 = buf.readInt16LE(6);
        this.lon0 = buf.readInt16LE(8);
        this.grid = buf.readUInt16LE(10);
        const no = buf.readUInt32LE(12), nl = buf.readUInt32LE(16);
        this.names = zlib.inflateSync(buf.slice(no, no + nl)).toString('utf8').split('\n');
        this.tiles = {};
    }
    tile(r, c) {
        const k = r * this.grid + c;
        if (this.tiles[k]) return this.tiles[k];
        const at = 20 + k * 8, off = this.buf.readUInt32LE(at), len = this.buf.readUInt32LE(at + 4), ways = [];
        if (len) {
            const b = zlib.inflateSync(this.buf.slice(off, off + len));
            const n = b.readUInt32LE(0);
            let p = 4;
            for (let i = 0; i < n; i++) {
                const id = b.readUInt32LE(p), cls = b[p + 4], flags = b[p + 5], ni = b.readUInt32LE(p + 6), np = b.readUInt16LE(p + 10);
                p += 12;
                const pts = new Array(np);
                for (let j = 0; j < np; j++, p += 8) pts[j] = [this.lat0 - 1 + b.readUInt32LE(p + 4) / 1e6, this.lon0 - 1 + b.readUInt32LE(p) / 1e6];
                ways.push({ id, cls, flags, name: ni === 0xffffffff ? '' : this.names[ni] || '', pts });
            }
        }
        // keep a few hundred tiles at most
        const keys = Object.keys(this.tiles);
        if (keys.length > 300) delete this.tiles[keys[0]];
        this.tiles[k] = ways;
        return ways;
    }
}

/**
 * The map built into the app: the kit's data pack (kit/tools/pack_data.py, written by tools/hud_turn/build_roads_pack.py)
 * of the cells and their index.json: 'MGUPACK1' | u32 index length | index (raw deflate of JSON {files: {name: [offset,
 * length]}}) | each file raw-deflated, offsets from the end of the index. Read here because kit/runtime/pack.js gives
 * only JSON. -> { info: {region, built, cells}, has(key), cell(key) -> Buffer | null }, or null without a pack.
 */
function openBuiltin(file) {
    let fd;
    try { fd = fs.openSync(file, 'r'); } catch (e) { return null; }
    try {
        const head = Buffer.alloc(12);
        fs.readSync(fd, head, 0, 12, 0);
        if (head.toString('latin1', 0, 8) !== 'MGUPACK1') throw new Error('not a data pack');
        const ilen = head.readUInt32LE(8), ibuf = Buffer.alloc(ilen);
        fs.readSync(fd, ibuf, 0, ilen, 12);
        const files = JSON.parse(zlib.inflateRawSync(ibuf).toString('utf8')).files || {};
        const base = 12 + ilen;
        const read = (name) => {
            const e = files[name];
            if (!e) return null;
            const b = Buffer.alloc(e[1]);
            fs.readSync(fd, b, 0, e[1], base + e[0]);
            return zlib.inflateRawSync(b);
        };
        let info = {};
        try { info = JSON.parse(read('index.json').toString('utf8')); } catch (e) { info = {}; }
        return { info, has: (key) => !!files['r' + key + '.bin'], cell: (key) => read('r' + key + '.bin'), count: Object.keys(files).filter((n) => /^r.*\.bin$/.test(n)).length };
    } catch (e) {
        try { fs.closeSync(fd); } catch (e2) { /* closed */ }
        return null;
    }
}

class RoadMap {
    constructor(dir, log, pack) {
        this.dir = dir;
        this.log = log || { info() {}, warn() {} };
        this.cells = {};
        this.missing = {};
        this.from = {};        // cell -> 'downloaded' / 'built-in'
        this.builtin = pack ? openBuiltin(pack) : null;
        if (this.builtin) this.log.info('roads: built-in map ' + (this.builtin.info.region || '') + ', ' + this.builtin.count + ' cells, built ' + (this.builtin.info.built || '?'));
    }

    /** A cell's bytes: the downloaded file (newer, monthly) first, else the built-in map's. */
    _bytes(key) {
        try {
            const b = fs.readFileSync(path.join(this.dir, 'r' + key + '.bin'));
            this.from[key] = 'downloaded';
            return b;
        } catch (e) { /* not downloaded */ }
        const b = this.builtin && this.builtin.has(key) ? this.builtin.cell(key) : null;
        if (!b) throw new Error('no cell ' + key);
        this.from[key] = 'built-in';
        return b;
    }

    cell(key) {
        if (this.cells[key]) return this.cells[key];
        if (this.missing[key] && Date.now() - this.missing[key] < 60000) return null;
        try {
            const c = new Cell(this._bytes(key));
            this.cells[key] = c;
            const keys = Object.keys(this.cells);
            if (keys.length > 4) delete this.cells[keys[0]];
            return c;
        } catch (e) {
            this.missing[key] = Date.now();
            return null;
        }
    }
    /** Forget a cell (a new file came). */
    reload(key) { delete this.cells[key]; delete this.missing[key]; }
    has(lat, lon) { return !!this.cell(cellKey(lat, lon)); }

    /** The ways that come within radius metres of (lat, lon), each once. */
    near(lat, lon, radius) {
        const dLat = radius / (R * RAD), dLon = radius / (R * RAD * Math.cos(lat * RAD)), seen = {}, out = [];
        for (let la = Math.floor(lat - dLat); la <= Math.floor(lat + dLat); la++) {
            for (let lo = Math.floor(lon - dLon); lo <= Math.floor(lon + dLon); lo++) {
                const c = this.cell(la + '_' + lo);
                if (!c) continue;
                const g = c.grid;
                const r0 = Math.max(0, Math.floor((lat - dLat - la) * g)), r1 = Math.min(g - 1, Math.floor((lat + dLat - la) * g));
                const c0 = Math.max(0, Math.floor((lon - dLon - lo) * g)), c1 = Math.min(g - 1, Math.floor((lon + dLon - lo) * g));
                for (let r = r0; r <= r1; r++) {
                    for (let cc = c0; cc <= c1; cc++) {
                        c.tile(r, cc).forEach((w) => { if (!seen[w.id]) { seen[w.id] = true; out.push(w); } });
                    }
                }
            }
        }
        return out;
    }

    /**
     * The road the car is on: the nearest segment within 30 m whose direction fits the heading (either way unless
     * it is one-way). heading null: the nearest. { way, i (segment from point i to i + 1), t, d, dir (+1 along the
     * drawing, -1 against), bearing }.
     */
    match(fix, heading) {
        if (!fix) return null;
        const F = frame(fix.lat, fix.lon), ways = this.near(fix.lat, fix.lon, 40);
        let best = null;
        ways.forEach((w) => {
            const xy = w.pts.map((p) => F.xy(p[0], p[1]));
            for (let i = 0; i + 1 < xy.length; i++) {
                const a = xy[i], b = xy[i + 1], vx = b[0] - a[0], vy = b[1] - a[1], l2 = vx * vx + vy * vy;
                if (!l2) continue;
                const t = Math.max(0, Math.min(1, -(a[0] * vx + a[1] * vy) / l2));
                const px = a[0] + vx * t, py = a[1] + vy * t, d = Math.sqrt(px * px + py * py);
                if (d > 30) continue;
                const segB = bearingXY(a, b);
                let dir = 1, diff = 0;
                if (heading !== null && heading !== undefined) {
                    const fw = Math.abs(wrap(heading - segB)), bw = Math.abs(wrap(heading - segB - 180));
                    const okF = !(w.flags & ONEWAY_REV), okB = !(w.flags & ONEWAY);
                    if (okF && (fw <= bw || !okB)) { dir = 1; diff = fw; } else if (okB) { dir = -1; diff = bw; } else continue;
                    if (diff > 60) continue;
                }
                const score = d + diff * 0.4 + (w.cls >= 9 ? 5 : 0);
                if (!best || score < best.score) best = { way: w, i, t, d, dir, score, bearing: dir > 0 ? segB : (segB + 180) % 360 };
            }
        });
        return best;
    }

    /** The ways at a point, keyed by its exact coordinates (where OSM ways share a node). */
    _at(lat, lon, ways) { return (nodeIndex(ways)[lat + ',' + lon] || []).slice(); }

    /** Ways out of a node: each way's direction(s) away from it that traffic may take. */
    _branches(lat, lon, ways, F) {
        const out = [];
        this._at(lat, lon, ways).forEach((h) => {
            const w = h.way;
            [1, -1].forEach((dir) => {
                if (dir === 1 && (w.flags & ONEWAY_REV)) return;
                if (dir === -1 && (w.flags & ONEWAY)) return;
                const pts = [];
                for (let j = h.i; j >= 0 && j < w.pts.length; j += dir) pts.push(w.pts[j]);
                if (pts.length < 2) return;
                out.push({ way: w, dir, from: h.i, pts, xy: pts.map((p) => F.xy(p[0], p[1])) });
            });
        });
        return out;
    }

    /**
     * The junction about dist metres ahead along the road from the match: the path follows the road (_walk: at a
     * way's end the way of the same name, else the one that goes on most straight), and the junction is the node
     * with three or more ways out nearest to dist (within 30 % or 60 m). Its branches: { angle (right +, at 20 m
     * out), bearing, way, xy, roundabout }; walk: the road there (carPath draws it).
     */
    junctionAhead(match, dist, heading) {
        if (!match || !(dist >= 0)) return null;
        const start = match.way.pts[match.i];
        const ways = this.near(start[0], start[1], dist + 300);
        const walk = this._walk(match, dist + Math.max(60, dist * 0.3), ways, 180);
        const nodes = walk.nodes;
        const tol = Math.max(60, dist * 0.3);
        // a junction: two ways out or more, or the way onto a roundabout (one way out: round it)
        const isJ = (n) => n.outs.length >= 2 || (!n.inRound && n.outs.some((b) => b.way.flags & ROUND));
        const junctions = nodes.filter((n) => isJ(n) && Math.abs(n.along - dist) <= tol);
        if (!junctions.length) return null;
        // the nearest to the distance; a roundabout's entry before its exits
        junctions.sort((a, b) => (a.inRound - b.inRound) || Math.abs(a.along - dist) - Math.abs(b.along - dist));
        const j = junctions[0], JF = frame(j.lat, j.lon);
        const branches = this._branches(j.lat, j.lon, ways, JF).map((b) => {
            const p = pointAt(b.xy, 20);
            const bearing = bearingXY([0, 0], p);
            return { angle: wrap(bearing - j.inBearing), bearing, way: b.way, name: b.way.name, roundabout: !!(b.way.flags & ROUND), xy: b.xy, dir: b.dir, from: b.from };
        }).filter((b) => Math.abs(b.angle) < 170);
        const out = { lat: j.lat, lon: j.lon, along: j.along, inBearing: j.inBearing, branches, ways, frame: JF, walk };
        if (branches.some((b) => b.roundabout)) out.ring = this._ring(j, branches.filter((b) => b.roundabout)[0], ways, JF);
        return out;
    }

    /**
     * The road ahead from the match as the car would drive it: along its way, and at the way's end on the way that
     * keeps the road's name (turning less than 100°), else on the one that goes most straight on. sharp: the most
     * it turns onto a way of another name (the road ahead: 60, it stops there at a T; the junction search: 180).
     * -> { nodes: [{ lat, lon, along, inBearing, outs, inRound }], pts: [[x, y] metres east / north in F, from the
     *    car's place on the road], F, end (why it stopped: 'far', 'junction' or 'end') }
     */
    _walk(match, limit, ways, sharp) {
        const w0 = match.way, start = w0.pts[match.i];
        const F = frame(start[0], start[1]);
        let cur = { way: w0, idx: match.dir > 0 ? match.i + 1 : match.i, dir: match.dir };
        const car = F.xy(w0.pts[match.i][0], w0.pts[match.i][1]), nx = F.xy(w0.pts[match.i + 1][0], w0.pts[match.i + 1][1]);
        let pos = [car[0] + (nx[0] - car[0]) * match.t, car[1] + (nx[1] - car[1]) * match.t];
        let along = 0, inB = match.bearing, guard = 0, end = 'far';
        const nodes = [], pts = [pos];
        while (along < limit && guard++ < 2000) {
            const p = cur.way.pts[cur.idx];
            if (!p) { end = 'end'; break; }
            const q = F.xy(p[0], p[1]), step = Math.hypot(q[0] - pos[0], q[1] - pos[1]);
            along += step;
            if (step > 0.5) inB = bearingXY(pos, q);
            if (step > 0.01) pts.push(q);
            pos = q;
            const br = this._branches(p[0], p[1], ways, F);
            const outs = br.filter((b) => b.xy.length > 1 && Math.abs(wrap(bearingXY(b.xy[0], b.xy[1]) - inB - 180)) > 20);
            nodes.push({ lat: p[0], lon: p[1], along, inBearing: inB, outs, inRound: !!(cur.way.flags & ROUND) });
            // on: the next point of this way, or at its end the way that carries the road on
            const nextIdx = cur.idx + cur.dir;
            if (nextIdx >= 0 && nextIdx < cur.way.pts.length) { cur = { way: cur.way, idx: nextIdx, dir: cur.dir }; continue; }
            const turn = (b) => Math.abs(wrap(bearingXY(b.xy[0], b.xy[1]) - inB));
            const others = outs.filter((b) => b.way !== cur.way).sort((a, b) => turn(a) - turn(b));
            const same = cur.way.name ? others.filter((b) => b.way.name === cur.way.name && turn(b) < 100)[0] : null;
            const ahead = same || others[0];
            if (!ahead) { end = 'end'; break; }
            if (!same && turn(ahead) > sharp) { end = 'junction'; break; }
            cur = { way: ahead.way, idx: ahead.from + ahead.dir, dir: ahead.dir };
        }
        return { nodes, pts, F, end, bearing: match.bearing };
    }

    /** The road ahead of the match for look metres (less where it ends or meets a T): a walk, or null. */
    roadAhead(match, look) {
        if (!match) return null;
        const start = match.way.pts[match.i];
        return this._walk(match, look, this.near(start[0], start[1], look + 100), 60);
    }

    /** A roundabout from its entry node: round it in its direction, the exits on the way. */
    _ring(j, entryBranch, ways, F) {
        const pts = [], exits = [];
        let cur = { way: entryBranch.way, idx: entryBranch.from, dir: entryBranch.dir }, guard = 0;
        const startKey = j.lat + ',' + j.lon;
        while (guard++ < 400) {
            const p = cur.way.pts[cur.idx];
            if (!p) break;
            const key = p[0] + ',' + p[1];
            if (guard > 1 && key === startKey) break;
            pts.push(F.xy(p[0], p[1]));
            if (guard > 1) {
                this._branches(p[0], p[1], ways, F).filter((b) => !(b.way.flags & ROUND)).forEach((b) => {
                    // an exit leaves the ring: its way goes out from here (not a way that only comes in)
                    exits.push({ xy: pointAt(b.xy, 20), at: pts.length - 1, name: b.way.name });
                });
            }
            const nextIdx = cur.idx + cur.dir;
            if (nextIdx >= 0 && nextIdx < cur.way.pts.length) { cur = { way: cur.way, idx: nextIdx, dir: cur.dir }; continue; }
            const on = this._branches(p[0], p[1], ways, F).filter((b) => (b.way.flags & ROUND) && b.way !== cur.way)[0];
            if (!on) break;
            cur = { way: on.way, idx: on.from + on.dir, dir: on.dir };
        }
        if (pts.length < 3) return null;
        const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length, cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
        const radius = pts.reduce((s, p) => s + Math.hypot(p[0] - cx, p[1] - cy), 0) / pts.length;
        // how far round each exit is from the entry (anticlockwise seen from above where traffic keeps right)
        const a0 = Math.atan2(pts[0][1] - cy, pts[0][0] - cx) / RAD;
        const travelOf = (p) => { let t = Math.atan2(p[1] - cy, p[0] - cx) / RAD - a0; t = ((t % 360) + 360) % 360; return t; };
        const list = exits.map((e) => ({ travel: travelOf(pts[e.at]), out: e.xy, name: e.name }));
        list.sort((a, b) => a.travel - b.travel);
        return { center: [cx, cy], radius, exits: list, pts };
    }
}

/** The point dist metres along a polyline (or its end). */
function pointAt(xy, dist) {
    let acc = 0;
    for (let i = 1; i < xy.length; i++) {
        const l = Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]);
        if (acc + l >= dist) { const t = (dist - acc) / (l || 1); return [xy[i - 1][0] + (xy[i][0] - xy[i - 1][0]) * t, xy[i - 1][1] + (xy[i][1] - xy[i - 1][1]) * t]; }
        acc += l;
    }
    return xy[xy.length - 1];
}

/** The ways' points by their exact coordinates (where ways share a node), made once for a list of ways. */
function nodeIndex(ways) {
    if (ways._idx) return ways._idx;
    const idx = {};
    ways.forEach((w) => w.pts.forEach((p, i) => { const k = p[0] + ',' + p[1]; (idx[k] || (idx[k] = [])).push({ way: w, i }); }));
    Object.defineProperty(ways, '_idx', { value: idx, enumerable: false });
    return idx;
}

/**
 * A walk (roadAhead, junctionAhead's .walk) as the car sees it: from its place, x to the right and y ahead of the
 * bearing, metres; a point every 2 m, smoothed over 8 m each side (a road's corner at a node rounded as a car takes
 * it), up to end metres along. -> roadpath.make: { pts, s, len }
 */
function carPath(walk, bearing, end) {
    const th = (bearing === undefined ? walk.bearing : bearing) * RAD, c = Math.cos(th), s = Math.sin(th), o = walk.pts[0];
    const pts = walk.pts.map((p) => { const x = p[0] - o[0], y = p[1] - o[1]; return [x * c - y * s, x * s + y * c]; });
    return RP.make(RP.smooth(RP.resample(pts, 2, end), 4));
}

/** A way out of the junction (a branch) in the junction's frame: x right, y ahead along the way in; a point a metre. */
function branchLocal(j, b, len) {
    if (!j || !b || !b.xy) return null;
    const th = j.inBearing * RAD, c = Math.cos(th), s = Math.sin(th);
    return RP.resample(b.xy.map((p) => [p[0] * c - p[1] * s, p[0] * s + p[1] * c]), 1, len);
}

/**
 * The branch the manoeuvre takes, with its exact angle: the branch on the manoeuvre's side nearest to its usual
 * angle (a turn 90, slight 40, sharp 135; a fork the one more to its side). null: none fits.
 */
function pickBranch(j, m) {
    if (!j || !m || !j.branches.length) return null;
    const bs = j.branches.filter((b) => !b.roundabout);
    if (m.type === 'fork') {
        const side = m.angle < 0 ? -1 : 1, near = bs.filter((b) => Math.abs(b.angle) < 60).sort((a, b) => side * (b.angle - a.angle));
        return near[0] || null;
    }
    if (m.type !== 'turn') return null;
    const want = m.angle, side = want < 0 ? -1 : 1;
    const cands = bs.filter((b) => b.angle * side > 8 && Math.abs(b.angle - want) < 70);
    cands.sort((a, b) => Math.abs(a.angle - want) - Math.abs(b.angle - want));
    return cands[0] || null;
}

/**
 * The junction's ways in its own frame, in metres: x right, z ahead along the way in, the junction at 0, 0.
 * { streets: [{ pts: [[x, z], ...], cls, take, ring }], ring: { center, radius, exits: [{ travel, take, number }] } }
 */
function localGeometry(j, radius, take, m) {
    if (!j) return null;
    const th = j.inBearing * RAD, c = Math.cos(th), s = Math.sin(th);
    // east / north -> right / ahead
    const T = (p) => [p[0] * c - p[1] * s, p[0] * s + p[1] * c];
    const F = j.frame, streets = [];
    j.ways.forEach((w) => {
        const pts = w.pts.map((p) => T(F.xy(p[0], p[1])));
        if (!pts.some((p) => Math.hypot(p[0], p[1]) < radius)) return;
        streets.push({ pts, cls: w.cls, take: !!(take && take.way === w), ring: !!(w.flags & ROUND), name: w.name });
    });
    let ring = null;
    if (j.ring) {
        const n = m && m.exitNumber ? m.exitNumber : 0;
        ring = { center: T(j.ring.center), radius: j.ring.radius,
            exits: j.ring.exits.map((e, i) => ({ travel: e.travel, number: i + 1, take: n ? i + 1 === n : false, out: T(e.out) })) };
    }
    return { streets, ring };
}

module.exports = { RoadMap, Cell, openBuiltin, pickBranch, localGeometry, carPath, branchLocal, nodeIndex, pointAt, frame, cellKey, wrap, ROUND, ONEWAY, LINK };
