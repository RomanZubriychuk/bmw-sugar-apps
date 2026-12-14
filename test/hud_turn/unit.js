'use strict';
/** HUD Turn: node test/hud_turn/unit.js */
const assert = require('assert');
const path = require('path');
const os = require('os');
const decode = require('../../apps/hud_turn/decode');
const scene = require('../../apps/hud_turn/scene');
const { picture, fmtDist } = require('../../apps/hud_turn/picture');
const { Demo, CASES } = require('../../apps/hud_turn/demo');
const { Guidance } = require('../../apps/hud_turn/guidance');

let n = 0;
const ok = (c, m) => { assert(c, m); n++; };

/* ---- a route box payload as the car sends it (big-endian CommonAPI), made here ---- */
const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32BE(v >>> 0, 0); return b; };
const str = (s) => { const t = Buffer.from(s, 'utf8'); return Buffer.concat([u32(t.length + 4), Buffer.from([0xef, 0xbb, 0xbf]), t, Buffer.from([0])]); };
function event(kind, dist, unit, text, dir, exit) {
    if (kind === 7) return Buffer.concat([u32(0), u32(7)]);
    const tail = Buffer.alloc(40); tail.writeUInt32BE(4, 20); tail.writeUInt32BE(1, 24);
    let after;
    if (kind === 5) { const r = Buffer.alloc(3); r.writeUInt16BE(exit[0], 0); r[2] = exit[1]; after = Buffer.concat([r, u32(2), u32(4), u32(1), Buffer.alloc(4)]); }
    else after = Buffer.concat([u32(dir), u32(4), u32(1), Buffer.alloc(4)]);
    const f64 = Buffer.alloc(8); f64.writeDoubleBE(1.0, 0);
    const body = Buffer.concat([Buffer.alloc(33), str(dist), u32(unit), f64, u32(0), u32(0), u32(1), str(text), tail, after]);
    return Buffer.concat([u32(body.length), u32(kind), body]);
}
function payload(screen, events) {
    const evs = Buffer.concat(events);
    const head = Buffer.concat([u32(1), u32(0), u32(0), Buffer.from([events.length]), u32(evs.length)]);
    return Buffer.concat([u32(0), str('CID.WidgetRB.Big'), head, event(2, '9', 4, 'other', 2), str(screen), head, evs]);
}
// the CID box first with something else: the cluster's is read
const p1 = payload('IC.RB.Main', [event(2, '300', 4, 'Horodotska  Lviv', 5), event(7)]);
const r1 = decode.fromValue(p1);
ok(r1 && r1.screen === 'IC.RB.Main' && r1.events.length === 2, 'bytes: the cluster box');
const m1 = decode.first(r1.events);
ok(m1.type === 'turn' && m1.angle === 90 && m1.dist === 300 && m1.road === 'Horodotska · Lviv', 'bytes: right turn in 300 m ' + JSON.stringify(m1));
const m2 = decode.first(decode.fromValue(payload('IC.RB.Main', [event(5, '1,2', 1, 'Ring', 0, [270, 3])])).events);
ok(m2.type === 'roundabout' && m2.exit === 270 && m2.angle === -90 && m2.dist === 1200 && m2.exitNumber === 3, 'bytes: roundabout, 3rd exit left, 1.2 km');
const m3 = decode.first(decode.fromValue(payload('IC.RB.Main', [event(4, '80', 4, 'A4', 1)])).events);
ok(m3.type === 'fork' && m3.angle === -20, 'bytes: keep left');
ok(decode.first(decode.fromValue(payload('IC.RB.Main', [event(7), event(7)])).events) === null, 'bytes: empty box');
ok(decode.fromValue(Buffer.from('nothing here at all, not a route box')) === null, 'bytes: not a route box');

// two manoeuvres: the second 380 m from the car, 80 m after the first
const p2 = payload('IC.RB.Main', [event(2, '300', 4, 'A', 5), event(2, '380', 4, 'B', 2)]);
const mc = decode.first(decode.fromValue(p2).events);
ok(mc.next && mc.next.angle === -90 && mc.next.gap === 80, 'the next manoeuvre and the gap to it ' + JSON.stringify(mc.next));
const p3 = payload('IC.RB.Main', [event(2, '300', 4, 'A', 5), event(2, '90', 4, 'B', 2)]);
ok(decode.first(decode.fromValue(p3).events).next.gap === 90, 'a second distance smaller than the first counts from the first');

/* ---- the kit's object, member names not known in advance ---- */
const obj = { screens: [{ name: 'CID.WidgetRB.Big', events: [{ type: 2, value: { distance: '9', unit: 4, text: 'x', direction: 2 } }] },
    { name: 'IC.RB.Main', events: [{ type: 2, value: { distanceText: '150', distanceUnit: 4, roadName: 'Shevchenka', guidingType: 3 } }, { type: 7 }] }] };
const mo = decode.first(decode.fromValue(obj).events);
ok(mo && mo.type === 'turn' && mo.angle === -40 && mo.dist === 150 && mo.road === 'Shevchenka', 'object: slight left in 150 m ' + JSON.stringify(mo));
const named = { list: [{ roundaboutEvent: { dist: '200', unit: 4, exitAngle: 90, exitNumber: 1, text: 'Ring' } }] };
const mn = decode.first(decode.fromValue(named).events);
ok(mn && mn.type === 'roundabout' && mn.exit === 90 && mn.angle === 90, 'object: a union member named after the kind ' + JSON.stringify(mn));
ok(decode.fromValue({ data: Array.from(p1) }) && decode.first(decode.fromValue({ data: Array.from(p1) }).events).angle === 90, 'object holding bytes');
ok(decode.parseDistance('1,5', 1) === 1500 && decode.parseDistance(' ', 4) === null && decode.parseDistance('250', 4) === 250, 'distances');

