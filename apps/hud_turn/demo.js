'use strict';
/**
 * demo.js - the test mode: made-up approaches to each kind of manoeuvre, so the picture can be looked at on the HUD
 * parked or without a route. Each run: 500 m to the junction in RUN_S seconds, then a moment after it.
 *
 *   const d = new Demo(); d.start(i or 'all'); d.at(now) -> { m, dist } | null
 * A case with a road (pieces, see road()) has the map's road shape too (m.path, as osm.js gives it): the arrow
 * follows its bends; 'ahead' is the road alone, with no manoeuvre (the bends between turns).
 * Plain Node 8.
 */
const RP = require('./roadpath');

const RUN_S = 14, AFTER_S = 2, FROM = 500;

/**
 * A made-up road as the map gives it (osm.js: m.path): pieces from the car, ['s', metres] straight on, ['a',
 * degrees (right +), radius] a bend; a point every 2 m, x right, y ahead. leg: the street taken after the junction
 * at its end, [degrees, metres]. look: the road ahead's length for 'ahead'.
 */
function road(pieces, leg, look) {
    const pts = [[0, 0]];
    let h = 0;
    const go = (d) => { const q = pts[pts.length - 1]; pts.push([q[0] + Math.sin(h * Math.PI / 180) * d, q[1] + Math.cos(h * Math.PI / 180) * d]); };
    pieces.forEach((p) => {
        if (p[0] === 's') { for (let d = 0; d < p[1]; d += 2) go(Math.min(2, p[1] - d)); return; }
        const n = Math.max(1, Math.ceil(Math.abs(p[2] * p[1] * Math.PI / 180) / 2)), dh = p[1] / n, ds = Math.abs(p[2] * p[1] * Math.PI / 180) / n;
        for (let i = 0; i < n; i++) { h += dh / 2; go(ds); h += dh / 2; }
    });
    const path = RP.make(pts);
    path.sJ = look ? null : path.len;
    if (look) path.look = look;
    if (leg) {
        const l = [[0, 0]];
        for (let d = 1; d <= leg[1]; d++) l.push([Math.sin(leg[0] * Math.PI / 180) * d, Math.cos(leg[0] * Math.PI / 180) * d]);
        path.leg = l;
    }
    return path;
}

const CASES = [
    { name: 'Праворуч', m: { type: 'turn', angle: 90, road: 'вул. Городоцька' } },
    { name: 'Ліворуч', m: { type: 'turn', angle: -90, road: 'вул. Шевченка' } },
    { name: 'Плавно праворуч', m: { type: 'turn', angle: 40, road: 'просп. Свободи' } },
    { name: 'Різко ліворуч', m: { type: 'turn', angle: -135, road: 'пров. Тихий' } },
    { name: 'Тримайтеся правіше', m: { type: 'fork', angle: 20, road: 'М-06 Київ' } },
    { name: 'Кільце, 3-й виїзд (ліворуч)', m: { type: 'roundabout', angle: -90, exit: 270, exitNumber: 3, road: 'вул. Липова' } },
    { name: 'Кільце, 1-й виїзд (праворуч)', m: { type: 'roundabout', angle: 90, exit: 90, exitNumber: 1, road: 'вул. Сонячна' } },
    { name: 'Кільце, 2-й виїзд (прямо)', m: { type: 'roundabout', angle: 0, exit: 360, exitNumber: 2, road: 'просп. Перемоги' } },
    { name: 'Розв\'язка: праворуч і одразу ліворуч', m: { type: 'turn', angle: 90, road: 'вул. Наукова', next: { type: 'turn', angle: -90, gap: 80, road: 'вул. Стрийська' } } },
    { name: 'З\'їзд: правіше, потім праворуч', m: { type: 'fork', angle: 20, road: 'Окружна', next: { type: 'turn', angle: 90, gap: 150, road: 'вул. Персенківка' } } },
    { name: 'Кільце, потім ліворуч', m: { type: 'roundabout', angle: 90, exit: 90, exitNumber: 1, road: 'вул. Зелена', next: { type: 'turn', angle: -90, gap: 60, road: 'вул. Козельницька' } } },
    { name: 'Розворот', m: { type: 'uturn', angle: -180, road: '' } },
    { name: 'Прибуття праворуч', m: { type: 'arrive', side: 'right', angle: 0, road: 'Пункт призначення' } },
    // the road's shape from the map: the arrow along its bends to the turn, and the bends with no manoeuvre
    { name: 'Вигини дороги, потім праворуч', m: { type: 'turn', angle: 90, precise: 80, road: 'вул. Під Голоском' },
        road: [['s', 90], ['a', -40, 110], ['s', 120], ['a', 55, 140], ['s', 160]], leg: [80, 16] },
    { name: 'Дорога попереду: вигини (без маневру)', m: { type: 'ahead', angle: 0, road: '' },
        road: [['s', 60], ['a', 70, 90], ['s', 70], ['a', -110, 70], ['s', 80], ['a', 60, 120], ['s', 300]], look: 220 },
];

class Demo {
    constructor() { this.run = null; }
    /** which: an index of CASES, or 'all' for every case in turn. */
    start(which, now) {
        this.run = { t0: now === undefined ? Date.now() : now, list: which === 'all' ? CASES.map((c, i) => i) : [Number(which) % CASES.length] };
        return this;
    }
    stop() { this.run = null; }
    get active() { return !!this.run; }
    /** The case and distance at now; null once the run is over. */
    at(now) {
        if (!this.run) return null;
        const t = ((now === undefined ? Date.now() : now) - this.run.t0) / 1000, per = RUN_S + AFTER_S, i = Math.floor(t / per);
        if (i >= this.run.list.length) { this.run = null; return null; }
        const c = CASES[this.run.list[i]], s = t - i * per;
        const dist = Math.max(0, FROM * (1 - s / RUN_S));
        const shown = dist >= 1000 ? (Math.round(dist / 100) / 10).toFixed(1).replace('.', ',') : String(Math.round(dist / 10) * 10);
        const m = Object.assign({ dist, distText: shown, src: 'test' }, c.m);
        if (m.next) m.next = Object.assign({ dist: dist + m.next.gap }, m.next);
        if (c.road) {
            // the road's shape: the car has gone as far along it as the distance has run down
            const P = c.path || (c.path = road(c.road, c.leg, c.look));
            m.path = P;
            m.advance = c.look ? (P.len - c.look - 30) * s / RUN_S : Math.max(0, P.len - dist);
            if (c.look) { m.dist = null; m.distText = ''; }
        }
        return { name: c.name, m, dist: m.dist, index: this.run.list[i] };
    }
}

/** A case's manoeuvre at a distance as the test mode gives it (the previews): m with its road's shape and advance. */
function caseAt(c, dist, frac) {
    const m = Object.assign({ dist }, c.m);
    if (m.next) m.next = Object.assign({ dist: dist + m.next.gap }, m.next);
    if (c.road) {
        const P = c.path || (c.path = road(c.road, c.leg, c.look));
        m.path = P;
        m.advance = c.look ? (P.len - c.look - 30) * (frac === undefined ? 1 - dist / FROM : frac) : Math.max(0, P.len - dist);
        if (c.look) m.dist = null;
    }
    return m;
}

module.exports = { Demo, CASES, RUN_S, AFTER_S, FROM, road, caseAt };
