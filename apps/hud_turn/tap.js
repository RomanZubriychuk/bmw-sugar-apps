'use strict';
/**
 * tap.js - the app's line to the hud-turn-d service (/run/hud-turn-d/ctl.sock, JSON lines; the service's main.go lists
 * the messages). The service watches the unit's network, read-only, for the SOME/IP messages of the cluster's
 * guidance services (RICServiceGuidance.ric_setManeuverData ...) that carry Android Auto's and CarPlay's manoeuvres;
 * this keeps what it reports for the diagnostics page, tries the route box decoder on each payload and saves the
 * first of each kind as tap_<member>.json in the app's data folder. Connects again every 5 s while the service is
 * not there (not installed: the page says so). Plain Node 8.
 */
const net = require('net');
const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');
const decode = require('./decode');
const phone = require('./phone');

const SOCKET = '/run/hud-turn-d/ctl.sock';

class Tap extends EventEmitter {
    constructor(log, dataDir, socket) {
        super();
        this.log = log || console;
        this.dataDir = dataDir;
        this.path = socket || process.env.HUD_TURN_TAP || SOCKET;
        this.sock = null;
        this.up = false;
        this.buf = '';
        this.closed = false;
        this.lastErr = null;
        this.hello = null;
        this.stat = null;
        this.members = {};     // short.member -> { n, len, hex, at, src, dst, decoded }
        this.saved = {};
        this.linkSt = null;    // { state, msg, via }: HUD Turn Link, the app on the phone
        this.phoneSt = null;   // { state, msg, via }: the line to the phone (ADB)
        this.nav = null;       // the last navigation notifications: [{ pkg, texts, raw }]
        this.navM = null;      // what they say as a manoeuvre
    }

    connect() {
        if (this.closed || this.sock) return this;
        const s = net.createConnection(this.path);
        this.sock = s;
        s.setEncoding('utf8');
        s.on('connect', () => { this.up = true; this.lastErr = null; this.log.info('hud-turn-d: connected'); });
        s.on('data', (d) => {
            this.buf += d;
            if (this.buf.length > 4e6) this.buf = '';
            let i;
            while ((i = this.buf.indexOf('\n')) >= 0) {
                const line = this.buf.slice(0, i);
                this.buf = this.buf.slice(i + 1);
                let m = null;
                try { m = JSON.parse(line); } catch (e) { continue; }
                if (m && m.ev) this._ev(m);
            }
        });
        s.on('error', (e) => { if (this.lastErr !== e.code) { this.lastErr = e.code; this.log.warn('hud-turn-d: ' + e.message); } });
        s.on('close', () => {
            this.up = false;
            this.sock = null;
            this.buf = '';
            if (!this.closed) this.timer = setTimeout(() => { this.timer = null; this.connect(); }, 5000);
        });
        return this;
    }

