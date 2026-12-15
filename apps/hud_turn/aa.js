'use strict';
/**
 * aa.js - Android Auto's manoeuvre from the head unit's own log lines: hud-turn-d forwards the DLT lines of the unit's
 * AA receiver (aapd, Cinemo's libNmeAndroidAuto) and of BMW's navigation HMI as they come. AA's protocol names its
 * manoeuvres with fixed words (NavigationNextTurnEvent: event TURN / SLIGHT_TURN / SHARP_TURN / U_TURN /
 * ROUNDABOUT_ENTER_AND_EXIT / ON_RAMP / OFF_RAMP / FORK / MERGE / STRAIGHT / DESTINATION ..., turn_side LEFT / RIGHT,
 * turn_angle, turn_number; NavigationNextTurnDistanceEvent: distance_meters, display_distance_e3 and its unit; the
 * newer NavigationState: steps whose maneuver type is TURN_NORMAL_LEFT, KEEP_RIGHT, ROUNDABOUT_ENTER_AND_EXIT_CCW ...),
 * whatever prefix a library gives them, so this reads:
 *   - key = value pairs (event=TURN, turnSide: RIGHT, distanceMeters = 200, road="Naukova"), any spelling of the key;
 *   - else the bare words in capitals (TURN_NORMAL_RIGHT, ..._ROUNDABOUT_ENTER_AND_EXIT_CCW);
 *   - the rules' own patterns first (rules.json "parse": [{ src, re, flags, fields: { type, side, dist, road, angle,
 *     exit, unit } (group numbers), set: { ... } (fixed values), reset: true }]), so a format seen in the car can be
 *     read without a new release.
 * The kind and side come in one line and the distance often in another: Assembler keeps both and gives the
 * manoeuvre (decode.maneuver's shape, angle right +) once it has a kind, until the lines stop for `staleMs`.
 * Plain Node 8.
 */

const phone = require('./phone');

const UNIT = { METERS: 1, METER: 1, M: 1, KILOMETERS: 1000, KILOMETERS_P1: 1000, KILOMETER: 1000, KM: 1000, MILES: 1609.34, MILES_P1: 1609.34, MILE: 1609.34, FEET: 0.3048, FOOT: 0.3048, FT: 0.3048, YARDS: 0.9144, YARD: 0.9144, YD: 0.9144 };

const norm = (k) => String(k).toLowerCase().replace(/[^a-z0-9]/g, '');
const KEYS = {
    type: ['event', 'type', 'maneuvertype', 'maneuver', 'manoeuvre', 'turnevent', 'nextturnevent', 'eventtype', 'turntype', 'maneuverkind'],
    side: ['turnside', 'side', 'direction', 'turndirection'],
    dist: ['distance', 'distancemeters', 'distancem', 'distanceinmeters', 'turndistance', 'distancetoturn', 'distancetonextturn', 'distancetomaneuver',
        'distancetonextmaneuver', 'maneuverdistance', 'nextturndistance', 'distancetostep', 'stepdistance'],
    disp: ['displaydistancee3', 'displaydistance'],
    unit: ['displaydistanceunit', 'distanceunit', 'unit', 'units'],
    road: ['road', 'roadname', 'street', 'streetname', 'nextroad', 'nextroadname', 'nextstreet', 'cue', 'roadinfo'],
    angle: ['turnangle', 'angle', 'roundaboutexitangle', 'exitangle'],
    exit: ['turnnumber', 'exitnumber', 'roundaboutexitnumber', 'exit'],
    time: ['timetoturnseconds', 'timetoturn', 'timetomaneuver', 'secondstoturn'],
};
const KEY_OF = {};
Object.keys(KEYS).forEach((f) => KEYS[f].forEach((k) => { KEY_OF[k] = f; }));

/** The pairs key = value / key: value / key(value) of a line, by field. */
function pairs(text) {
    const out = {};
    const re = /([A-Za-z_][\w.]*)\s*(?:[:=]\s*|\(\s*)("([^"]*)"|'([^']*)'|[^,;\s)}\]]+)/g;
    let m;
    while ((m = re.exec(text))) {
        const key = m[1].split('.').pop();
        const f = KEY_OF[norm(key)];
        if (!f || out[f] !== undefined) continue;
        // "distance to destination" and the like are not the turn's
        if (f === 'dist' && /dest|final|total|trip|travel|remain/i.test(m[1])) continue;
        out[f] = m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : m[2];
    }
    return out;
}

