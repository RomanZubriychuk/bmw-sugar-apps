'use strict';
/** Reads the made-up tiles of roads_test.py: node test/hud_turn/roads_check.js <dir> <lat> <lon> */
const assert = require('assert');
const roads = require('../../apps/hud_turn/roads');

const dir = process.argv[2], LAT = Number(process.argv[3]), LON = Number(process.argv[4]);
const KY = 111195.0, KX = KY * Math.cos(LAT * Math.PI / 180);
const ll = (x, y) => ({ lat: LAT + y / KY, lon: LON + x / KX });
let n = 0;
const ok = (c, m) => { assert(c, m); n++; };
const pack = process.argv[5];
const map = new roads.RoadMap(dir, null, pack);
if (pack) ok(map.builtin && map.builtin.count === 1 && map.builtin.info.region === 'Test' && map.builtin.info.cells['49_24'], 'the built-in pack: ' + JSON.stringify(map.builtin && map.builtin.info.bbox));

ok(map.near(LAT, LON, 100).length >= 3, 'ways near the junction');
ok(!map.near(LAT, LON, 2000).some((w) => w.name === 'Private'), 'no private road');
// the car 150 m south of the junction, heading north
const m = map.match(ll(1.5, -150), 0);
ok(m && m.way.name === 'Main St' && Math.abs(m.d - 1.5) < 0.5 && Math.abs(m.bearing) < 1, 'on Main St, heading north ' + JSON.stringify(m && { n: m.way.name, d: m.d, b: m.bearing }));
const j = map.junctionAhead(m, 150, 0);
ok(j && Math.abs(j.along - 150) < 5, 'the junction 150 m ahead (' + (j && j.along) + ')');
const angles = j.branches.map((b) => Math.round(b.angle)).sort((a, b) => a - b);
ok(angles.length === 3 && Math.abs(angles[0] + 100) <= 2 && Math.abs(angles[1]) <= 2 && Math.abs(angles[2] - 70) <= 2, 'branches -100, 0, 70: ' + angles);
const right = roads.pickBranch(j, { type: 'turn', angle: 90 });
ok(right && right.name === 'East Ln' && Math.abs(right.angle - 70) <= 2, 'a right turn is East Ln at 70°');
const left = roads.pickBranch(j, { type: 'turn', angle: -90 });
ok(left && left.name === 'West Ln' && Math.abs(left.angle + 100) <= 2, 'a left turn is West Ln at -100°');
ok(roads.pickBranch(j, { type: 'turn', angle: 135 }) && roads.pickBranch(j, { type: 'turn', angle: 135 }).name === 'East Ln', 'a sharp right still finds East Ln');
// the roundabout: 270 m ahead of the junction's... the car 100 m north of the junction, the ring's south point 300 m on
const m2 = map.match(ll(0, 100), 0);
const r = map.junctionAhead(m2, 300, 0);
ok(r && r.ring, 'the roundabout ahead');
ok(r.ring.exits.length === 4 && Math.abs(r.ring.radius - 20) < 1.5, 'four exits, radius 20 m: ' + r.ring.exits.length + ', ' + r.ring.radius.toFixed(1));
const tr = r.ring.exits.map((e) => Math.round(e.travel));
// round anticlockwise from the south point (-90 in maths angle): east (100 bearing) first, then 30, -15, -90
ok(tr[0] > 60 && tr[0] < 110 && tr[3] > 250 && tr[3] < 290, 'exits in order round the ring: ' + tr);
const g = roads.localGeometry(r, 150, null, { type: 'roundabout', exitNumber: 2 });
ok(g.ring && g.ring.exits[1].take && Math.abs(g.ring.center[0]) < 1 && Math.abs(g.ring.center[1] - 20) < 1.5, 'ring in the junction frame: centre 20 m ahead ' + JSON.stringify(g.ring.center));
ok(g.streets.length >= 4, 'streets around the ring');
const g2 = roads.localGeometry(j, 120, right, { type: 'turn', angle: 90 });
const east = g2.streets.filter((s) => s.take)[0];
ok(east && east.pts[east.pts.length - 1][0] > 100, 'East Ln marked to take, to the right in the frame');

// osm.js: GPS fixes driving north up Main St, the route box says "right in 150 m"
const { Precise } = require('../../apps/hud_turn/osm');
const pr = new Precise(map);
[-190, -180, -170, -160, -150].forEach((y) => pr.update(ll(1.5, y)));
ok(Math.abs(((pr.heading + 180) % 360) - 180) < 2, 'heading north from the fixes: ' + pr.heading);
const ex = pr.resolve({ type: 'turn', angle: 90, dist: 150 });
ok(ex.precise === 70 && ex.road === 'East Ln' && ex.geo && ex.geo.streets.length >= 3, 'the turn made exact: 70° onto East Ln ' + JSON.stringify({ p: ex.precise, r: ex.road }));
const keep = pr.resolve({ type: 'turn', angle: 90, dist: 140, road: 'Given' });
ok(keep.precise === 70 && keep.road === 'Given', 'kept for the same turn, the box\'s road name wins');
const rr = new Precise(map);
[60, 70, 80, 90, 100].forEach((y) => rr.update(ll(0, y)));
const rex = rr.resolve({ type: 'roundabout', angle: 0, exit: 360, exitNumber: 2, dist: 300 });
ok(rex.ringExits && rex.ringExits.length === 4, 'a roundabout gets its real exits');
ok(new Precise(map).resolve({ type: 'turn', angle: 90, dist: 100 }).precise === undefined, 'no GPS: the manoeuvre as it was');
console.log('roads_check: ' + n + ' checks passed');