    _ev(m) {
        if (m.ev === 'hello') { this.hello = m; return; }
        if (m.ev === 'stat') { this.stat = m; return; }
        if (m.ev === 'link') { this.linkSt = m; this.log.info('hud-turn-d: link ' + m.state + ' ' + (m.msg || '') + ' ' + (m.via || '')); return; }
        if (m.ev === 'phone') { this.phoneSt = m; this.log.info('hud-turn-d: phone ' + m.state + ' ' + (m.msg || '') + ' ' + (m.via || '')); return; }
        if (m.ev === 'inside') {
            this.inside = m;
            const al = m.aapd || [];
            if (al.length && this.dataDir && al[al.length - 1] !== this.aapdLast && Date.now() - (this.aapdAt || 0) > 5000) {
                this.aapdLast = al[al.length - 1];
                this.aapdAt = Date.now();
                try { fs.writeFileSync(path.join(this.dataDir, 'tap_aapd.json'), JSON.stringify(al, null, 1)); } catch (err) { /* read-only */ }
            }
            if (m.probe && this.dataDir && !this.probeSaved) {
                this.probeSaved = true;
                try { fs.writeFileSync(path.join(this.dataDir, 'tap_probe.json'), JSON.stringify(m.probe, null, 1)); } catch (err) { /* read-only */ }
            }
            const f = m.found || [];
            if (f.length && this.dataDir && f.length !== this.insideSaved) {
                this.insideSaved = f.length;
                try { fs.writeFileSync(path.join(this.dataDir, 'tap_inside.json'), JSON.stringify(m, null, 1)); } catch (err) { /* read-only */ }
            }
            return;
        }
        if (m.ev === 'nav') {
            this.nav = m.list || [];
            this.nav.forEach((n) => {
                const key = 'nav_' + n.pkg;
                if (!this.saved[key] && this.dataDir) {
                    this.saved[key] = true;
                    try { fs.writeFileSync(path.join(this.dataDir, 'tap_' + key + '.json'), JSON.stringify(n, null, 1)); } catch (err) { /* read-only */ }
                }
            });
            this.navM = phone.fromList(this.nav);
            this.emit('phone', this.navM);
            return;
        }
        if (m.ev !== 'msg') return;
        const key = m.short + '.' + m.member;
        const buf = Buffer.from(m.hex || '', 'hex');
        let r = null;
        try { r = decode.fromValue(buf); } catch (e) { r = null; }
        const e = { n: m.n, len: m.len, hex: m.hex, at: Date.now(), src: m.src, dst: m.dst, proto: m.proto, type: m.type, decoded: !!r };
        this.members[key] = e;
        if (!this.saved[key] && this.dataDir) {
            this.saved[key] = true;
            try { fs.writeFileSync(path.join(this.dataDir, 'tap_' + key.replace(/[^\w.]/g, '_') + '.json'), JSON.stringify(m, null, 1)); } catch (err) { /* read-only */ }
            this.log.info('hud-turn-d: first ' + key + ' (' + m.len + ' bytes, ' + m.proto + ' ' + m.src + ' -> ' + m.dst + ')');
        }
        if (r) this.emit('route', r, 'tap.' + key);
    }

    /** A C++ symbol shortened for the page: "lib.so: _ZN3gal24NavigationNextTurnEvent4initEv" → "lib.so: gal::NavigationNextTurnEvent::init". */
    static sym(s) {
        const i = s.indexOf(': ');
        const file = i >= 0 ? s.slice(0, i + 2) : '';
        let n = i >= 0 ? s.slice(i + 2) : s;
        const m = /^_ZN[KVL]*(.*)/.exec(n);
        if (m) {
            const parts = [];
            let r = m[1];
            for (;;) {
                const d = /^(\d+)/.exec(r);
                if (!d) break;
                const len = +d[1];
                parts.push(r.substr(d[1].length, len));
                r = r.slice(d[1].length + len);
            }
            if (parts.length) n = parts.join('::');
        }
        return file + n;
    }