/** A manoeuvre word (with whatever prefix) as { kind, side }: kind uturn / roundabout / sharp / slight / keep / ramp / merge / turn / straight / arrive / depart. */
function kindOf(word) {
    const w = String(word).toUpperCase();
    const side = /(^|_)(LEFT|CCW)$/.test(w) ? (/CCW$/.test(w) ? 0 : -1) : /(^|_)(RIGHT|CW)$/.test(w) ? (/CW$/.test(w) ? 0 : 1) : 0;
    const ccw = /(^|_)CCW(_|$)/.test(w) ? 'ccw' : /(^|_)CW(_|$)/.test(w) ? 'cw' : '';
    let kind = null;
    if (/U_?TURN/.test(w)) kind = 'uturn';
    else if (/ROUNDABOUT/.test(w)) kind = /ROUNDABOUT_EXIT$/.test(w) ? 'roundabout_exit' : 'roundabout';
    else if (/DESTINATION|ARRIV/.test(w)) kind = 'arrive';
    else if (/SHARP/.test(w)) kind = 'sharp';
    else if (/SLIGHT/.test(w)) kind = 'slight';
    else if (/KEEP|FORK/.test(w)) kind = 'keep';
    else if (/(ON|OFF)_?RAMP/.test(w)) kind = 'ramp';
    else if (/MERGE/.test(w)) kind = 'merge';
    else if (/(^|_)TURN(_NORMAL)?(_LEFT|_RIGHT)?$/.test(w) || /^TURN$/.test(w) || /^NORMAL_(LEFT|RIGHT)$/.test(w)) kind = 'turn';
    else if (/STRAIGHT|NAME_CHANGE|CONTINUE/.test(w)) kind = 'straight';
    else if (/DEPART/.test(w)) kind = 'depart';
    return kind ? { kind, side, dir: ccw } : null;
}

/** The manoeuvre words in capitals of a line (TURN_NORMAL_RIGHT, CINEMO_..._ROUNDABOUT_ENTER_AND_EXIT_CCW). */
function words(text) {
    return (String(text).match(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*\b/g) || []).filter((w) => w.length >= 4 || w === 'TURN');
}

function sideOf(v) {
    const s = String(v).toUpperCase();
    if (/RIGHT/.test(s) || s === '2') return 1;
    if (/LEFT/.test(s) || s === '1') return -1;
    return 0;
}

/**
 * What one line says: { kind, side, dir, dist, road, angle, exit, unit } (only what it has), or null.
 * rules: the "parse" list of rules.json.
 */
function fromLine(src, text, rules) {
    const s = String(src || '').replace(/^dlt /, '');
    for (const r of rules || []) {
        if (r.src && !srcMatch(r.src, s)) continue;
        let re;
        try { re = new RegExp(r.re, r.flags || ''); } catch (e) { continue; }
        const m = re.exec(text);
        if (!m) continue;
        if (r.reset) return { reset: true };
        const o = Object.assign({}, r.set || {});
        Object.keys(r.fields || {}).forEach((f) => { if (m[r.fields[f]] !== undefined) o[f] = m[r.fields[f]]; });
        return finish(o);
    }
    // the destination's distance and time are not the turn's (0.10.0 in the car: the arrow came and went with them)
    if (/DestinationInfo|updateDestinationInfo|ToFinalDestination/.test(text)) return null;
    const p = pairs(text);
    const o = {};
    if (p.type !== undefined) {
        const k = kindOf(p.type);
        if (k) Object.assign(o, k);
    }
    if (!o.kind) {
        for (const w of words(text)) {
            const k = kindOf(w);
            if (k) { Object.assign(o, k); break; }
        }
    }
    if (p.side !== undefined && !o.side) o.side = sideOf(p.side);
    if (!o.side && o.kind && /\bRIGHT\b/.test(text) !== /\bLEFT\b/.test(text)) o.side = /\bRIGHT\b/.test(text) ? 1 : -1;
    ['dist', 'disp', 'unit', 'road', 'angle', 'exit', 'time'].forEach((f) => { if (p[f] !== undefined) o[f] = p[f]; });
    return finish(o);
}

