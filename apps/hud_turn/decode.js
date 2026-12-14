'use strict';
/**
 * decode.js - the next manoeuvre out of what the BMW navigation sends for its route box (GuidanceEventList, the
 * boxes with the next turns on the cluster and the central display). The same box shows the guidance of the car's
 * own navigation and of a phone (CarPlay / Android Auto, Google Maps, Waze, Apple Maps), as far as the phone app
 * passes its route on.
 *
 *   fromValue(v)   -> { events: [ev, ...], screen } | null   v as the kit decodes it (an object), or raw bytes
 *   maneuver(ev)   -> { type, angle, exit, side, dist, distText, road } | null
 *   parseDistance('1,5', 1) -> 1500
 *
 * Event kinds and directions follow the route box as robertnisipeanu/idrive-apps (waze-on-cluster, route_box.h)
 * documents it from drives (iDrive 7, 2026-11): kind 2 a turn, 4 a fork, 5 a roundabout, 6 the destination,
 * 7 an empty slot; a turn's direction 1 straight on, 2 left, 3 slight left, 4 sharp left, 5 right, 6 slight right,
 * 7 sharp right, 8 / 9 a U-turn; a fork's 1 keep left, 2 keep right; the destination's 1 left, 2 ahead, 3 right;
 * a roundabout's exit angle clockwise from straight on (90 right, 270 left, 360 straight on, 180 back).
 * Written here from that description (no code taken). The interface catalog of the car decides how the kit hands
 * the value over: as an object whose member names are not known in advance, so the object is searched by shape
 * (findEvents), or as bytes (CommonAPI, big-endian: parseBytes).
 * Plain Node 8.
 */

const KIND = { TURN: 2, FORK: 4, ROUNDABOUT: 5, DEST: 6, EMPTY: 7 };
const SCREEN = 'IC.RB.Main';
const TURN_ANGLE = { 1: 0, 2: -90, 3: -40, 4: -135, 5: 90, 6: 40, 7: 135 };

/** Metres from the box's distance text and unit (4 metres, 1 kilometres); null when there is none. */
function parseDistance(text, unit) {
    const s = String(text === undefined || text === null ? '' : text).trim().replace(',', '.');
    if (!/^\d+(\.\d+)?$/.test(s)) return null;
    const v = Number(s);
    if (unit === 1) return Math.round(v * 1000);
    if (unit === 4 || unit === 0 || unit === undefined || unit === null) return Math.round(v);
    // a unit not seen yet: a number with a decimal is kilometres, a whole one metres
    return s.indexOf('.') >= 0 ? Math.round(v * 1000) : Math.round(v);
}

/** A road as shown: no spaces at the ends, two names that the box puts two spaces between joined by " · ". */
function roadText(t) {
    return String(t || '').trim().replace(/ {2,}/g, ' · ');
}

/** The manoeuvre of one route-box event; null for an empty slot or a kind not known. */
function maneuver(ev) {
    if (!ev || ev.kind === KIND.EMPTY) return null;
    const dist = parseDistance(ev.distance, ev.unit);
    const base = { dist, distText: String(ev.distance || '').trim(), road: roadText(ev.text), kind: ev.kind, direction: ev.direction };
    if (ev.kind === KIND.TURN) {
        if (ev.direction === 8 || ev.direction === 9) return Object.assign(base, { type: 'uturn', angle: -180 });
        if (TURN_ANGLE[ev.direction] === undefined) return Object.assign(base, { type: 'other', angle: 0 });
        return Object.assign(base, { type: ev.direction === 1 ? 'straight' : 'turn', angle: TURN_ANGLE[ev.direction] });
    }
    if (ev.kind === KIND.FORK) return Object.assign(base, { type: 'fork', angle: ev.direction === 1 ? -20 : ev.direction === 2 ? 20 : 0 });
    if (ev.kind === KIND.ROUNDABOUT) {
        let a = ev.exitAngle || 0;
        if (a <= 0) a += 360;
        // as a turn: the exit's side and how far round (90 right .. 270 left), straight on = 360
        const rel = a >= 360 ? 0 : a > 180 ? a - 360 : a;
        return Object.assign(base, { type: 'roundabout', exit: a % 360 === 0 ? 360 : a, angle: rel, exitNumber: ev.exitNumber || 0 });
    }
    if (ev.kind === KIND.DEST) return Object.assign(base, { type: 'arrive', side: ev.direction === 1 ? 'left' : ev.direction === 3 ? 'right' : 'ahead', angle: 0 });
    return Object.assign(base, { type: 'other', angle: 0 });
}

/* ---------- raw bytes (CommonAPI) ---------- */

function u32(b, i) { return ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3]; }