    /** Lines for the diagnostics page. */
    lines() {
        if (!this.up) return ['hud-turn-d: ' + (this.lastErr === 'ENOENT' ? 'служба не встановлена (Store → компонент hud-turn-d)' : 'немає звʼязку (' + (this.lastErr || '…') + ')')];
        const out = [];
        const p = this.phoneSt || {}, lk = this.linkSt || {};
        const ins = this.inside;
        if (ins) {
            const f = ins.found || [];
            out.push('ВСЕРЕДИНІ БЛОКУ: DLT ' + (ins.dlt || '…') + ' · journal ' + (ins.journal || '…') + ' · рядків ' + (ins.lines || 0) + ' · знайдено ' + f.length);
            const al = ins.aapd || [];
            out.push('НАВІГАЦІЯ AA В aapd (DLT): ' + (ins.level || 'рівень логу не змінено') + ' · рядків ' + al.length);
            al.slice(-8).forEach((x) => out.push('D ' + x.slice(0, 220)));
            if ((ins.procs || []).length) out.push('   процеси: ' + ins.procs.join(' ').slice(0, 200));
            f.slice(0, 4).forEach((x) => out.push('B ' + x.src + ' ×' + x.n + ': ' + String(x.text || '').slice(0, 160)));
            const pr = ins.probe;
            if (pr) {
                const sy = pr.sys || {};
                out.push('СИСТЕМА: ядро ' + (sy.kernel || '?') + ' · ptrace ' + (sy.ptrace || '?') + ' · tracefs ' + (sy.tracefs || '?') + ' · uprobe ' + (sy.uprobe || '?') + ' · DLT ' + (sy.dlt || '?'));
                (pr.procs || []).forEach((q, i) => {
                    out.push('A ' + q.name + '/' + q.pid + ' ' + (q.exe || '') + ' · бібліотеки: ' + (q.libs || []).join(' ').slice(0, 220));
                    if (i > 0 && q.name !== 'aapd') { out.push('   символів ' + (q.nsyms || 0) + ': ' + (q.syms || []).slice(0, 4).map(Tap.sym).join(' ')); return; }
                    out.push('   сокети: ' + (q.unix || []).join(' ').slice(0, 200) + ' · ' + (q.tcp || []).join(' ').slice(0, 200));
                    out.push('   символів ' + (q.nsyms || 0) + ': ' + (q.syms || []).slice(0, 12).map(Tap.sym).join(' ').slice(0, 400));
                    if ((q.strs || []).length) out.push('   рядки: ' + q.strs.slice(0, 6).map((x) => x.split(': ').slice(1).join(': ')).join(' | ').slice(0, 300));
                });
            }
        }
        out.push('HUD TURN LINK: ' + (lk.state === 'connected' ? 'підключено ' + (lk.msg || '') + ' (' + (lk.via || '') + ')'
            : 'не знайдено (постав HUD Turn Link і дай доступ до сповіщень)'));
        if (lk.state !== 'connected' && lk.msg) out.push('   ' + lk.msg.slice(0, 300));
        out.push('ТЕЛЕФОН (ADB): ' + (p.state === 'connected' ? 'підключено ' + (p.msg || '') + ' (' + (p.via || '') + ')'
            : p.state === 'auth' ? 'дозволь налагодження на телефоні («Завжди дозволяти»)'
                : p.state === 'searching' ? 'шукаю: увімкни налагодження USB або ADB по Wi‑Fi (порт 5555)' : (p.state || '…') + ' ' + (p.msg || ''))
            + (this.nav ? ' · сповіщень навігації: ' + this.nav.length : ''));
        (this.nav || []).forEach((n) => {
            const t = n.texts || {};
            out.push('N ' + n.pkg.split('.').pop() + ': ' + ['android.title', 'android.text', 'android.bigText', 'android.subText'].filter((k) => t[k]).map((k) => k.slice(8) + '=«' + t[k] + '»').join(' '));
        });
        if (this.nav && this.nav.length) out.push((this.navM ? '→ ' + this.navM.type + ' ' + this.navM.angle + '° ' + (this.navM.distText || '') + ' ' + (this.navM.road || '') + ' · РОЗІБРАНО' : '→ не розібрано'));
        const h = this.hello || {}, st = this.stat || {}, info = h.info || {};
        out.push('hud-turn-d ' + (h.version || '?') + ' · кадрів ' + (st.frames || 0) + ' · SOME/IP ' + (st.someip || 0) + ' · наших ' + (st.matched || 0)
            + (st.error ? ' · ПОМИЛКА ' + st.error : '') + ' · сервісів ' + ((h.services || []).length) + ' · локальних сокетів ' + (info.localSockets || 0)
            + ' · конфігів ' + (info.configs || 0));
        const svc = (h.services || []).map((s) => s.iface.split('.').pop() + '=' + s.id).join(' ');
        if (svc) out.push('   ' + svc);
        const offers = st.offers ? Object.keys(st.offers).map((k) => k + '@' + st.offers[k]).join(' ') : '';
        const hits = info.configHits ? Object.keys(info.configHits).map((k) => k + ':' + info.configHits[k].join(',')).join(' ') : '';
        out.push('   пропонують: ' + (offers || 'нічого') + ' · у конфігах: ' + (hits || 'нічого'));
        out.push('   топ сервісів: ' + (st.top || []).map((t) => t[0] + '×' + t[1]).join(' '));
        out.push('   інтерфейси: ' + (info.ifaces || []).join(' | '));
        Object.keys(this.members).forEach((k) => {
            const e = this.members[k];
            out.push('T ' + k + ' ×' + e.n + ' · ' + e.len + ' Б · ' + e.proto + ' ' + e.src + '→' + e.dst + (e.decoded ? ' · РОЗІБРАНО' : ''));
            out.push('   ' + (e.hex || '').slice(0, 300));
        });
        return out;
    }

    close() { this.closed = true; if (this.timer) clearTimeout(this.timer); if (this.sock) this.sock.destroy(); }
}

module.exports = { Tap, SOCKET };
