'use strict';
/** HUD Turn: Android Auto's manoeuvre from the unit's log lines (aa.js) and the rules (rules.js). node test/hud_turn/aa_test.js */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const aa = require('../../apps/hud_turn/aa');
const { RulesSource, BUILT_IN, valid } = require('../../apps/hud_turn/rules');

let n = 0;
const ok = (c, msg) => { assert(c, msg); n++; };
const L = (t, rules) => aa.fromLine('dlt AAPD/CIEV', t, rules);

// key = value, any spelling
let o = L('OnNavigationNextTurn: event=TURN turnSide=RIGHT road="вул. Наукова" turnAngle=90');
ok(o.kind === 'turn' && o.side === 1 && o.road === 'вул. Наукова' && o.angle === 90, JSON.stringify(o));
o = L('next_turn { event: SHARP_TURN, turn_side: LEFT }');
ok(o.kind === 'sharp' && o.side === -1, JSON.stringify(o));
o = L('distanceMeters = 210, timeToTurnSeconds = 15, displayDistanceE3 = 200000, displayDistanceUnit = METERS');
ok(o.dist === 210 && o.time === 15 && !o.kind, JSON.stringify(o));
o = L('display_distance_e3=1500 display_distance_unit=KILOMETERS_P1');
ok(o.dist === 1500, 'km from e3: ' + JSON.stringify(o));
ok(L('carDistanceToFinalDestination: 5000') === null, 'the distance to the destination is not the turn\'s');
ok(L('stepsSize = 12 , destinationsAddressSize = 1') === null, 'a count is no manoeuvre');
// bare words with a library's prefix (the newer NavigationState)
o = L('step[0] maneuver: CINEMO_ANDROIDAUTO_MANEUVER_TYPE_TURN_NORMAL_LEFT cue=Окружна');
ok(o.kind === 'turn' && o.side === -1 && o.road === 'Окружна', JSON.stringify(o));
o = L('type=ROUNDABOUT_ENTER_AND_EXIT_CCW_WITH_ANGLE angle=270');
ok(o.kind === 'roundabout' && o.dir === 'ccw' && o.angle === 270, JSON.stringify(o));
ok(L('maneuver KEEP_RIGHT').kind === 'keep' && L('U_TURN_LEFT').kind === 'uturn' && L('event=DESTINATION').kind === 'arrive' && L('event=STRAIGHT').kind === 'straight', 'more kinds');
ok(L('onNewNavigationStatus(CINEMO_ANDROIDAUTO_NAVIGATION_STATUS_ACTIVE)') === null, 'a status word is no manoeuvre');

// the shape the arrow takes
ok(aa.maneuver({ kind: 'turn', side: 1 }).angle === 90 && aa.maneuver({ kind: 'turn', side: -1, angle: 60 }).angle === -60, 'turn angles');
ok(aa.maneuver({ kind: 'slight', side: 1 }).angle === 40 && aa.maneuver({ kind: 'sharp', side: -1 }).angle === -135 && aa.maneuver({ kind: 'keep', side: 1 }).type === 'fork', 'slight / sharp / keep');
// AA measures the roundabout exit along the way round: right-hand traffic (CCW) goes right first
ok(aa.ringExit({ angle: 90 }) === 90 && aa.ringExit({ angle: 180 }) === 360 && aa.ringExit({ angle: 270 }) === 270 && aa.ringExit({ exit: 2 }) === 360, 'roundabout exits');
let m = aa.maneuver({ kind: 'roundabout', angle: 270, exit: 3 });
ok(m.type === 'roundabout' && m.exit === 270 && m.angle === -90 && m.exitNumber === 3, JSON.stringify(m));
ok(aa.maneuver({ kind: 'turn', side: 1, dist: 1530 }).distText === '1,5 км' && aa.maneuver({ kind: 'turn', side: 1, dist: 210 }).distText === '210 м', 'distance text');

// kind and distance in different lines; a new kind starts over; stale after a while
let now = 1000;
const A = new aa.Assembler({ now: () => now, staleMs: 90000 });
ok(A.add('AAPD/CIEV', 'distanceMeters=500') === null, 'a distance alone draws nothing');
A.add('AAPD/CIEV', 'event=TURN turnSide=LEFT road=Окружна');
m = A.add('AAPD/CIEV', 'distanceMeters=550');
ok(m && m.type === 'turn' && m.angle === -90 && m.dist === 550 && m.road === 'Окружна', JSON.stringify(m));
m = A.add('AAPD/CIEV', 'event=TURN turnSide=RIGHT road=Київська');
ok(m.angle === 90 && m.dist === null, 'the next turn forgets the last distance: ' + JSON.stringify(m));
now += 100000;
ok(A.get() === null, 'stale');

// the rules' own patterns come first; a reset clears
const rules = [{ src: 'AAPD/CIEV', re: 'NT (\\w+) (\\w+) (\\d+)m', fields: { type: 1, side: 2, dist: 3 } }, { src: 'AAPD/*', re: 'guidance stopped', reset: true }];
o = L('NT TURN RIGHT 300m', rules);
ok(o.kind === 'turn' && o.side === 1 && o.dist === 300, JSON.stringify(o));
ok(L('guidance stopped', rules).reset === true && L('NT TURN RIGHT 300m', [{ src: 'HMI/NAVI', re: 'x' }]).kind === 'turn', 'reset, and rules of another source left out');

// rules.js: the copy here, the kept one, the repository's newer one
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hud-rules-'));
const repo = JSON.parse(fs.readFileSync(path.join(__dirname, '../../data/hud_turn/rules.json'), 'utf8'));
ok(valid(repo) && valid(BUILT_IN) && repo.version >= BUILT_IN.version, 'the repository\'s rules are rules, not older than the app\'s');
const later = Object.assign({}, BUILT_IN, { version: BUILT_IN.version + 5 });
const rs = new RulesSource({ dir, log: { info() {} }, get: () => Promise.resolve(Buffer.from(JSON.stringify(later))) });
let got = null;
rs.on('rules', (r, from) => { got = from; });
rs.fetch().then(() => {
    ok(got === 'github' && rs.rules.version === later.version && fs.existsSync(path.join(dir, 'rules.json')), 'a newer file from GitHub wins and is kept');
    ok(new RulesSource({ dir }).from === 'saved', 'kept for the next start');
    const bad = new RulesSource({ dir, get: () => Promise.reject(new Error('no internet')) });
    return bad.fetch().then(() => ok(bad.error === 'no internet' && bad.rules.version === later.version, 'no internet: the kept rules stay'));
}).then(() => console.log('hud_turn aa: ' + n + ' checks passed'));