/** Each CommonAPI string in b: a u32 length over a UTF-8 BOM, the text and a NUL. */
function strings(b, from, to) {
    const out = [];
    let i = from;
    while (i + 8 <= to) {
        const len = u32(b, i);
        if (len >= 4 && len <= 2048 && i + 4 + len <= to && b[i + 4] === 0xef && b[i + 5] === 0xbb && b[i + 6] === 0xbf && b[i + 3 + len] === 0) {
            out.push({ start: i, end: i + 4 + len, text: Buffer.from(b.slice(i + 7, i + 3 + len)).toString('utf8') });
            i += 4 + len;
        } else i++;
    }
    return out;
}

function readEvent(b, from, to, kind) {
    const ev = { kind, distance: '', unit: 0, text: '', direction: 0, exitAngle: 0, exitNumber: 0 };
    if (kind === KIND.EMPTY) return ev;
    const ss = strings(b, from, to);
    if (!ss.length) return ev;
    const t = ss[ss.length - 1];
    ev.text = t.text;
    // the distance text ends 24 bytes before the road's: its unit, a f64 and the road's union header between
    if (ss.length >= 2 && ss[ss.length - 2].end === t.start - 24) {
        ev.distance = ss[ss.length - 2].text;
        ev.unit = u32(b, t.start - 24);
    }
    // 40 bytes after the road, behind a group with u32 4 and u32 1 at 20 and 24: the direction (a roundabout: the
    // exit's u16 angle, u8 number, then the u32 that is the direction elsewhere)
    const g = t.end;
    if (g + 44 > to || u32(b, g + 20) !== 4 || u32(b, g + 24) !== 1) return ev;
    if (kind !== KIND.ROUNDABOUT) ev.direction = u32(b, g + 40);
    else if (g + 55 <= to) {
        ev.exitAngle = (b[g + 40] << 8) | b[g + 41];
        ev.exitNumber = b[g + 42];
        ev.direction = u32(b, g + 43);
    }
    return ev;
}

/** The cluster box's events from the raw event payload; null when it does not name that box. */
function parseBytes(b, screen) {
    screen = screen || SCREEN;
    const name = Buffer.from(screen, 'utf8'), len = name.length + 4;
    for (let i = 0; i + 4 + len <= b.length; i++) {
        if (u32(b, i) !== len || b[i + 4] !== 0xef || b[i + 5] !== 0xbb || b[i + 6] !== 0xbf || b[i + 3 + len] !== 0) continue;
        if (Buffer.from(b.slice(i + 7, i + 7 + name.length)).compare(name) !== 0) continue;
        const h = i + 4 + len;
        if (b.length - h < 17) return [];
        const q0 = h + 17, bytes = u32(b, h + 13), end = Math.min(b.length, q0 + bytes), out = [];
        let q = q0;
        while (end - q >= 8 && out.length < 16) {
            const elen = u32(b, q), kind = u32(b, q + 4);
            if (elen > end - q - 8) break;
            out.push(readEvent(b, q + 8, q + 8 + elen, kind));
            q += 8 + elen;
        }
        return out;
    }
    return null;
}

/* ---------- an object, as the kit decodes it ---------- */

function isBytes(v) { return Buffer.isBuffer(v) || v instanceof Uint8Array || (Array.isArray(v) && v.length > 16 && v.every((x) => typeof x === 'number' && x >= 0 && x < 256 && (x | 0) === x)); }

function words(k) { return String(k).replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_\-.]+/g, ' ').toLowerCase(); }

/** Every leaf of o: [{ path, key, v }] (depth-limited). */
function leaves(o, path, out, depth) {
    out = out || [];
    if (depth > 6 || o === null || o === undefined) return out;
    if (typeof o !== 'object' || isBytes(o)) { out.push({ path: path || '', key: String(path || '').split('.').pop(), v: o }); return out; }
    if (Array.isArray(o)) { o.slice(0, 32).forEach((x, i) => leaves(x, path + '[' + i + ']', out, depth + 1)); return out; }
    Object.keys(o).forEach((k) => leaves(o[k], path ? path + '.' + k : k, out, depth + 1));
    return out;
}

const KIND_BY_NAME = [[/round ?about|circle|kreisel/, KIND.ROUNDABOUT], [/dest|arriv|ziel/, KIND.DEST], [/fork|keep|lane ?change/, KIND.FORK],
    [/empty|none|null|invalid/, KIND.EMPTY], [/turn|guiding|maneuver|manoeuvre|junction|crossing/, KIND.TURN]];

/**
 * One event from an object of unknown member names: the union's tag (or a member named after a kind), the distance
 * text (digits) with the unit after it, the text (the longest other string), the direction, a roundabout's exit.
 */
