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

    /** Lines for the diagnostics page. */
    lines() {
        if (!this.up) return ['hud-turn-d: ' + (this.lastErr === 'ENOENT' ? 'служба не встановлена (Store → компонент hud-turn-d)' : 'немає звʼязку (' + (this.lastErr || '…') + ')')];
        const out = [];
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