function finish(o) {
    if (o.kind && typeof o.kind === 'string' && !/^(uturn|roundabout|roundabout_exit|arrive|sharp|slight|keep|ramp|merge|turn|straight|depart)$/.test(o.kind)) {
        const k = kindOf(o.kind);
        if (k) { o.kind = k.kind; if (!o.side) o.side = k.side; } else delete o.kind;
    }
    if (o.type && !o.kind) { const k = kindOf(o.type); if (k) { o.kind = k.kind; if (!o.side) o.side = k.side; o.dir = k.dir; } }
    delete o.type;
    if (typeof o.side === 'string') o.side = sideOf(o.side);
    if (o.disp !== undefined && o.dist === undefined) {
        const f = UNIT[String(o.unit || 'METERS').toUpperCase().replace(/^DISPLAY_?|^UNIT_?/, '')] || 1;
        const v = Number(o.disp) / 1000; // display_distance_e3: the shown number × 1000, in its unit
        if (isFinite(v)) o.dist = v * f;
    } else if (o.dist !== undefined) {
        const f = o.unit ? UNIT[String(o.unit).toUpperCase()] || 1 : 1;
        o.dist = Number(String(o.dist).replace(',', '.')) * f;
    }
    delete o.disp;
    ['dist', 'angle', 'exit', 'time'].forEach((f) => {
        if (o[f] === undefined) return;
        const v = Number(o[f]);
        if (!isFinite(v) || v < 0 || (f === 'dist' && v > 500000)) delete o[f]; else o[f] = v;
    });
    if (o.road !== undefined) o.road = String(o.road).trim().slice(0, 60);
    return Object.keys(o).length ? o : null;
}

function srcMatch(pat, s) {
    const [pa, pc] = String(pat).split('/');
    const [a, c] = s.split('/');
    return (pa === '*' || pa === a) && (pc === undefined || pc === '*' || pc === c);
}

/** The roundabout's exit (degrees clockwise from straight on, 360 = straight) from AA's angle along the ring or the exit number. */
function ringExit(o) {
    if (o.angle !== undefined && o.angle > 0 && o.angle <= 360) {
        // AA measures the exit along the way round: counter-clockwise rings (driving on the right) go right first
        let b = o.dir === 'cw' ? o.angle - 180 : 180 - o.angle;
        b = ((b % 360) + 360) % 360;
        return b === 0 ? 360 : b;
    }
    return [0, 90, 360, 270, 180][o.exit] || (o.side > 0 ? 90 : o.side < 0 ? 270 : 360);
}

/** decode.maneuver's shape from what the lines said. */
function maneuver(s) {
    const side = s.side || 0;
    const d = s.dist !== undefined ? Math.round(s.dist) : null;
    // the text as the distance (guidance.js runs the distance down from each new one)
    const base = { dist: d, distText: fmtDist(d), road: s.road || '', src: 'aa', text: s.text || '' };
    let m;
    switch (s.kind) {
    case 'uturn': m = { type: 'uturn', angle: -180 }; break;
    case 'roundabout': case 'roundabout_exit': {
        const exit = ringExit(s);
        m = { type: 'roundabout', exit, angle: exit >= 360 ? 0 : exit > 180 ? exit - 360 : exit, exitNumber: s.exit || 0 };
        break;
    }
    case 'arrive': m = { type: 'arrive', side: side > 0 ? 'right' : side < 0 ? 'left' : 'ahead', angle: 0 }; break;
    case 'sharp': m = side ? { type: 'turn', angle: 135 * side } : { type: 'other', angle: 0 }; break;
    case 'slight': case 'ramp': case 'merge': m = side ? { type: 'turn', angle: 40 * side } : { type: 'straight', angle: 0 }; break;
    case 'keep': m = side ? { type: 'fork', angle: 20 * side } : { type: 'straight', angle: 0 }; break;
    case 'turn': m = side ? { type: 'turn', angle: s.angle && s.angle <= 180 ? Math.max(20, Math.min(160, s.angle)) * side : 90 * side } : { type: 'other', angle: 0 }; break;
    case 'straight': case 'depart': m = { type: 'straight', angle: 0 }; break;
    default: return null;
    }
    return Object.assign(base, m);
}

const fmtDist = (d) => (d === null ? '' : d < 1000 ? d + ' м' : (d / 1000).toFixed(1).replace('.', ',') + ' км');

