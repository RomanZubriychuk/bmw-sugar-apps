'use strict';
/** HUD Turn: the line to hud-turn-d against a fake service on a unix socket. node test/hud_turn/tap_test.js */
const assert = require('assert');
const net = require('net');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Tap } = require('../../apps/hud_turn/tap');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hud-tap-'));
const sock = path.join(dir, 'ctl.sock');
const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32BE(v >>> 0, 0); return b; };
const str = (s) => { const t = Buffer.from(s, 'utf8'); return Buffer.concat([u32(t.length + 4), Buffer.from([0xef, 0xbb, 0xbf]), t, Buffer.from([0])]); };
function box(dist, dir, text) {
    const tail = Buffer.alloc(40); tail.writeUInt32BE(4, 20); tail.writeUInt32BE(1, 24);
    const f64 = Buffer.alloc(8); f64.writeDoubleBE(1.0, 0);
    const body = Buffer.concat([Buffer.alloc(33), str(dist), u32(4), f64, u32(0), u32(0), u32(1), str(text), tail, u32(dir), u32(4), u32(1), Buffer.alloc(4)]);
    const ev = Buffer.concat([u32(body.length), u32(2), body]);
    return Buffer.concat([u32(0), str('IC.RB.Main'), u32(1), u32(0), u32(0), Buffer.from([1]), u32(ev.length), ev]);
}

