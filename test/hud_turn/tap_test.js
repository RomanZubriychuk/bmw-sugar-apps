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

const srv = net.createServer((c) => {
    const send = (o) => c.write(JSON.stringify(o) + '\n');
    send({ ev: 'hello', version: '0.1.0', services: [{ id: '0xFB30', iface: 'x.RICServiceGuidance', members: 7 }], info: { localSockets: 3, configs: 2, ifaces: ['lo 127.0.0.1/8'] } });
    send({ ev: 'stat', frames: 100, someip: 40, matched: 2, top: [['0xFB30', 2]], offers: { '0xFB30': '160.48.199.34:30509' } });
    send({ ev: 'msg', short: 'RICServiceGuidance', member: 'ric_setManeuverData', len: 3, hex: '010203', n: 1, proto: 'tcp', src: 'a', dst: 'b' });
    // a payload the route box decoder can read, split over two writes
    const line = JSON.stringify({ ev: 'msg', short: 'RICServiceGuidance', member: 'ric_setManeuverListData', len: 99, hex: box('200', 5, 'Naukova').toString('hex'), n: 1, proto: 'udp', src: 'a', dst: 'b' }) + '\n';
    c.write(line.slice(0, 50));
    setTimeout(() => c.write(line.slice(50)), 30);
});
srv.listen(sock, async () => {
    const log = { info() {}, warn() {} };
    const t = new Tap(log, dir, sock);
    let routed = null;
    t.on('route', (r, src) => { routed = src; });
    t.connect();
    await new Promise((r) => setTimeout(r, 300));
    const L = t.lines().join('\n');
    assert(/hud-turn-d 0.1.0 · кадрів 100 · SOME\/IP 40 · наших 2/.test(L), L);
    assert(/RICServiceGuidance=0xFB30/.test(L) && /0xFB30@160.48.199.34/.test(L), 'services and offers on the page');
    assert(/T RICServiceGuidance.ric_setManeuverData ×1 · 3 Б/.test(L) && /\n {3}010203/.test(L), 'a message with its bytes');
    assert(routed === 'tap.RICServiceGuidance.ric_setManeuverListData' && /РОЗІБРАНО/.test(L), 'a route box payload goes to the arrow');
    assert(fs.existsSync(path.join(dir, 'tap_RICServiceGuidance.ric_setManeuverData.json')), 'the first of each kind saved');
    t.close();
    srv.close();
    const none = new Tap(log, dir, path.join(dir, 'nope.sock')).connect();
    await new Promise((r) => setTimeout(r, 100));
    assert(/не встановлена/.test(none.lines()[0]), 'no service: the page says so');
    none.close();
    console.log('hud_turn tap: 6 checks passed');
});