function eventFromObject(o) {
    if (!o || typeof o !== 'object') return null;
    const lv = leaves(o, '', [], 0);
    const ev = { kind: 0, distance: '', unit: 0, text: '', direction: 0, exitAngle: 0, exitNumber: 0 };
    // the kind: a numeric tag / type / discriminator member, or the name of the union's member that is set
    const tag = lv.find((l) => typeof l.v === 'number' && /(^|\s)(tag|type|kind|discriminator|index|selector|which)$/.test(words(l.key)));
    if (tag && [2, 4, 5, 6, 7].indexOf(tag.v) >= 0) ev.kind = tag.v;
    if (!ev.kind) {
        const names = words(lv.map((l) => l.path).join(' '));
        for (const kv of KIND_BY_NAME) { if (kv[0].test(names)) { ev.kind = kv[1]; break; } }
    }
    const strs = lv.filter((l) => typeof l.v === 'string');
    const dist = strs.find((l) => /dist/.test(words(l.key)) && /^\s*[\d.,]*\s*$/.test(l.v)) || strs.find((l) => /^\s*\d+([.,]\d+)?\s*$/.test(l.v));
    if (dist) {
        ev.distance = dist.v;
        const unit = lv.find((l) => typeof l.v === 'number' && /unit/.test(words(l.key)));
        if (unit) ev.unit = unit.v;
    }
    const texts = strs.filter((l) => l !== dist && !/^\s*$/.test(l.v) && !/^(IC|CID)\./.test(l.v));
    if (texts.length) ev.text = texts.sort((a, b) => b.v.length - a.v.length)[0].v;
    const num = (re) => { const l = lv.find((x) => typeof x.v === 'number' && re.test(words(x.key))); return l ? l.v : 0; };
    ev.direction = num(/direction|guiding ?type|turn ?type|side/);
    ev.exitAngle = num(/angle/);
    ev.exitNumber = num(/exit ?(number|no|nr|index)|^exit$/);
    if (!ev.kind && (ev.distance || ev.direction)) ev.kind = ev.exitAngle ? KIND.ROUNDABOUT : KIND.TURN;
    return ev.kind ? ev : null;
}

/** The screen an object names in one of its own strings ("IC.RB.Main"), or null. */
function screenName(x) {
    return Object.keys(x).map((k) => x[k]).find((v) => typeof v === 'string' && /^(IC|CID|HUD)\.|RB\./.test(v)) || null;
}

/** The screens' event lists in an object: arrays of objects, next to a string naming the screen when there is one. */
function findEvents(o) {
    const found = [];
    (function walk(x, depth, screen) {
        if (depth > 7 || !x || typeof x !== 'object' || isBytes(x)) return;
        if (Array.isArray(x)) {
            // a list of screens (each naming itself): look inside them
            if (x.some((e) => e && typeof e === 'object' && screenName(e))) { x.forEach((e) => walk(e, depth + 1, screen)); return; }
            const evs = x.map(eventFromObject);
            if (x.length && x.every((e) => e && typeof e === 'object') && evs.some((e) => e)) found.push({ screen, events: evs.map((e) => e || { kind: KIND.EMPTY }) });
            else x.forEach((e) => walk(e, depth + 1, screen));
            return;
        }
        const own = screenName(x);
        Object.keys(x).forEach((k) => walk(x[k], depth + 1, own || screen));
    })(o, 0, null);
    return found;
}

/**
 * The events of the cluster's route box in v (the kit's object, or bytes). A value that names several screens: the
 * cluster's ("IC.RB.Main"), else the first. null: nothing that looks like a route box.
 */
function fromValue(v) {
    if (v === null || v === undefined) return null;
    if (isBytes(v)) {
        const b = Buffer.isBuffer(v) ? v : Buffer.from(v);
        const ev = parseBytes(b, SCREEN);
        return ev ? { screen: SCREEN, events: ev } : null;
    }
    // an object can hold bytes too (a "data" member)
    const bytes = leaves(v, '', [], 0).find((l) => isBytes(l.v));
    if (bytes) { const r = fromValue(bytes.v); if (r) return r; }
    const lists = findEvents(v);
    if (!lists.length) return null;
    return lists.find((l) => l.screen === SCREEN) || lists.find((l) => l.screen && /^IC\./.test(l.screen)) || lists[0];
}

/**
 * The first manoeuvre of a list, and the one after it as .next (with .gap, the metres between them: its distance
 * counts from the car when it is more than the first's, otherwise from the first manoeuvre). null: none.
 */
function first(events) {
    const ms = (events || []).map(maneuver).filter((m) => m);
    if (!ms.length) return null;
    const m = ms[0], n = ms[1];
    if (n) {
        const gap = n.dist === null || m.dist === null ? null : n.dist > m.dist ? n.dist - m.dist : n.dist;
        m.next = Object.assign({}, n, { gap });
    }
    return m;
}

module.exports = { KIND, SCREEN, parseDistance, roadText, maneuver, parseBytes, fromValue, findEvents, eventFromObject, first, strings };
