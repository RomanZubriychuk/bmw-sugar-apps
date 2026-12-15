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
const aa = require('./aa');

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
        this.rules = null;     // rules.js: sent to the service on every connect
        this.rulesAck = null;  // its answer { ok, version, error }
        this.lines_ = [];      // the latest forwarded DLT / uprobe lines: { t, src, text }
        this.aa = new aa.Assembler();
        this.aaM = null;       // Android Auto's manoeuvre from those lines
        this.kinds = {};       // each kind of line ("src Class::method:line"): { n, t, text } (the latest, whole)
        this.step = null;      // the step's distance from aapd's position line: { t, m, disp, unit, sec, raw }
        this.aaType = null;    // AA's manoeuvre type as aapd logs it: { type, t }
        this.need = null;      // the service version this app needs
        this.aaTimer = setInterval(() => {
            const stale = this.interAt && Date.now() - this.interAt < 30000 ? false : this.interAt ? true : !this.aa.get();
            if (this.aaM && stale) { this.aaM = null; this.interAt = 0; this.emit('aa', null); }
        }, 5000);
        if (this.aaTimer.unref) this.aaTimer.unref();
    }

    get rulesError() { return this.rulesInfo ? this.rulesInfo.error : null; }

    _send(o) {
        if (!this.sock || !this.up) return false;
        try { this.sock.write(JSON.stringify(o) + '\n'); return true; } catch (e) { return false; }
    }

    /** New rules (rules.js): to the service now and on every connect. */
    setRules(r) {
        this.rules = r;
        this.rulesAck = null;
        this._send({ cmd: 'rules', rules: r });
    }

    _line(src, text) {
        const t = Date.now();
        const s = String(src).replace(/^dlt /, '');
        this.lines_.push({ t, src, text: String(text).slice(0, 400) });
        if (this.lines_.length > 120) this.lines_.splice(0, this.lines_.length - 120);
        // each kind of line once, whole and the latest (the QR report shows them: the formats seen in the car)
        const key = Tap.kindKey(s, text);
        if (!this.kinds[key] && Object.keys(this.kinds).length >= 40) {
            const old = Object.keys(this.kinds).sort((a, b) => this.kinds[a].t - this.kinds[b].t)[0];
            delete this.kinds[old];
        }
        const kd = this.kinds[key] || (this.kinds[key] = { n: 0 });
        kd.n++; kd.t = t; kd.text = String(text).slice(0, 1500);
        const r = this.rules || {};
        if (r.intersection !== false && /^AAPD\//.test(s)) {
            // the distance to the step: the position line, about once a second
            const sd = /stepDistance/i.test(text) ? aa.stepDistance(text) : null;
            // a line without metres does not wipe out the metres of a moment ago
            if (sd && (sd.m !== null || !this.step || this.step.m === null || t - this.step.t > 10000)) {
                this.step = Object.assign({ t }, sd);
                if (sd.m !== null && this.aaM && this.aaM.dist !== sd.m) {
                    this.aaM = Tap.withDist(this.aaM, sd.m);
                    this.emit('aa', this.aaM);
                }
            }
            // AA's own manoeuvre type as aapd turns it into BMW's (Impl::convertToGuidanceEvent: Maneuver: DEPART)
            const mt = /convertToGuidanceEvent[\s\S]*?Maneuver:\s*([A-Z][A-Z_]*)/.exec(text);
            if (mt) this.aaType = { type: mt[1], t };
            // the line aapd gives BMW's navigation for each manoeuvre: what it says is the manoeuvre (aa.fromIntersection)
            const ty = this.aaType && t - this.aaType.t < 15000 ? this.aaType.type : null;
            const x = aa.fromIntersection(text, ty);
            if (x) {
                this.inter = x;
                this.interAt = t;
                this.aa.n++;
                let m = x.m;
                // the position line's metres over the shown, rounded number of this line (one distance, no jitter)
                if (m && this.step && this.step.m !== null && t - this.step.t < 10000) m = Tap.withDist(m, this.step.m);
                this.aa.last = { src: s, text: x.description + ' · ' + (m && m.dist !== null ? m.dist + ' м' : 'відстані немає') + ' · елементів ' + x.n, o: m ? { type: m.type, angle: m.angle, exit: m.exit } : { unknown: true }, t };
                if (m) { this.aaM = m; this.emit('aa', m); } else if (this.aaM) { this.aaM = null; this.emit('aa', null); }
                return;
            }
            // while those lines come they say it all
            if (sd || (this.interAt && t - this.interAt < 15000)) return;
        }
        if (!(r.parseFrom || ['AAPD/*']).some((p) => aa.srcMatch(p, s))) return;
        const m = this.aa.add(s, text, r.parse);
        if (m) { this.aaM = m; this.emit('aa', m); } else if (this.aaM && !this.aa.get()) { this.aaM = null; this.emit('aa', null); }
    }

    connect() {
        if (this.closed || this.sock) return this;
        const s = net.createConnection(this.path);
        this.sock = s;
        s.setEncoding('utf8');
        s.on('connect', () => {
            this.up = true; this.lastErr = null; this.log.info('hud-turn-d: connected');
            if (this.rules) this._send({ cmd: 'rules', rules: this.rules });
        });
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
        if (m.ev === 'dlt') { this._line(m.src, m.text); return; }
        if (m.ev === 'uprobe') { this._line('uprobe/' + m.name, m.text); return; }
        if (m.ev === 'rules') { this.rulesAck = m; this.log.info('hud-turn-d: rules ' + (m.ok ? 'v' + m.version : 'refused: ' + m.error)); return; }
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

    /** The kind of a log line for the report: its source and the function that wrote it. */
    static kindKey(src, text) {
        const t = String(text);
        const f = /[A-Za-z_][\w]*(?:::[A-Za-z_~][\w]*)+(?::\d+|\(\d+\))?/.exec(t);
        const cb = /->(\w+)\(/.exec(t);
        return src + ' ' + (f ? f[0] : t.replace(/[\d\s]+/g, ' ').trim().slice(0, 30)) + (cb ? '->' + cb[1] : '');
    }

    /** The manoeuvre with another distance. */
    static withDist(m, d) { return Object.assign({}, m, { dist: d, distText: aa.fmtDist(d) }); }

    /** Lines for the diagnostics page. */
    lines() {
        if (!this.up) return ['hud-turn-d: ' + (this.lastErr === 'ENOENT' ? 'служба не встановлена (Store → компонент hud-turn-d)' : 'немає звʼязку (' + (this.lastErr || '…') + ')')];
        const out = [];
        const p = this.phoneSt || {}, lk = this.linkSt || {};
        const hv = (this.hello || {}).version;
        if (this.need && hv && verLess(hv, this.need)) out.push('ОНОВИ «HUD Turn service» у Store: стоїть ' + hv + ', потрібна ' + this.need);
        const r = this.rules || {}, ack = this.rulesAck;
        const a = this.aaM, la = this.aa.last;
        out.push('AA З ЛОГУ БЛОКУ: ' + (a ? a.type + ' ' + a.angle + '°' + (a.dist !== null ? ' ' + a.dist + ' м' : '') + (a.road ? ' ' + a.road : '') + ' · РОЗІБРАНО' : 'маневру немає')
            + ' · рядків ' + this.lines_.length + ' · розібрано ' + this.aa.n + ' · правила v' + (r.version || '?') + (this.rulesFrom ? ' (' + this.rulesFrom + ')' : '')
            + (ack ? (ack.ok ? ' · служба взяла v' + ack.version : ' · служба відмовила: ' + ack.error) : '')
            + (this.rulesError ? ' · GitHub: ' + this.rulesError.slice(0, 80) : ''));
        if (la) out.push('   останній: ' + la.src + ': ' + la.text.slice(0, 160) + ' → ' + JSON.stringify(la.o).slice(0, 120));
        const sp = this.step, ty = this.aaType, it = this.inter;
        if (sp || ty || it) {
            out.push('   крок: ' + (sp ? (sp.m !== null ? sp.m + ' м' : 'метрів немає') + (sp.disp !== null ? ' · показ ' + sp.disp + ' ' + (sp.unit || '') : '') + (sp.sec !== null ? ' · ' + sp.sec + ' с' : '')
                + ' · ' + Math.round((Date.now() - sp.t) / 1000) + ' с тому' : 'рядка з stepDistance немає') + (ty ? ' · тип AA ' + ty.type : '')
                + (it ? ' · подій ' + it.n + ': ' + it.list.slice(0, 3).map((e) => e.description.slice(0, 40) + '|' + (e.dist === null ? '—' : e.dist)).join('; ') : ''));
            if (sp && sp.m === null) out.push('   stepDistance' + sp.raw.slice(0, 200));
        }
        this.lines_.slice(-5).forEach((l) => out.push('L ' + l.src.replace(/^dlt /, '') + ': ' + l.text.slice(0, 200)));
        const ins = this.inside;
        if (ins) {
            const f = ins.found || [];
            out.push('ВСЕРЕДИНІ БЛОКУ: DLT ' + (ins.dlt || '…') + ' · journal ' + (ins.journal || '…') + ' · рядків ' + (ins.lines || 0) + ' · знайдено ' + f.length);
            const al = ins.aapd || [];
            out.push('НАВІГАЦІЯ AA В aapd (DLT): ' + (ins.level || 'рівень логу не змінено') + ' · рядків ' + al.length + ' · правила служби ' + (ins.rules || '?')
                + ((ins.uprobes || []).length ? ' · uprobe: ' + ins.uprobes.join(', ') : ''));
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

    /** Everything known, as lines for the QR report (report.js): the least needed first, the newest last. */
    report() {
        const out = [];
        const ins = this.inside || {}, pr = ins.probe || {}, h = this.hello || {}, st = this.stat || {};
        const one = (s) => String(s === undefined ? '' : s).replace(/\s+/g, ' ').slice(0, 290);
        out.push('== probe');
        const sy = pr.sys || {};
        out.push(one('sys ' + JSON.stringify(sy)));
        (pr.procs || []).forEach((q) => {
            out.push(one('proc ' + q.name + '/' + q.pid + ' ' + q.exe + ' cmd=' + q.cmd));
            out.push(one('libs ' + (q.libs || []).join(' ')));
            out.push(one('unix ' + (q.unix || []).join(' ')));
            out.push(one('tcp ' + (q.tcp || []).join(' ')));
            (q.syms || []).forEach((x) => out.push(one('sym ' + Tap.sym(x))));
            (q.strs || []).forEach((x) => out.push(one('str ' + x)));
        });
        out.push('== service');
        out.push(one('hud-turn-d ' + h.version + ' frames=' + st.frames + ' someip=' + st.someip + ' matched=' + st.matched + ' err=' + (st.error || '')));
        out.push(one('ifaces ' + ((h.info || {}).ifaces || []).join(' | ')));
        out.push(one('link ' + JSON.stringify(this.linkSt || {})));
        out.push(one('phone ' + JSON.stringify(this.phoneSt || {})));
        (this.nav || []).forEach((n) => out.push(one('nav ' + n.pkg + ' ' + JSON.stringify(n.texts || {}))));
        out.push('== inside');
        out.push(one('dlt=' + ins.dlt + ' journal=' + ins.journal + ' lines=' + ins.lines + ' level=' + ins.level + ' rules=' + ins.rules + ' uprobes=' + (ins.uprobes || []).join(',')));
        out.push(one('procs ' + (ins.procs || []).join(' ')));
        (ins.found || []).forEach((f) => out.push(one('found ' + f.src + ' x' + f.n + ': ' + f.text)));
        (ins.aapd || []).forEach((l) => out.push(one('aapd ' + l)));
        out.push('== lines');
        const hhmmss = (t) => new Date(t).toISOString().slice(11, 19);
        this.lines_.forEach((l) => out.push(hhmmss(l.t) + ' ' + String(l.src.replace(/^dlt /, '') + ': ' + l.text).replace(/\s+/g, ' ').slice(0, 300)));
        out.push('== kinds');
        Object.keys(this.kinds).sort((a, b) => this.kinds[a].t - this.kinds[b].t)
            .forEach((k) => { const e = this.kinds[k]; out.push('K ' + hhmmss(e.t) + ' x' + e.n + ' ' + k.split(' ')[0] + ': ' + String(e.text).replace(/\s+/g, ' ')); });
        out.push('== rules');
        const r = this.rules || {};
        out.push(one('rules v' + r.version + ' ' + (this.rulesFrom || '') + ' ack=' + JSON.stringify(this.rulesAck) + ' github=' + (this.rulesError || 'ok')));
        out.push('== aa');
        if (this.inter) out.push('intersection n=' + this.inter.n + ' ' + JSON.stringify(this.inter.list.slice(0, 8)).slice(0, 1200));
        if (this.step) out.push(one('step ' + JSON.stringify(this.step)));
        if (this.aaType) out.push(one('aa type ' + this.aaType.type + ' ' + hhmmss(this.aaType.t)));
        out.push(one('aa n=' + this.aa.n + ' m=' + JSON.stringify(this.aaM)));
        if (this.aa.last) out.push(one('aa last ' + this.aa.last.src + ': ' + this.aa.last.text + ' -> ' + JSON.stringify(this.aa.last.o)));
        return out;
    }

    close() { if (this.aaTimer) clearInterval(this.aaTimer); this.closed = true; if (this.timer) clearTimeout(this.timer); if (this.sock) this.sock.destroy(); }
}

/** "0.6.0" < "0.7.0" */
function verLess(a, b) {
    const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
    for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0); }
    return false;
}

module.exports = { Tap, SOCKET, verLess };