/**
 * aapd hands each step to BMW's navigation, about once a second, and logs it (DLT AAPD/CNAV, seen whole in the car
 * 2026-12-15):
 *   Impl::convertToGuidanceEvent:390: [T2804] Maneuver: NORMAL_RIGHT
 *   GuidingDataHandler::onProjectedState:160: [T2804] Now calling addEventsOnRouteAsync() with event = [ Intersection {
 *   uid = 572 , description = вул. Шевченка , formattedDistance = { rawDistance = 0 , distance = , distanceUnit =
 *   <unknown> } , travelTime = 0 , direction = RIGHT } 10 ]
 *   GuidingDataHandler::onProjectedCurrentPosition:265: [T2804] Now calling updateEventsOnRoute() with event = [
 *   Intersection { uid = 572 , description = вул. Шевченка , formattedDistance = { rawDistance = 1 , distance = 60 ,
 *   distanceUnit = METER } , travelTime = 7 , direction = RIGHT } 10 ]
 * The description is the road (or, for DEPART, Google Maps' "Прямуйте на північ"); the kind is the Maneuver line's;
 * distance / distanceUnit is the number shown (rawDistance is no distance: 1 or 0). The step's metres come in the
 * position line (stepDistance()).
 * Every element of the list: [{ kind ('Intersection' ...), uid, description, dist (metres or null), direction, time, exit, angle }].
 */
function events(text) {
    const s = String(text);
    const i = s.search(/(?:update|add)EventsOnRoute/);
    if (i < 0) return [];
    const body = s.slice(i);
    const re = /\b([A-Z][A-Za-z]*) \{\s*uid = (\d+)/g;
    const at = [];
    let x;
    while ((x = re.exec(body))) at.push({ at: x.index, kind: x[1], uid: Number(x[2]) });
    return at.map((e, k) => {
        const part = body.slice(e.at, k + 1 < at.length ? at[k + 1].at : body.length);
        const desc = /description = ([\s\S]*?) , [A-Za-z]+ =/.exec(part) || /description = ([^,}\]]*)/.exec(part);
        const raw = /rawDistance = (-?\d+(?:\.\d+)?)/.exec(part);
        const shown = /[{,]\s*distance = (-?\d+(?:[.,]\d+)?) , distanceUnit = ([A-Z_]+)/.exec(part);
        const dir = /direction = ([^,}\]\s]+)/.exec(part);
        const num = (r) => { const v = r.exec(part); return v ? Number(v[1]) : null; };
        let dist = shown ? Number(shown[1].replace(',', '.')) * (UNIT[shown[2]] || 1) : null;
        if (!(dist > 0) && raw && Number(raw[1]) > 1) dist = Number(raw[1]);
        if (!(dist > 0)) dist = null;
        return { kind: e.kind, uid: e.uid, description: desc ? desc[1].trim() : '', dist: dist === null ? null : Math.round(dist), direction: dir ? dir[1].trim() : null,
            time: num(/travelTime = (\d+)/), exit: num(/(?:exitNumber|roundaboutExitNumber|exit) = (\d+)/), angle: num(/(?:exitAngle|turnAngle|angle) = (-?\d+)/) };
    });
}

const COMPASS = /^(північ|південь|схід|захід|північний схід|північний захід|південний схід|південний захід|север|юг|восток|запад|north|south|east|west|northeast|northwest|southeast|southwest|północ|południe|wschód|zachód|norden|süden|osten|westen)(?=$|[\s,.;])/i;

/**
 * The step line (add / updateEventsOnRoute) as the manoeuvre: the kind from aapd's own type (`type`: the latest
 * "Maneuver: NORMAL_RIGHT"), the side from it or the element's direction, the road from the description; with no
 * type, the description's words (read like a notification by phone.js: Ukrainian, Russian, English, Polish, German).
 * -> { description, direction, dist, m, n, list, uid } (m: null when nothing says the kind), or null for any other line.
 */
