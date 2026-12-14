'use strict';
/**
 * demo.js - the test mode: made-up approaches to each kind of manoeuvre, so the picture can be looked at on the HUD
 * parked or without a route. Each run: 500 m to the junction in RUN_S seconds, then a moment after it.
 *
 *   const d = new Demo(); d.start(i or 'all'); d.at(now) -> { m, dist } | null
 * Plain Node 8.
 */
const RUN_S = 14, AFTER_S = 2, FROM = 500;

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
        return { name: c.name, m, dist, index: this.run.list[i] };
    }
}

module.exports = { Demo, CASES, RUN_S, AFTER_S, FROM };