let cmds = '';
const srv = net.createServer((c) => {
    const send = (o) => c.write(JSON.stringify(o) + '\n');
    c.on('data', (d) => { cmds += d; });
    send({ ev: 'dlt', src: 'dlt AAPD/CIEV', text: 'OnNavigationNextTurn event=TURN turnSide=LEFT road=Окружна', t: 1 });
    send({ ev: 'dlt', src: 'dlt AAPD/CIEV', text: 'OnNavigationNextTurnDistance distanceMeters=550', t: 2 });
    send({ ev: 'dlt', src: 'dlt HMI/NAVI', text: 'onDistanceTimeToDestination ETA:21:24', t: 3 });
    send({ ev: 'rules', ok: true, version: 7 });
    send({ ev: 'hello', version: '0.1.0', services: [{ id: '0xFB30', iface: 'x.RICServiceGuidance', members: 7 }], info: { localSockets: 3, configs: 2, ifaces: ['lo 127.0.0.1/8'] } });
    send({ ev: 'stat', frames: 100, someip: 40, matched: 2, top: [['0xFB30', 2]], offers: { '0xFB30': '160.48.199.34:30509' } });
    send({ ev: 'msg', short: 'RICServiceGuidance', member: 'ric_setManeuverData', len: 3, hex: '010203', n: 1, proto: 'tcp', src: 'a', dst: 'b' });
    // a payload the route box decoder can read, split over two writes
    const line = JSON.stringify({ ev: 'msg', short: 'RICServiceGuidance', member: 'ric_setManeuverListData', len: 99, hex: box('200', 5, 'Naukova').toString('hex'), n: 1, proto: 'udp', src: 'a', dst: 'b' }) + '\n';
    send({ ev: 'link', state: 'connected', msg: 'HUD Turn Link 0.1.0', via: '172.16.222.50:47123' });
    send({ ev: 'phone', state: 'connected', msg: 'SM-S928B', via: 'tcp 172.16.222.50:5555' });
    send({ ev: 'inside', procs: ['aaproxy/812'], dlt: 'connected', journal: 'following', lines: 5000, found: [{ src: 'dlt AAPS/NAV', text: 'onNavigationStatus maneuver TURN_RIGHT 200m', n: 3, t: 1 }],
        level: 'AAPD verbose asked', aapd: ['CIEV: CinemoAndroidAutoEvents::OnNavigationState:351: stepsSize = 12 , destinationsAddressSize = 1'],
        probe: { sys: { kernel: '4.14.0', ptrace: '0', tracefs: 'yes/debugfs yes', uprobe: 'not mounted', dlt: 'none' },
            procs: [{ name: 'aapd', pid: 2736, exe: '/usr/bin/aapd', libs: ['libgal.so'], unix: ['/tmp/vsomeip-0 ×2'], tcp: ['tcp 0.0.0.0:30515 LISTEN'], nsyms: 1, syms: ['libgal.so: _ZN3gal23NavigationNextTurnEvent4initEv'], strs: ['aapd: NavigationNextTurnEvent'] }] } });
    send({ ev: 'nav', list: [{ pkg: 'com.waze', texts: { 'android.title': 'Turn left', 'android.text': 'in 300 m onto Main St' } },
        { pkg: 'com.google.android.apps.maps', texts: { 'android.title': '200 m', 'android.text': 'Поверніть праворуч на вул. Наукова' } }] });
    c.write(line.slice(0, 50));
    setTimeout(() => c.write(line.slice(50)), 30);
});
srv.listen(sock, async () => {
    const log = { info() {}, warn() {} };
    const t = new Tap(log, dir, sock);
    let routed = null, ph = null;
    t.on('route', (r, src) => { routed = src; });
    t.on('phone', (m) => { ph = m; });
    let am = null;
    t.on('aa', (m) => { am = m; });
    t.need = '0.7.0';
    t.setRules({ version: 7, dlt: { levels: { AAPD: 6 }, forward: ['AAPD/*'], match: 'turn' }, parseFrom: ['AAPD/*'] });
    t.connect();
    await new Promise((r) => setTimeout(r, 300));
    const L = t.lines().join('\n');
    assert(am && am.type === 'turn' && am.angle === -90 && am.dist === 550 && am.road === 'Окружна' && am.src === 'aa', 'Android Auto\'s turn from aapd\'s lines: ' + JSON.stringify(am));
    assert(/"cmd":"rules"/.test(cmds) && /"version":7/.test(cmds), 'the rules go to the service on connect');
    assert(/ОНОВИ «HUD Turn service» у Store: стоїть 0.1.0, потрібна 0.7.0/.test(L) && /AA З ЛОГУ БЛОКУ: turn -90° 550 м Окружна · РОЗІБРАНО · рядків 3 · розібрано 2 · правила v7 · служба взяла v7/.test(L), 'the page: ' + L.split('\n').slice(0, 3).join(' / '));
    const R = t.report().join('\n');
    assert(/== probe/.test(R) && /== lines\n\d\d:\d\d:\d\d AAPD\/CIEV: OnNavigationNextTurn/.test(R) && /aapd CIEV: CinemoAndroidAutoEvents/.test(R), 'the QR report\'s lines');
    assert(/hud-turn-d 0.1.0 · кадрів 100 · SOME\/IP 40 · наших 2/.test(L), L);
    assert(/RICServiceGuidance=0xFB30/.test(L) && /0xFB30@160.48.199.34/.test(L), 'services and offers on the page');
    assert(/T RICServiceGuidance.ric_setManeuverData ×1 · 3 Б/.test(L) && /\n {3}010203/.test(L), 'a message with its bytes');
    assert(routed === 'tap.RICServiceGuidance.ric_setManeuverListData' && /РОЗІБРАНО/.test(L), 'a route box payload goes to the arrow');
    assert(fs.existsSync(path.join(dir, 'tap_RICServiceGuidance.ric_setManeuverData.json')), 'the first of each kind saved');
    assert(ph && ph.type === 'turn' && ph.angle === 90 && ph.dist === 200 && ph.road === 'вул. Наукова' && ph.app === 'com.google.android.apps.maps', 'Google Maps first: ' + JSON.stringify(ph));
    assert(/ТЕЛЕФОН \(ADB\): підключено SM-S928B/.test(L) && /HUD TURN LINK: підключено HUD Turn Link 0.1.0/.test(L) && /N maps: title=«200 m» text=«Поверніть праворуч/.test(L) && /→ turn 90° 200 m вул. Наукова · РОЗІБРАНО/.test(L), 'the phone and its notifications on the page');
    assert(fs.existsSync(path.join(dir, 'tap_nav_com.waze.json')), 'each app\'s notification saved');
    assert(/ВСЕРЕДИНІ БЛОКУ: DLT connected · journal following · рядків 5000 · знайдено 1/.test(L) && /процеси: aaproxy\/812/.test(L) && /B dlt AAPS\/NAV ×3: onNavigationStatus maneuver TURN_RIGHT/.test(L) && fs.existsSync(path.join(dir, 'tap_inside.json')), 'what the unit\'s own logs say on the page');
    assert(/СИСТЕМА: ядро 4.14.0 · ptrace 0/.test(L) && /A aapd\/2736 \/usr\/bin\/aapd · бібліотеки: libgal.so/.test(L) && /сокети: \/tmp\/vsomeip-0 ×2 · tcp 0.0.0.0:30515 LISTEN/.test(L) && /символів 1: libgal.so: gal::NavigationNextTurnEvent::init/.test(L) && /рядки: NavigationNextTurnEvent/.test(L) && fs.existsSync(path.join(dir, 'tap_probe.json')), 'the look into aapd on the page');
    assert(/НАВІГАЦІЯ AA В aapd \(DLT\): AAPD verbose asked · рядків 1/.test(L) && /\nD CIEV: CinemoAndroidAutoEvents::OnNavigationState:351: stepsSize = 12/.test(L) && fs.existsSync(path.join(dir, 'tap_aapd.json')), 'aapd\'s navigation lines on the page');
    t.close();
    srv.close();
    const none = new Tap(log, dir, path.join(dir, 'nope.sock')).connect();
    await new Promise((r) => setTimeout(r, 100));
    assert(/не встановлена/.test(none.lines()[0]), 'no service: the page says so');
    none.close();
    console.log('hud_turn tap: 16 checks passed');
});