function fromIntersection(text, type) {
    if (!/(?:update|add)EventsOnRoute(?:Async)?\(\) with event = \[\s*[A-Z][A-Za-z]* \{/.test(String(text))) return null;
    const list = events(text);
    const e = list.filter((x) => x.description)[0] || list[0];
    if (!e) return null;
    const d = e.description;
    const out = { description: d, direction: e.direction, dist: e.dist, m: null, n: list.length, list, uid: e.uid };
    const said = d ? phone.fromNotification({ 'android.text': d }, 'aa') : null;
    const known = said && said.type !== 'other' ? said : null;
    let road = known ? known.road || '' : d;
    // "Прямуйте на північ" / "Head north": a compass point is no road
    if (COMPASS.test(road)) road = '';
    const k = type ? kindOf(type) : null;
    let m = null;
    if (k) {
        const s = { kind: k.kind, side: k.side || sideOf(e.direction || ''), dir: k.dir, road: road.slice(0, 60), text: d };
        if (e.dist !== null) s.dist = e.dist;
        if (e.exit !== null) s.exit = e.exit;
        if (e.angle !== null && e.angle > 0) s.angle = e.angle;
        m = maneuver(s);
    }
    if (!m && known) m = Object.assign({}, known, { dist: e.dist, distText: fmtDist(e.dist), road });
    if (!m) return out;
    out.m = Object.assign(m, { src: 'aa', app: 'aapd', text: d, aaType: type || null });
    return out;
}

/**
 * The distance to the current step, from the position line aapd logs about once a second (DLT AAPD/CNAV):
 *   GuidingDataHandler::onProjectedCurrentPosition:243: [T2784] mSessionActive = true , … position=
 *   AndroidAutoNavigationCurrentPosition { currentRoad= , stepDistance= AndroidAutoNavigationStepDistance {
 *   distance= Andro…   (only that much seen so far: AA's NavigationStepDistance is { distance { meters,
 *   display_value, display_units }, time_to_step_seconds }, so any of those spellings is taken)
 * -> { m (metres or null), disp, unit, sec, raw } or null when the line has no stepDistance.
 */
function stepDistance(text) {
    const s = String(text);
    // not CIEV's "hasStepDistance = 1": the step's own block or value
    const i = s.search(/(^|[^A-Za-z])stepDistance\s*[=:]/);
    if (i < 0) return null;
    let body = s.slice(s.indexOf('stepDistance', i) + 12);
    const e = body.search(/destination\w*\s*[=:]|currentRoad\s*[=:]|currentLanes?\s*[=:]/i);
    if (e >= 0) body = body.slice(0, e);
    const kv = {};
    const re = /([A-Za-z_][A-Za-z0-9_]*)\s*[=:]\s*"?(-?\d+(?:[.,]\d+)?)/g;
    let x;
    while ((x = re.exec(body))) { const k = norm(x[1]); if (!(k in kv)) kv[k] = Number(x[2].replace(',', '.')); }
    const um = /(?:display_?units?|distance_?unit|units?)\s*[=:]\s*"?([A-Za-z][A-Za-z_0-9]*)/i.exec(body);
    const unit = um ? um[1].toUpperCase().replace(/^.*DISTANCE_?UNIT_?|^(DISPLAY_?)?UNIT_?/, '') : null;
    const pick = (ks) => { for (const k of ks) { if (typeof kv[k] === 'number' && isFinite(kv[k]) && kv[k] >= 0) return kv[k]; } return null; };
    let m = pick(['meters', 'metres', 'distancemeters', 'distanceinmeters', 'distancem', 'rawdistance', 'meter']);
    const e3 = pick(['displaydistancee3', 'displayvaluee3', 'distancee3']);
    const disp = pick(['displayvalue', 'displaydistance', 'value', 'distance']);
    if (m === null && e3 !== null) m = e3 / 1000 * (UNIT[unit] || 1);
    if (m === null && disp !== null) m = disp * (UNIT[unit] || 1);
    const sec = pick(['timetostepseconds', 'timetostep', 'timetostepsec', 'seconds', 'timeseconds', 'time']);
    return { m: m === null ? null : Math.round(m), disp, unit, sec, raw: body.replace(/\s+/g, ' ').slice(0, 300) };
}

/** Keeps what the lines said and gives the manoeuvre. */
class Assembler {
    constructor(o) {
        o = o || {};
        this.staleMs = o.staleMs || 90000;
        this.now = o.now || Date.now;
        this.s = {};
        this.at = 0;
        this.last = null;   // the last line that said something, for the page
        this.n = 0;
    }

    /** One line; returns the manoeuvre now (or null). */
    add(src, text, rules) {
        const o = fromLine(src, text, rules);
        if (!o) return this.get();
        this.n++;
        this.last = { src, text: String(text).slice(0, 200), o, t: this.now() };
        if (o.reset) { this.s = {}; this.at = 0; return null; }
        // a new kind starts a new manoeuvre (its distance comes after it)
        if (o.kind && (o.kind !== this.s.kind || (o.side || 0) !== (this.s.side || 0))) this.s = {};
        Object.assign(this.s, o);
        this.s.text = String(text).slice(0, 200);
        this.at = this.now();
        return this.get();
    }

    get() {
        if (!this.s.kind || this.now() - this.at > this.staleMs) return null;
        return maneuver(this.s);
    }
}

module.exports = { fromIntersection, events, stepDistance, fmtDist, fromLine, pairs, kindOf, words, maneuver, ringExit, Assembler, srcMatch };
