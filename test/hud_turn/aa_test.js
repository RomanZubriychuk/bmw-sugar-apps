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

// aapd's own line for BMW's navigation (the car, 2026-12-14): the instruction's words and rawDistance in metres
const I = (d, m, dir) => 'GuidingDataHandler::onProjectedCurrentPosition:265: [T2784] Now calling updateEventsOnRoute() with event = [ Intersection { uid = 94 , description = ' + d
    + ' , formattedDistance = { rawDistance = ' + m + ' , distance = 0 , distanceUnit = METER } , travelTime = 0 , direction = ' + (dir || 'RIGHT') + ' , exitNumber = 0 } ]';
let x = aa.fromIntersection(I('Прямуйте на північ', 1));
ok(x && x.m && x.m.type === 'straight' && x.dist === 1 && x.description === 'Прямуйте на північ' && x.direction === 'RIGHT', JSON.stringify(x));
x = aa.fromIntersection(I('Поверніть праворуч на вул. Шевченка', 200));
ok(x.m.type === 'turn' && x.m.angle === 90 && x.m.dist === 200 && x.m.distText === '200 м' && x.m.road === 'вул. Шевченка' && x.m.src === 'aa', JSON.stringify(x.m));
x = aa.fromIntersection(I('Поверніть ліворуч і продовжуйте рух по вул. Окружна (знаки КИЇВ/АВТОСАЛОН MERCEDES-BENZ)', 550));
ok(x.m.angle === -90 && x.m.dist === 550, 'a left turn that goes on: ' + JSON.stringify(x.m));
x = aa.fromIntersection(I("На кільцевій розв'язці виберіть 3-й з'їзд на вул. Київська", 300));
ok(x.m.type === 'roundabout' && x.m.exit === 270, 'roundabout, 3rd exit: ' + JSON.stringify(x.m));
ok(aa.fromIntersection(I('Приєднайтеся до потоку по вул. Городоцька/M11', 2200)).m.type === 'straight' && aa.fromIntersection(I('Різко поверніть ліворуч', 90)).m.angle === -135
    && aa.fromIntersection(I('Turn right onto Main St', 90)).m.angle === 90, 'merge, sharp, English');
x = aa.fromIntersection(I('Щось невідоме', 50));
ok(x && x.m === null && x.dist === 50, 'unknown words: no manoeuvre');
ok(aa.fromIntersection('GuidingDataHandler::updateDestinationInfo:282: [ DestinationInfo { FormattedDistance= { rawDistance = 7771') === null
    && aa.fromLine('AAPD/CNAV', 'GuidingDataHandler::updateDestinationInfo:282: [ DestinationInfo { DistanceFromCurrentToFinalDestination= 7769 , FormattedDistance= { distance = 7 } }') === null,
    'the destination\'s distance is never the turn\'s');

// the app's line to the service: those lines go straight to the arrow, and other AAPD lines are left alone meanwhile
const { Tap } = require('../../apps/hud_turn/tap');
const tap = new Tap({ info() {}, warn() {} }, null, path.join(os.tmpdir(), 'none.sock'));
tap.rules = BUILT_IN;
let am = 'none';
tap.on('aa', (mm) => { am = mm; });
tap._line('dlt AAPD/CNAV', I('Поверніть ліворуч у напрямку до вул. Шевченка', 70));
ok(am && am.angle === -90 && am.dist === 70, 'from the line: ' + JSON.stringify(am));
tap._line('dlt AAPD/CNAV', 'Impl::convertToGuidanceEvent:390: [T2784] Maneuver: DEPART');
tap._line('dlt AAPD/CNAV', 'GuidingDataHandler::updateDestinationInfo:282: [ DestinationInfo { DistanceFromCurrentToFinalDestination= 7769 FormattedDistance= { distance = 7 } }');
ok(am.angle === -90 && am.dist === 70, 'not moved by the other lines');
tap._line('dlt AAPD/CNAV', I('Щось невідоме', 50));
ok(am === null, 'an unknown instruction clears the arrow');
ok(/updateEventsOnRoute/.test(tap.report().join('\n')) && /intersection \{"d":"Щось невідоме"/.test(tap.report().join('\n')), 'whole lines in the QR report');
tap.close();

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
    const bad = new RulesSource({ dir, get: () => Promise.reject(Object.assign(new Error('getaddrinfo'), { code: 'ENOTFOUND' })) });
    return bad.fetch().then(() => ok(/raw.githubusercontent.com: ENOTFOUND; github.com: ENOTFOUND; cdn.jsdelivr.net: ENOTFOUND/.test(bad.error) && bad.rules.version === later.version, 'no internet: every way tried, the kept rules stay: ' + bad.error));
}).then(() => {
    let k = 0;
    const second = new RulesSource({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'hud-rules-')), log: { info() {} }, get: (u) => (k++ === 0 ? Promise.reject(new Error('timeout')) : Promise.resolve(Buffer.from(JSON.stringify(later)))) });
    return second.fetch().then(() => ok(second.error === null && second.host === 'github.com' && second.rules.version === later.version, 'the second way answers'));
}).then(() => console.log('hud_turn aa: ' + n + ' checks passed'));
