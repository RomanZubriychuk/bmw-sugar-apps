'use strict';
/** HUD Turn: node test/hud_turn/unit.js */
const assert = require('assert');
const path = require('path');
const os = require('os');
const decode = require('../../apps/hud_turn/decode');
const scene = require('../../apps/hud_turn/scene');
const { picture, fmtDist } = require('../../apps/hud_turn/picture');
const { Demo, CASES } = require('../../apps/hud_turn/demo');
const { Guidance, rankViews, callArgs, strings, wantOf } = require('../../apps/hud_turn/guidance');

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

/* ---- 0.3.0: the GPU arrow, the HUD's size, exact angles, the road tiles' updater ---- */
const gpu = require('../../apps/hud_turn/gpu');
const { hudSize } = require('../../apps/hud_turn/hud');
const { cellsAround, RoadsUpdater } = require('../../apps/hud_turn/roads_update');
const EventEmitter = require('events');
{
    const way = (m, d, b) => scene.wayOf({ m, dist: d, bend: b }, {});
    const r = gpu.shape(way({ type: 'turn', angle: 90 }, 40, 90), 'ribbon'), l = gpu.shape(way({ type: 'turn', angle: -90 }, 40, -90), 'solid');
    ok(r.path.length === gpu.N * 4 && r.head[2] > 0.9 && l.head[2] < -0.9, 'GPU way: N points, the head right / left');
    ok(r.path[0] === 0 && r.path[2] === 0 && r.band[1] === 0 && l.band[1] > 0.4, 'the band starts ahead of the car; only the raised arrow has height');
    ok(r.glow[0] > r.hsize[0] && l.glow[0] === 0, 'a glow only for the band');
    const sp = r.path.filter((x, i) => i % 4 === 3);
    ok(sp.every((x, i) => !i || x >= sp[i - 1]) && Math.abs(sp[sp.length - 1] - r.band[3]) < 0.02, 'metres along, rising to the length');
    const b = gpu.bandGeometry(), h = gpu.headGeometry();
    ok(b.positions.length === gpu.N * 18 && b.indices.every((i) => i < gpu.N * 6) && h.indices.length === 21, 'static geometry');
    ok(/u_path\[96\]/.test(gpu.BAND_VS) && !/u_band/.test(gpu.FS), 'shaders: the way as an array; no uniform shared by both stages');
    ok(gpu.shape(way({ type: 'turn', angle: 70, precise: 70 }, 0, 70), 'ribbon').head[2] < r.head[2] + 0.01, 'an exact 70° turn');
    // a service that refuses the mesh: the arrow goes back to the CPU
    const cr = new EventEmitter(), sent = [];
    Object.assign(cr, { mesh: () => 7, part: (...a) => sent.push(['part'].concat(a)), geometry: () => true, uniform: (...a) => sent.push(['uniform'].concat(a)), animate: () => 1, set: (...a) => sent.push(['set'].concat(a)) });
    const ga = new gpu.GpuArrow(cr);
    ga.place({ x: 80, y: 40, w: 640, h: 280 });
    ga.show({ m: { type: 'turn', angle: 90 }, dist: 100, bend: 35 }, { style: 'ribbon' });
    const n1 = sent.length;
    ga.show({ m: { type: 'turn', angle: 90 }, dist: 100, bend: 35 }, { style: 'ribbon' });
    ok(sent.filter((x) => x[0] === 'part').length === 4 && sent.length === n1, 'four parts; nothing sent again when nothing changed');
    cr.emit('refused', 'part', 7, 'no shaders');
    ok(ga.failed && /part/.test(ga.failed), 'refused: failed, so hud.js draws on the CPU');
}
/* ---- 0.4.0: the tilt, chevrons without a head and their size, the distance on the right ---- */
{
    const at = (t) => { scene.setTilt(t); return [scene.project(0, scene.ARROW.z0)[1], scene.project(0, 14 + 5.5)[1], scene.project(2, 10)[0] - scene.project(0, 10)[0]]; };
    const a42 = at(42), a20 = at(20);
    ok(Math.abs(a42[0] - a20[0]) < 0.5 && Math.abs(a42[1] - a20[1]) < 0.5, 'any tilt: the way from the bottom edge to near the top');
    ok(a20[2] > a42[2] * 1.3 && scene.CAM.h < 7, 'a lower tilt: the camera lower, the road seen along it (wider across) ' + a20[2].toFixed(1) + ' / ' + a42[2].toFixed(1));
    scene.setTilt(42);
    const g = gpu.chevronGeometry();
    ok(g.positions.length === gpu.MAXC * 18 && g.indices.length === gpu.MAXC * 12, 'GPU chevrons: their own V shapes');
    const way = scene.wayOf({ m: { type: 'turn', angle: 90 }, dist: 40, bend: 90 }, {});
    const sc = gpu.shape(way, 'chevrons', 1.6), sr = gpu.shape(way, 'ribbon');
    ok(sc.hsize[0] === 0 && sc.band[3] > sr.band[3] && sc.k === 1.6, 'chevrons: no head, the way to its end, the size');
    const fills = [];
    const rec = { fill: (p, c) => fills.push(p), stroke() {}, line() {}, circle() {}, roundRect() {}, fillRect() {}, text() { return 0; }, textWidth() { return 10; } };
    scene.draw(rec, { m: { type: 'turn', angle: 90 }, dist: 40, bend: 90 }, { style: 'chevrons' });
    ok(fills.every((p) => p.length === 6), 'CPU chevrons: only chevrons, no head (' + fills.length + ')');
    const big = [];
    scene.draw(Object.assign({}, rec, { fill: (p) => big.push(p) }), { m: { type: 'turn', angle: 90 }, dist: 40, bend: 90 }, { style: 'chevrons', chevronSize: 1.6 });
    ok(big.length < fills.length, 'bigger chevrons: fewer of them');
    const texts = [];
    const { drawPicture } = require('../../apps/hud_turn/picture');
    drawPicture(Object.assign({}, rec, { text: (s, x) => { texts.push([s, x]); return 0; } }), { m: { type: 'turn', angle: 90, road: 'X' }, dist: 120, bend: 25 }, {});
    ok(texts.some((t) => t[0] === '120 м' && t[1] > 500), 'the distance on the right by default');
    texts.length = 0;
    drawPicture(Object.assign({}, rec, { text: (s, x) => { texts.push([s, x]); return 0; } }), { m: { type: 'turn', angle: 90, road: 'X' }, dist: 120, bend: 25 }, { textSide: 'left' });
    ok(texts.some((t) => t[0] === '120 м' && t[1] < 100), 'or on the left');
    texts.length = 0;
    scene.setTilt(28, scene.BELOW);
    const yStart = scene.project(0, scene.ARROW.z0)[1];
    drawPicture(Object.assign({}, rec, { text: (s, x, y) => { texts.push([s, x, y]); return 0; } }), { m: { type: 'turn', angle: 90, road: 'X' }, dist: 120, bend: 25 }, { textSide: 'below' });
    ok(texts.some((t) => t[0] === '120 м' && t[1] > 200 && t[1] < 320 && t[2] > yStart) && yStart <= scene.SIZE[1] - scene.BELOW + 0.5, 'or under the arrow, the arrow lifted above it');
    scene.setTilt(42, 8);
    // the chevrons' phase goes with the view
    const cr2 = new EventEmitter(), us = [];
    Object.assign(cr2, { mesh: () => 3, part() {}, geometry: () => true, animate: () => 1, set() {}, uniform: (r, name, v) => us.push([name, v[0]]) });
    const g2 = new gpu.GpuArrow(cr2);
    g2.place({ x: 0, y: 0, w: 640, h: 280 });
    g2.show({ m: { type: 'turn', angle: 0 }, dist: 300, bend: 0, phase: 0.2 }, { style: 'chevrons' });
    g2.show({ m: { type: 'turn', angle: 0 }, dist: 300, bend: 0, phase: 0.45 }, { style: 'chevrons' });
    ok(us.filter((u) => u[0] === 'u_phase').map((u) => u[1]).join() === '0.2,0.45', 'chevrons on a straight way move: u_phase each tick');
}
ok(scene.pulseAt('off', 3, 0.5) === 1 && Math.abs(scene.pulseAt('wave', 0, 0) - 1) < 1e-9 && scene.pulseAt('wave', 0, 0.5) < 0.4
    && scene.pulseAt('blink', 1 / 3, 0) < 0.4 && scene.pulseAt('blink', 1 / 3, 0.9) === scene.pulseAt('blink', 1 / 3, 0.1), 'chevron pulse: a wave along, or all blinking');
{
    const cr3 = new EventEmitter(), u3 = [];
    Object.assign(cr3, { mesh: () => 3, part() {}, geometry: () => true, animate: () => 1, set() {}, uniform: (r, name, v) => u3.push([name, v]) });
    const g3 = new gpu.GpuArrow(cr3);
    g3.place({ x: 0, y: 0, w: 640, h: 280 });
    g3.show({ m: { type: 'turn', angle: 0 }, dist: 300, bend: 0, phase: 0.2, time: 12.34 }, { style: 'chevrons', pulse: 'wave' });
    const pu = u3.filter((u) => u[0] === 'u_pulse')[0];
    ok(pu && pu[1][0] === 1 && pu[1][1] === 12.34 && /u_pulse/.test(gpu.CHEV_VS), 'GPU: the pulse mode and time to the chevrons');
}
ok(hudSize('map:1088x480,panel:1920x720,hud:480x240').w === 480 && hudSize('map:1x1') === null, 'the HUD size from the hello');
{
    const { Hud } = require('../../apps/hud_turn/hud');
    const hh = Object.create(Hud.prototype);
    hh.opts = () => ({ size: 100 });
    hh.size = { w: 480, h: 240 };
    const rr = hh._rect();
    hh.size = { w: 800, h: 480 };
    const big = hh._rect();
    ok(rr.w <= 480 && rr.h <= 240 && Math.abs(rr.w / rr.h - 640 / 280) < 0.02 && big.w === 640, 'F series HUD 480x240: fits, not squeezed ' + JSON.stringify(rr));
}
ok(cellsAround(49.98, 24.5, 25)[0] === '49_24' && cellsAround(49.98, 24.5, 25).indexOf('50_24') > 0, 'cells within 25 km');
(async () => {
    const dir = require('fs').mkdtempSync(path.join(os.tmpdir(), 'hud-roads-u-')), crypto = require('crypto');
    const data = Buffer.from('cell'), sha = crypto.createHash('sha256').update(data).digest('hex');
    const got = [], cells = [];
    const idx = { cells: { '49_24': { file: 'r49_24.bin', sha256: sha }, '10_10': { file: 'r10_10.bin', sha256: sha } } };
    const u = new RoadsUpdater({ dir, url: 'https://x/roads', fix: () => ({ lat: 49.5, lon: 24.5 }), onCell: (k) => cells.push(k),
        get: async (url) => { got.push(url); return /index/.test(url) ? Buffer.from(JSON.stringify(idx)) : data; } });
    await u.tick();
    await u.tick();
    ok(got.join() === 'https://x/roads/index.json,https://x/roads/r49_24.bin' && cells.join() === '49_24' && u.state.have.join() === '49_24', 'updater: the index, then only the cell here, once ' + got);
    const bad = new RoadsUpdater({ dir: dir + '2', url: 'https://x/roads', fix: () => ({ lat: 49.5, lon: 24.5 }), get: async (url) => (/index/.test(url) ? Buffer.from(JSON.stringify(idx)) : Buffer.from('evil')) });
    await bad.tick();
    ok(/checksum/.test(bad.state.error) && !bad.state.have.length, 'a wrong checksum is not kept');
    /* ---- 0.5.0: the route box read by a call (getViewContent), cycling the registered views ---- */
    ok(rankViews(['CID.Map', 'IC.RB.Main', 'HUD.X']).join() === 'IC.RB.Main,CID.Map,HUD.X', 'views: the cluster\'s route box first');
    ok(JSON.stringify(callArgs({ in: [{ name: 'viewName', type: 'string' }, { name: 'n', type: 'int' }] }, 'IC.RB.Main')) === '{"viewName":"IC.RB.Main","n":0}', 'a call\'s arguments from the catalog');
    ok(strings([{ a: 'IC.RB.Main' }, 'HUD.Main', 3]).join() === 'IC.RB.Main,HUD.Main', 'the strings in a value');
    {
        const asked = [], subs = {};
        const sig = {
            watch: async (iface, inst, h) => { Object.assign(subs, h); return { available: true }; },
            proxy: async () => ({ fake: 1 }),
            call: async (p, m, a) => {
                asked.push(m + ':' + a.viewName);
                if (m !== 'getViewContent') throw new Error('not that one');
                if (a.viewName !== 'IC.RB.Main') return { content: [] };
                return { content: payload('IC.RB.Main', [event(2, '300', 4, 'Horodotska', 5)]) };
            },
        };
        const IF = 'x.GuidanceEventList';
        const gc = new Guidance(sig, log, [{ iface: IF, inst: 'IC', name: 'registeredViews', role: 'list', kind: 'field' }], os.tmpdir())
            .start().startCalls({ iface: IF, inst: 'IC', methods: {
                getViewConfig: { in: [{ name: 'viewName', type: 'string' }], out: [] },
                getViewContent: { in: [{ name: 'viewName', type: 'string' }], out: [] } } });
        await new Promise((r) => setTimeout(r, 50));
        subs.registeredViews(['HUD.Main', 'CID.Map', 'IC.RB.Main']);
        for (let i = 0; i < 40 && !gc.m; i++) await new Promise((r) => setTimeout(r, 100));
        clearTimeout(gc.callTimer);
        gc.callTimer = { unref() {} };
        const st = gc.status().find((c) => /getViewContent/.test(c.name));
        ok(gc.m && gc.m.type === 'turn' && gc.m.dist === 300 && /getViewContent/.test(gc.m.src), 'a turn read by getViewContent: ' + JSON.stringify(gc.m && gc.m.type) + ' ' + asked.slice(0, 4));
        ok(asked[0] === 'getViewContent:IC.RB.Main' && st.hits > 0 && st.view === 'IC.RB.Main' && /viewName:string/.test(st.sig), 'the content call first, the route box view; on the page with its view and arguments');
    }
    /* ---- 0.5.1: arguments from the catalog's skeleton, fixed from the unit's errors ---- */
    ok(JSON.stringify(wantOf('IC.RB.Main: viewId: Not an array')) === '{"path":"viewId","want":"array"}', 'the error names what it wants');
    ok(JSON.stringify(callArgs({ in: [{ name: 'viewConfigs', type: 'Cfg[]', value: [{ viewId: '$VIEW', w: 0 }] }] }, 'CID.WidgetRB.Big')) === '{"viewConfigs":[{"viewId":"CID.WidgetRB.Big","w":0}]}', 'a skeleton gets the view');
    ok(JSON.stringify(callArgs({ in: [{ name: 'viewId', type: 'utf8d', value: '$VIEW' }] }, 'V', [{ path: 'viewId', want: 'array' }])) === '{"viewId":["V"]}', 'an argument made an array');
    ok(JSON.stringify(callArgs({ in: [{ name: 'c', type: 's', value: [{}] }] }, 'V', [{ path: 'c[0].viewId', want: 'string' }])) === '{"c":[{"viewId":"V"}]}', 'a member set by its path');
    {
        const sent = [];
        const sig = {
            watch: async () => ({ available: true }), proxy: async () => ({}),
            call: async (p, m, a) => {
                sent.push(JSON.stringify(a));
                if (!Array.isArray(a.viewId)) throw new Error('viewId: Not an array');
                return { content: payload('IC.RB.Main', [event(2, '200', 4, 'Naukova', 5)]) };
            },
        };
        const gc = new Guidance(sig, log, [], os.tmpdir()).startCalls({ iface: 'x.GuidanceEventList', inst: 'IC', methods: {
            getViewContent: { in: [{ name: 'viewId', type: 'utf8d', value: '$VIEW' }], out: [] } } });
        for (let i = 0; i < 40 && !gc.m; i++) await new Promise((r) => setTimeout(r, 100));
        clearTimeout(gc.callTimer);
        ok(gc.m && gc.m.dist === 200 && sent[0] === '{"viewId":"IC.RB.Main"}' && sent[1] === '{"viewId":["IC.RB.Main"]}', 'retried as an array after "Not an array": ' + sent.slice(0, 3));
    }
    /* ---- 0.7.0: the phone's navigation notification ---- */
    {
        const ph = require('../../apps/hud_turn/phone');
        const f = (a, b) => ph.fromNotification({ 'android.title': a, 'android.text': b }, 'x');
        const k = (m) => m && [m.type, m.angle, m.dist, m.road].join('|');
        ok(k(f('200 m', 'Поверніть праворуч на вул. Наукова')) === 'turn|90|200|вул. Наукова', 'uk: turn right');
        ok(k(f('1,2 км', 'На кільці виїжджайте на 2-й з’їзд на вул. Городоцька')) === 'roundabout|0|1200|вул. Городоцька', 'uk: roundabout, 2nd exit');
        ok(k(f('Turn left', 'in 300 m onto Main St')) === 'turn|-90|300|Main St', 'en (Waze): turn left, the road from the other line');
        ok(k(f('50 m', 'Slight right toward A4')) === 'turn|40|50|A4' && k(f('80 м', 'Різко ліворуч')) === 'turn|-135|80|', 'slight / sharp');
        ok(k(f('400 м', 'Розверніться')) === 'uturn|-180|400|' && k(f('600 м', 'Тримайтеся правіше')) === 'fork|20|600|', 'u-turn, keep right');
        ok(k(f('150 m', 'At the roundabout, take the 3rd exit onto X')) === 'roundabout|-90|150|X' && k(f('0.5 mi', 'Поверните налево')) === 'turn|-90|805|', 'roundabout 3rd exit; miles, ru');
        ok(f('Navigating', '') === null, 'no turn: nothing');
    }
    /* ---- 0.12.0: the arrow along the real road (m.path from the map) and the road ahead between turns ---- */
    {
        const { road, caseAt } = require('../../apps/hud_turn/demo');
        scene.setTilt(28);
        const lenOf = (pts) => pts.reduce((s, p, i) => s + (i ? Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);
        const dirAt = (pts, back) => { const a = pts[pts.length - 1 - back], b = pts[pts.length - 1]; return Math.atan2(b[0] - a[0], b[1] - a[1]) * 180 / Math.PI; };
        const inside = (pts) => pts.every((p) => Math.abs(scene.project(p[0], p[1])[0] - scene.CAM.cx) <= scene.SIZE[0] / 2 - 23);
        // a straight road: the same arrow as with no map
        const P0 = road([['s', 200]]);
        const plain = scene.wayOf({ m: { type: 'turn', angle: 90 }, dist: 120, bend: 25 }, {});
        const w0 = scene.wayInfo({ m: { type: 'turn', angle: 90, path: P0 }, dist: 120, bend: 25, advance: 80 }, {});
        const lp = plain[plain.length - 1], lr = w0.pts[w0.pts.length - 1];
        ok(w0.real && Math.hypot(lp[0] - lr[0], lp[1] - lr[1]) < 0.05, 'a straight road: the same arrow as without the map ' + lr.map((v) => v.toFixed(2)));
        // a bend right of 45° before the junction: the junction to the right, the turn on from there
        const P1 = road([['s', 50], ['a', 45, 60], ['s', 100]]);
        const w1 = scene.wayInfo({ m: { type: 'turn', angle: 90, path: P1 }, dist: P1.len, bend: 25 }, {});
        const e1 = w1.approach[w1.approach.length - 1];
        ok(e1[0] > 2 && w1.pts[w1.pts.length - 1][0] > e1[0] + 1, 'the arrow bends right with the road; the turn goes on from the junction ' + e1.map((v) => v.toFixed(2)));
        ok(Math.abs(lenOf(w1.approach) - (scene.depth(P1.len) - scene.ARROW.z0)) < 0.3, 'the way to the junction as long as a straight one: ' + lenOf(w1.approach).toFixed(2));
        ok(Math.abs(dirAt(w1.approach, 2) - 45) < 6, 'into the junction at the road\'s 45°: ' + dirAt(w1.approach, 2).toFixed(1));
        const P2 = road([['s', 50], ['a', -45, 60], ['s', 100]]);
        const e2 = scene.wayInfo({ m: { type: 'turn', angle: 90, path: P2 }, dist: P2.len, bend: 25 }, {}).approach;
        ok(e2[e2.length - 1][0] < -2, 'a left bend: to the left');
        // the car has gone on (advance): past the bend, straight up the picture to the junction
        const w3 = scene.wayInfo({ m: { type: 'turn', angle: 90, path: P1 }, dist: 60, bend: 45, advance: P1.len - 60 }, {});
        ok(Math.abs(w3.approach[w3.approach.length - 1][0]) < 0.1 && Math.abs(w3.approach[w3.approach.length - 1][1] - scene.depth(60)) < 0.05, 'past the bend: straight on to the junction at depth(60)');
        ok(!scene.wayInfo({ m: { type: 'turn', angle: 90, path: P1 }, dist: 60, bend: 45 }, { shape: false }).real, 'the setting off: the plain way');
        // the street taken, from the map: at full bend its own direction, half bent half of it
        const P5 = road([['s', 100]], [70, 16]);
        const w5 = scene.wayOf({ m: { type: 'turn', angle: 90, precise: 70, path: P5 }, dist: 100, bend: 70, advance: 0 }, {});
        const w6 = scene.wayOf({ m: { type: 'turn', angle: 90, precise: 70, path: P5 }, dist: 100, bend: 35, advance: 0 }, {});
        ok(Math.abs(dirAt(w5, 3) - 70) < 3 && Math.abs(dirAt(w6, 3) - 35) < 3, 'the street taken at its 70°, half bent 35°: ' + dirAt(w5, 3).toFixed(1) + ', ' + dirAt(w6, 3).toFixed(1));
        // far away a road turning hard: squeezed sideways into the picture
        const P7 = road([['s', 100], ['a', 90, 30], ['s', 300]]);
        const w7 = scene.wayInfo({ m: { type: 'turn', angle: 90, path: P7 }, dist: P7.len, bend: 0 }, {});
        ok(w7.squeeze < 1 && inside(w7.pts), 'a far hard bend squeezed into the picture: ' + w7.squeeze.toFixed(2));
        // the road ahead with no manoeuvre: the road alone, its look metres
        const ac = CASES.filter((c) => c.look)[0], am = caseAt(ac, null, 0.5);
        const wa = scene.wayInfo({ m: am, dist: null, bend: 0, advance: am.advance }, {});
        ok(am.type === 'ahead' && wa.real && wa.pts.length === wa.approach.length && Math.abs(lenOf(wa.pts) - (scene.depth(ac.look) - scene.ARROW.z0)) < 0.4, 'the road ahead: the road alone, ' + ac.look + ' m of it');
        ok(scene.targetBend(100, am, 'steps') === 0 && scene.finalAngle(am) === 0, 'no bend of its own');
        const dm = new Demo().start(CASES.indexOf(ac), 0).at(3000);
        ok(dm.m.type === 'ahead' && dm.m.dist === null && dm.m.path && dm.m.advance > 0, 'the test mode has it');
        // every style draws along the road; the ring, the fork and the 3D street turned to the road's direction
        const rc = CASES.filter((c) => c.road && !c.look)[0];
        ['ribbon', 'chevrons', 'solid', 'street', 'minimal'].forEach((st) => {
            const m = caseAt(rc, 200), cv = picture({ m, dist: 200, bend: 25, advance: m.advance }, { style: st, text: false });
            let lit = 0;
            for (let i = 0; i < cv.d.length; i += 4) if (cv.d[i] + cv.d[i + 1] + cv.d[i + 2] > 60) lit++;
            ok(lit > 800, st + ' along the road: ' + lit + ' px');
        });
        const draws = [];
        const rec = { fill: (p) => draws.push(p), stroke: (p) => draws.push(p), line() {}, circle() {}, roundRect() {}, fillRect() {}, text() { return 0; }, textWidth() { return 10; } };
        [{ type: 'roundabout', angle: -90, exit: 270, exitNumber: 3 }, { type: 'fork', angle: 20 }, { type: 'arrive', side: 'right' }, { type: 'turn', angle: 90, next: { type: 'turn', angle: -90, gap: 80 } }].forEach((mm) => {
            const m = Object.assign({ path: P1 }, mm);
            scene.draw(rec, { m, dist: 80, bend: scene.targetBend(80, m, 'steps'), advance: P1.len - 80 }, { style: 'street' });
        });
        ok(draws.length > 20 && draws.every((p) => p.every((q) => isFinite(q[0]) && isFinite(q[1]))), 'ring, fork, arrival, two turns along the road: drawn (' + draws.length + ')');
        // the GPU takes the same way
        const gm = caseAt(rc, 150), gs = gpu.shape(scene.wayOf({ m: gm, dist: 150, bend: 35, advance: gm.advance }, {}), 'chevrons', 1);
        ok(gs.path.length === gpu.N * 4 && gs.path.every((x) => isFinite(x)) && gs.band[3] > 5, 'GPU: the road\'s way, ' + gs.band[3] + ' units');
        // roadpath: resample / smooth / bendAhead
        const RP = require('../../apps/hud_turn/roadpath');
        const rs = RP.resample([[0, 0], [0, 10], [10, 10]], 2, 15);
        ok(rs.length === 9 && Math.abs(rs[8][0] - 5) < 1e-9 && rs[8][1] === 10, 'resample every 2 m up to 15 m: ' + JSON.stringify(rs[8]));
        const sm = RP.smooth([[0, 0], [0, 1], [5, 1], [5, 2]], 1);
        ok(sm[0][0] === 0 && sm[3][0] === 5 && sm[1][0] > 0, 'smooth: the ends stay');
        ok(Math.abs(RP.bendAhead(RP.make(P1.pts), 0, 300).deg - 45) < 2, 'bendAhead: 45°');
        scene.setTilt(42);
    }
    /* ---- 0.12.1: the disk the app declares (the app manager refuses an update over it: 0.12.0 was 25 MB, over 20 MiB) ---- */
    {
        const fs = require('fs');
        const spec = JSON.parse(fs.readFileSync(path.join(__dirname, '../../apps/hud_turn/app.json'), 'utf8'));
        const size = (d) => fs.readdirSync(d).reduce((s, f) => { const p = path.join(d, f), st = fs.statSync(p); return s + (st.isDirectory() ? size(p) : st.size); }, 0);
        const app = size(path.join(__dirname, '../../apps/hud_turn')), kit = size(path.join(__dirname, '../../kit/runtime'));
        // the app, the kit, and room for the downloaded road cells, logs and samples
        ok(spec.maxDiskUsage >= app + kit + 40 * 1048576, 'maxDiskUsage ' + (spec.maxDiskUsage / 1048576) + ' MiB holds the app (' + (app / 1048576).toFixed(1) + ' MiB), the kit and 40 MiB of data');
    }
    console.log('hud_turn unit: ' + n + ' checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