/* ---- the bend ---- */
const right = { type: 'turn', angle: 90 };
const steps = [[600, 0], [400, 0], [300, 15], [250, 15], [200, 25], [130, 35], [100, 35], [70, 45], [50, 45], [30, 90], [5, 90]];
steps.forEach((s) => ok(scene.targetBend(s[0], right, 'steps') === s[1], 'steps at ' + s[0] + ' m: ' + scene.targetBend(s[0], right, 'steps')));
ok(scene.targetBend(20, { type: 'turn', angle: -90 }, 'steps') === -90, 'left is negative');
ok(scene.targetBend(20, { type: 'turn', angle: 40 }, 'steps') === 40 && scene.targetBend(100, { type: 'turn', angle: 40 }, 'steps') === 35, 'a slight turn never past its angle');
ok(scene.targetBend(20, { type: 'turn', angle: 135 }, 'steps') === 135, 'sharp');
const sm = scene.targetBend(165, right, 'smooth');
ok(sm > 25 && sm < 35, 'smooth between the steps: ' + sm);
ok(scene.targetBend(50, { type: 'roundabout', exit: 270, angle: -90 }, 'steps') === 0, 'a roundabout draws its ring instead');
const b = new scene.Bender(90);
b.reset(0); b.step(90, 1000);
ok(b.step(90, 1500) === 45, 'the bend eases at 90°/s');
ok(scene.depth(400) > scene.depth(100) && scene.depth(0) === 6.5, 'the junction comes closer');

/* ---- complex junctions and roundabouts ---- */
const near = Object.assign({ dist: 40 }, mc);
ok(scene.chainOf(near, 200, 45) && scene.chainOf(near, 200, 45).gap === 80, 'two manoeuvres 80 m apart: drawn as one way');
ok(scene.chainOf(near, 50, 45) === null, 'not when the gap is over the setting');
ok(scene.chainOf({ type: 'turn', angle: 90 }, 200, 45) === null, 'no next: no chain');
const plain = scene.centerline({ type: 'turn', angle: 90 }, 90, 8), chained = scene.centerline(near, 90, 8, scene.chainOf(near, 200, 90));
const endH = (pts) => { const a = pts[pts.length - 2], b2 = pts[pts.length - 1]; return Math.round(Math.atan2(b2[0] - a[0], b2[1] - a[1]) * 180 / Math.PI); };
ok(endH(plain) === 90 && endH(chained) === 0, 'right then left ends heading straight on: ' + endH(chained));
const ex = scene.ringExits({ type: 'roundabout', exit: 270, exitNumber: 3 });
ok(ex.length === 3 && ex[2].take && ex[2].travel === 270 && ex[0].travel === 90 && ex[0].number === 1, 'roundabout: three exits up to the third, the third taken');
ok(scene.ringExits({ type: 'roundabout', exit: 90, exitNumber: 0 }).length === 1, 'no number: only the exit to take');
// the badge: the picture has the colour's disc with the number where the exit is
const rb = { type: 'roundabout', exit: 90, exitNumber: 1, angle: 90 };
const off = picture({ m: rb, dist: 40, bend: 0 }, { style: 'minimal', complex: 'off' }), on = picture({ m: rb, dist: 40, bend: 0 }, { style: 'minimal' });
const litOf = (cv) => { let k = 0; for (let i = 0; i < cv.d.length; i += 4) if (cv.d[i + 1] > 100) k++; return k; };
ok(litOf(on) > litOf(off) + 1000, 'automatic draws the ring, the exits and the badge (' + litOf(on) + ' vs ' + litOf(off) + ')');

/* ---- every style and manoeuvre draws, inside the picture ---- */
for (const style of scene.STYLES) {
    for (const c of CASES) {
        for (const d of [450, 120, 20]) {
            const cv = picture({ m: Object.assign({ dist: d }, c.m), dist: d, bend: scene.targetBend(d, c.m, 'steps'), phase: 0.5 }, { style, color: 'cyan' });
            let lit = 0;
            for (let i = 0; i < cv.d.length; i += 4) if (cv.d[i] + cv.d[i + 1] + cv.d[i + 2] > 60) lit++;
            ok(lit > 400, style + ' / ' + c.name + ' / ' + d + ' m draws (' + lit + ')');
        }
    }
}
ok(fmtDist(1234) === '1,2 км' && fmtDist(87) === '85 м' && fmtDist(342) === '340 м', 'distance text');

/* ---- the test mode ---- */
const demo = new Demo().start(0, 0);
ok(demo.at(0).dist === 500 && Math.round(demo.at(7000).dist) === 250 && demo.at(15000).dist === 0, 'test run: 500 m in 14 s');
ok(demo.at(16100) === null && !demo.active, 'test run ends');
const all = new Demo().start('all', 0);
ok(all.at(16 * 1000 * 3 + 1000).index === 3, 'all: one case after another');

/* ---- the source: the box's distance runs down with the speed ---- */
const log = { info() {}, warn() {} };
const g = new Guidance(null, log, [], os.tmpdir());
g.set(decode.first(r1.events), 'test');
const d0 = g.now(0).dist;
g.anchor.t -= 2000;
ok(d0 === 300 && Math.round(g.now(36).dist) === 280, 'dead reckoning between values: ' + g.now(36).dist);
g.set(null, 'test');
ok(g.now(0) !== null, 'an empty box for a moment keeps the turn');

console.log('hud_turn unit: ' + n + ' checks passed');
