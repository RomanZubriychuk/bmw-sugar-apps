'use strict';
/** Unit checks for the parts that need no head unit: node test/speedcam_ua/unit.js */
const assert = require('assert');
const path = require('path');
const A = path.join(__dirname, '..', '..', 'apps', 'speedcam_ua');
const { findPair, scaleOf, isLatKey, isLonKey } = require(path.join(A, 'position'));
const geo = require(path.join(A, 'geo'));
let n = 0;
const ok = (c, m) => { assert(c, m); n++; };

// keys
ok(isLatKey('latitude') && isLatKey('wgs84Latitude') && isLatKey('lat') && isLatKey('positionLatitudeWGS84'), 'latitude keys');
ok(!isLatKey('lateralAccelerationCentreOfGravity') && !isLatKey('plateNumber') && !isLatKey('translation'), 'not latitude');
ok(isLonKey('longitude') && isLonKey('lon') && isLonKey('lng') && !isLonKey('longitudinalAcceleration'), 'longitude keys');

// pairs inside replies
ok(findPair({ a: { latitude: 1, longitude: 2 } }).path === 'a', 'nested pair');
ok(findPair({ destination: { lat: 1, lon: 2 }, currentPosition: { lat: 3, lon: 4 } }).lat === 3, 'current wins over destination');
ok(findPair({ pos: { latitude: { value: 5 }, longitude: { value: 6 } } }).lon === 6, 'wrapped numbers');
ok(findPair({ lateral: 1, longitudinal: 2 }) === null, 'no false pair');

// units: Lviv 49.8397, 24.0297
const L = [49.8397, 24.0297];
[[1, 'deg'], [1e7, '1e-7 deg'], [1e6, '1e-6 deg'], [4294967296 / 360, '2^32/turn'], [Math.PI / 180, 'rad'], [3600000, 'mas']].forEach((s) => {
    const q = (v) => (s[0] > 100 ? Math.round(v) : v);      // integer units arrive as integers
    const r = scaleOf(q(L[0] * s[0]), q(L[1] * s[0]));
    ok(r && r.ua && Math.abs(L[0] - q(L[0] * s[0]) * r.k) < 1e-4, 'scale ' + s[1] + ' -> ' + (r && r.name));
});
ok(scaleOf(0, 0) === null, '0,0 is no fix');

// geometry
ok(Math.abs(geo.distance(50.45, 30.52, 49.84, 24.03) - 467000) < 3000, 'Kyiv-Lviv ~467 km');
ok(Math.abs(geo.bearing(50, 30, 51, 30)) < 0.01, 'due north');
ok(geo.angleDiff(350, 10) === 20 && geo.angleDiff(10, 350) === -20, 'angle wrap');
const p = geo.offset(50, 30, 90, 1000);
ok(Math.abs(geo.distance(50, 30, p.lat, p.lon) - 1000) < 0.5, 'offset');

// the sun (Lviv): high at noon in June, dark at 18:48 local in November, light at noon in November
const sun = require(path.join(A, 'sun'));
ok(Math.abs(sun.elevation(49.84, 24.03, Date.UTC(2026, 5, 21, 10, 13)) - 63.6) < 1, 'sun at noon, June');
ok(sun.isNight(49.84, 24.03, Date.UTC(2026, 10, 20, 16, 48)) && !sun.isNight(49.84, 24.03, Date.UTC(2026, 10, 21, 10, 0)), 'night in the evening, day at noon');

// the camera list
const fs = require('fs'), os = require('os'), crypto = require('crypto');
const { Packs } = require(path.join(A, 'packs'));
const lang = require(path.join(A, 'lang'));
const P0 = new Packs({ dir: path.join(A, 'packs') });
const UA = P0.cameras(['ua']);
ok(UA.length === P0.meta('ua').count && UA.length > 400, 'ua pack: ' + UA.length + ' cameras');
ok(UA.every((c) => c.lat > 44 && c.lat < 53 && c.lon > 22 && c.lon < 41 && c.limit >= 30 && c.limit <= 130 && c.legal === 'ok' && /^ua:u\d+$/.test(c.id)), 'every Ukrainian camera in Ukraine, with a sane limit and an id');
const inUse = (lat, lon) => P0.active({ lat, lon }).join();
ok(inUse(38.7, -9.1) === 'es,pt' && inUse(50.45, 30.5) === 'ua' && inUse(48.85, 2.35) === 'fr' && inUse(-21.1, 55.5) === 'fr', 'automatic: France in Paris and on Réunion, not in Lisbon or Kyiv');
ok(P0.at(49.84, 24.03).indexOf('ua') >= 0 && P0.at(38.9, -77.0).indexOf('ua') < 0, 'Lviv is in the ua pack\'s area, Washington is not');
// the audio probe: the provider says "Service unavailable" twice, then answers
const sound = require(path.join(A, 'sound'));
let calls = 0;
const fakeSignals = {
    proxy: () => Promise.resolve({}),
    onAvailable: (p, fn) => { setTimeout(() => fn(true), 10); return Promise.resolve(); },
    call: (p, m) => (++calls <= 4 ? Promise.reject(new Error('Service unavailable for call ' + m + '()'))
        : Promise.resolve(m === 'getListMainSources' ? { listMainSources: [{ sourceID: 1046, name: 'MediaPlayer', sourceClassID: 1 }] }
            : { listMainSinks: [{ sinkID: 1024, name: 'Main', sinkClassID: 1 }] })),
};
const quietLog = { info: () => {}, warn: () => {} };
// ALSA facts from a fake root
// (fs, os: above)
const R = fs.mkdtempSync(path.join(os.tmpdir(), 'alsa-'));
['/proc/asound', '/etc', '/usr/bin'].forEach((d) => d.split('/').reduce((a, b) => { a += '/' + b; try { fs.mkdirSync(R + a); } catch (e) { /* exists */ } return a; }, ''));
fs.writeFileSync(R + '/proc/asound/cards', ' 0 [dirana3       ]: Dirana - Dirana3\n                      Dirana3\n 1 [dummy ]: x - y\n');
fs.writeFileSync(R + '/proc/asound/pcm', '00-00: dirana3 Main : : playback 1\n00-01: dirana3 Navi : : playback 1\n');
fs.writeFileSync(R + '/etc/asound.conf', 'pcm.!default { type plug }\npcm.entNavi {\n type dmix }\n# pcm.off\n');
fs.writeFileSync(R + '/usr/bin/aplay', '');
const al = sound.alsaInfo(R);
ok(al.cards.join() === '0 dirana3,1 dummy' && al.pcm.length === 2 && al.confPcm.join() === 'default,entNavi' && al.players.join() === 'aplay',
    'alsaInfo reads cards, pcm devices, asound.conf names and players');
ok(sound.CANDIDATE.test('NaviAnnouncement') && sound.CANDIDATE.test('Gong_1') && !sound.CANDIDATE.test('TelRing_Inband_1') && !sound.CANDIDATE.test('FmDABCombined'),
    'chime candidates: navigation and gongs yes, phone ring and radio no');
const pr = sound.probe(fakeSignals, quietLog, { delayMs: 0, retryMs: 20, tries: 5 });
// packs: a made-up built-in set and a data folder; the choice, automatic, a downloaded pack wins when newer
const PD = fs.mkdtempSync(path.join(os.tmpdir(), 'packs-'));
const packFile = (code, legal, rows, updated) => [Object.assign({ code, iso: code.toUpperCase(), name: code, en: code, uk: code, group: 'eu', units: 'kmh', legal, updated, count: rows.length,
    bbox: [rows[0][1], rows[0][2], rows[0][1], rows[0][2]] })].concat(rows);
const bundle = { de: packFile('de', 'banned', [['o1', 52.5, 13.4, 50, 'Berlin', null]], '2026-11-01'), pl: packFile('pl', 'ok', [['o2', 52.2, 21.0, null, 'Warszawa', null]], '2026-11-01') };
const fakeBundled = { json: (n) => (n === 'index.json' ? { checked: '2026-11-01', packs: { de: Object.assign({ sha256: 'x' }, bundle.de[0]), pl: Object.assign({ sha256: 'y' }, bundle.pl[0]) } } : bundle[n.replace('.json', '')]) };
const P1 = new Packs({ bundled: fakeBundled, dataDir: PD });
ok(P1.choice.chosen.length === 0 && P1.active(null).join() === '' && P1.active({ lat: 52.5, lon: 13.4 }).join() === 'de', 'automatic: only the pack where the car is, nothing chosen in advance');
ok(P1.here(52.49, 13.39) === 'de' && P1.here(10, 10) === null, 'the country the car is in: the pack with the nearest camera');
ok(lang.forCountry('at') === 'de' && lang.forCountry('us-ny') === 'en' && lang.forCountry('ua') === 'uk' && lang.forCountry(null) === 'en', 'automatic language by country');
P1.toggle('pl');
ok(P1.active(null).join() === 'pl' && JSON.parse(fs.readFileSync(path.join(PD, 'packs.json'), 'utf8')).chosen.indexOf('pl') >= 0, 'a chosen pack is in use and kept');
P1.setAuto(false);
ok(P1.active({ lat: 52.5, lon: 13.4 }).join() === 'pl', 'automatic off: only the chosen ones');
const de = P1.cameras(['de'])[0];
ok(de.id === 'de:o1' && de.legal === 'banned' && de.limit === 50 && P1.cameras(['pl'])[0].limit === null, 'cameras carry the pack, its legal mode, a missing limit as null');
const newDe = Buffer.from(JSON.stringify(packFile('de', 'banned', [['o1', 52.5, 13.4, 50, 'Berlin', null], ['o5', 52.6, 13.5, 30, 'Pankow', null]], '2026-12-02')));
const shaDe = crypto.createHash('sha256').update(newDe).digest('hex');
let threw = false;
try { P1.store('de', newDe, Object.assign({}, bundle.de[0], { sha256: 'bad' })); } catch (e) { threw = /checksum/.test(e.message); }
ok(threw && !fs.existsSync(path.join(PD, 'packs', 'de.json')), 'a download with the wrong checksum is refused and not written');

// the updater, with a made-up GitHub
const { Updater } = require(path.join(A, 'updater'));
const remoteIdx = { checked: '2026-12-02', packs: { de: Object.assign({}, bundle.de[0], { updated: '2026-12-02', sha256: shaDe }), pl: Object.assign({ sha256: 'y' }, bundle.pl[0]),
    'us-ny': { iso: 'US-NY', name: 'New York', en: 'New York', group: 'us', units: 'mph', legal: 'ok', count: 9, bbox: [40, -74, 41, -73], updated: '2026-12-02', sha256: 'z' } } };
const fetched = [];
const fakeGet = (url) => { fetched.push(url.replace(/^.*\//, '')); return /index\.json$/.test(url) ? Promise.resolve(Buffer.from(JSON.stringify(remoteIdx))) : /de\.json$/.test(url) ? Promise.resolve(newDe) : Promise.reject(new Error('HTTP 404')); };
P1.toggle('de', true);
const U = new Updater({ packs: P1, base: 'https://example/packs', dataDir: PD, log: quietLogU(), wanted: () => P1.wanted([]), get: fakeGet });
function quietLogU() { return { info: () => {}, warn: () => {} }; }
const upd = U.check(false).then((st1) => {
    ok(st1.updated === 1 && fetched.join() === 'index.json,de.json' && !st1.error, 'update: only the changed pack in use is downloaded (de; pl unchanged)');
    ok(P1.meta('de').src === 'update' && P1.cameras(['de']).length === 2 && P1.meta('us-ny').src === 'remote', 'the downloaded pack is used; a pack only on GitHub is listed');
    ok(!U.due(Date.now() + 1000) && U.due(Date.now() + 15 * 24 * 3600 * 1000), 'next check in two weeks');
    const U2 = new Updater({ packs: P1, base: 'https://example/packs', dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'upd-')), log: quietLogU(), get: () => Promise.reject(new Error('getaddrinfo ENOTFOUND')) });
    return U2.check(true).then((st2) => ok(/ENOTFOUND/.test(st2.error) && U2.due(Date.now() + 1000), 'offline: the error is kept and the check is due again (no month lost)'))
        .then(() => {
            // the index from the latest release (counted), the branch's copy when the release fails
            const seen = [];
            const get3 = (url) => { seen.push(url); return /releases/.test(url) ? Promise.reject(new Error('HTTP 404')) : Promise.resolve(Buffer.from(JSON.stringify(remoteIdx))); };
            const U3 = new Updater({ packs: P1, base: 'https://example/packs', indexUrl: 'https://example/releases/latest/download/index.json', dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'upd-')), log: quietLogU(), wanted: () => [], get: get3 });
            return U3.check(true).then((st3) => ok(seen.join() === 'https://example/releases/latest/download/index.json,https://example/packs/index.json' && !st3.error, 'index: the release first, the branch when the release fails'));
        });
});

// the updater when things go wrong: a failed pack, a pack chosen meanwhile, a wrong clock, a file cut short, a newer format
const day = 24 * 3600 * 1000;
const packBuf = (code, updated, rows) => Buffer.from(JSON.stringify(packFile(code, 'ok', rows || [['o1', 50, 20, 50, 'x', null]], updated)));
const entry = (code, buf) => Object.assign({}, JSON.parse(buf)[0], { sha256: crypto.createHash('sha256').update(buf).digest('hex') });
/** A car with de and pl built in, and a GitHub serving `files` ({ code: buffer }; a missing one: 404). */
function car(files, extra) {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'car-')), asked = [], gone = {};
    const packs = new Packs({ bundled: fakeBundled, dataDir });
    packs.toggle('de', true); packs.toggle('pl', true);
    const index = Object.assign({ schema: 1, packs: {} }, extra);
    Object.keys(files).forEach((k) => { index.packs[k] = entry(k, files[k]); });
    const get = (url) => {
        const name = url.replace(/^.*\//, '').replace('.json', '');
        asked.push(url);
        return new Promise((res, rej) => setTimeout(() => (name === 'index' ? res(Buffer.from(JSON.stringify(index))) : gone[name] ? rej(new Error('HTTP 500')) : res(files[name])), 5));
    };
    const make = (p) => new Updater({ packs: p, base: 'https://example/main/packs', dataDir, log: quietLogU(), wanted: () => p.wanted([]), get });
    return { packs, asked, gone, dataDir, u: make(packs), restart: () => { const p = new Packs({ bundled: fakeBundled, dataDir }); return { packs: p, u: make(p) }; } };
}
const told = [];
const packsAsked = (c) => c.asked.filter((x) => !/index\.json$/.test(x)).map((x) => x.replace(/^.*\//, '')).join();
const upFail = (() => {
    const c = car({ de: packBuf('de', '2026-12-02'), pl: packBuf('pl', '2026-12-02') });
    c.gone.pl = true;
    return c.u.check(false).then((s) => {
        ok(s.updated === 1 && /HTTP 500/.test(s.error) && c.u.due(), 'one pack failed: the other is kept and the check is due again');
        c.gone.pl = false; c.asked.length = 0;
        return c.u.check(false);
    }).then((s) => ok(packsAsked(c) === 'pl.json' && !s.error && !c.u.due(), 'the next check takes only the missing pack, then waits two weeks'));
})();
const upSame = (() => {
    const c = car({ de: packBuf('de', '2026-11-01'), pl: packBuf('pl', '2026-10-01') });
    c.u.log = { info: (m) => told.push(m), warn: () => {} };
    return c.u.check(true).then((s) => ok(told.join() === 'update: checked, 0 of 0 changed packs downloaded' && packsAsked(c) === '' && s.updated === 0 && !s.error, 'a pack only read again, or older than the built-in one, is not downloaded; the check is in the log'));
})();
const upChosen = (() => {
    const c = car({ de: packBuf('de', '2026-12-02'), fr: packBuf('fr', '2026-12-02') });
    const running = c.u.check(true);
    c.packs.toggle('fr', true);
    return Promise.all([running, c.u.check(true, ['fr']), c.u.check(true)]).then(() => ok(c.packs.meta('fr').src === 'update' && c.asked.length === 4, 'a pack chosen during a check is downloaded after it; a plain second check joins the first'));
})();
const upCut = (() => {
    const c = car({ de: packBuf('de', '2026-12-02', [['o1', 50, 20, 50, 'x', null], ['o2', 51, 20, 50, 'x', null]]) });
    return c.u.check(true).then(() => {
        ok(c.restart().packs.cameras(['de']).length === 2, 'a downloaded pack is used after a restart');
        const f = path.join(c.dataDir, 'packs', 'de.json');
        fs.writeFileSync(f, fs.readFileSync(f).slice(0, 40));
        const r = c.restart();
        ok(r.packs.meta('de').src === 'app' && r.packs.cameras(['de']).length === 1, 'a pack cut short by a power cut: the built-in one is used');
        return r.u.check(true).then(() => ok(r.packs.cameras(['de']).length === 2, 'and the next check downloads it again'));
    });
})();
const upCommit = (() => {
    const commit = '0123456789abcdef0123456789abcdef01234567';
    const c = car({ de: packBuf('de', '2026-12-02') }, { commit }), odd = car({ de: packBuf('de', '2026-12-02') }, { commit: '../x' }), newer = car({ de: packBuf('de', '2026-12-02') }, { schema: 2 });
    return Promise.all([c.u.check(true), odd.u.check(true), newer.u.check(true)]).then((s) => {
        ok(c.asked[1] === 'https://example/' + commit + '/packs/de.json' && odd.asked[1] === 'https://example/main/packs/de.json', 'packs come from the commit the index names, else from main');
        ok(/newer app version/.test(s[2].error) && packsAsked(newer) === '' && newer.packs.meta('de').src === 'app', 'an index in a newer format is left alone');
    });
})();
const wrongClock = car({});
wrongClock.u.state.last = Date.now() + 3000 * day;
ok(wrongClock.u.due(), 'a last check in the future (the clock was wrong): due');

// the download itself, against a server that misbehaves (http in place of https)
const http = require('http'), https = require('https'), zlib = require('zlib');
const download = require(path.join(A, 'updater')).get;
const bad = http.createServer((q, r) => {
    const name = q.url.slice(1);
    if (name === 'silent') return;
    if (name === 'loop') { r.writeHead(302, { Location: '/loop' }); r.end(); return; }
    if (name === 'moved') { r.writeHead(302, { Location: '/plain' }); r.end(); return; }
    if (name === 'trickle') { r.writeHead(200); const t = setInterval(() => r.write('x'), 20); q.socket.on('close', () => clearInterval(t)); return; }
    if (name === 'cut') { r.writeHead(200, { 'Content-Length': 1000 }); r.write('half'); setTimeout(() => q.socket.destroy(), 20); return; }
    if (name === 'bomb') { r.writeHead(200, { 'Content-Encoding': 'gzip' }); r.end(zlib.gzipSync(Buffer.alloc(40 * 1024 * 1024))); return; }
    if (name === 'badzip') { r.writeHead(200, { 'Content-Encoding': 'gzip' }); r.end('not gzip'); return; }
    if (name === 'zip') { r.writeHead(200, { 'Content-Encoding': 'gzip' }); r.end(zlib.gzipSync('cameras')); return; }
    r.writeHead(name === 'plain' ? 200 : 404); r.end('cameras');
});
const realGet = https.get;
const upNet = new Promise((res) => bad.listen(0, '127.0.0.1', res)).then(() => {
    https.get = (o, cb) => http.get(o, cb);
    const from = Date.now();
    const got = (name, ms) => download('https://127.0.0.1:' + bad.address().port + '/' + name, ms || 5000).then((b) => b.toString(), (e) => 'error: ' + e.message);
    return Promise.all([got('trickle', 300), got('silent', 300), got('cut'), got('bomb'), got('badzip'), got('loop'), got('missing'), got('plain'), got('zip'), got('moved')]).then((g) => {
        https.get = realGet;
        bad.close();
        ok(g[0] === 'error: timeout' && g[1] === 'error: timeout' && Date.now() - from < 4000, 'a download that trickles in or never answers ends at its time limit');
        ok(/^error/.test(g[2]) && g[3] === 'error: too big' && /^error/.test(g[4]) && g[5] === 'error: HTTP 302' && g[6] === 'error: HTTP 404', 'cut short, unpacking to 40 MB, broken gzip, a redirect loop, 404: an error each');
        ok(g[7] === 'cameras' && g[8] === 'cameras' && g[9] === 'cameras', 'plain, gzipped and redirected downloads arrive whole');
    });
});

// names come from the uplink's DNS server, not from the unit's resolver
const upDns = upNet.then(() => new Promise((res) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dns-')), lease = path.join(dir, 'uplink.json'), asked = [];
    const site = http.createServer((q, r) => { asked.push(q.headers.host.split(':')[0] + q.url); r.end('{}'); });
    const names = require('dgram').createSocket('udp4');
    names.on('message', (m, from) => {
        const end = m.indexOf(0, 12) + 5, head = Buffer.from(m.slice(0, 12));
        head.writeUInt16BE(0x8180, 2); head.writeUInt16BE(1, 6); head.writeUInt16BE(0, 8); head.writeUInt16BE(0, 10);
        names.send(Buffer.concat([head, m.slice(12, end), Buffer.from([0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 127, 0, 0, 1])]), from.port, from.address);
    });
    site.listen(0, '127.0.0.1', () => names.bind(0, '127.0.0.1', () => {
        const u = new Updater({ packs: P1, base: 'https://packs.invalid:' + site.address().port, dataDir: dir, log: quietLogU() });
        https.get = (o, cb) => http.get(o, cb);
        u.check(true).then((st) => {
            const offline = st.error;
            fs.writeFileSync(lease, JSON.stringify({ dns: ['127.0.0.1:' + names.address().port] }));
            return u.check(true).then((st2) => {
                https.get = realGet;
                site.close(); names.close();
                ok(offline === 'no internet in the car' && asked.join() === 'packs.invalid/index.json' && st2.error === 'no index', 'GitHub is found through the DNS of the Store\'s internet; offline says so');
            });
        }).then(res);
    }));
}));

// languages: every text in all eight, the settings translated in place
ok(Object.keys(lang.T).every((k) => lang.T[k].length === 8 && lang.T[k].every((x) => typeof x === 'string' && x)), 'every text in all 8 languages');
ok(P0.list().every((m) => m.group === 'us' || lang.LANGS.every((l) => lang.make(l).country(m.code))) && lang.make('en').country('se') === 'Sweden' && lang.make('de').country('es') === 'Spanien', 'every country named in all 8 languages');
ok(Object.keys(lang.SETTINGS).every((k) => Object.keys(lang.SETTINGS[k]).every((o) => lang.SETTINGS[k][o].length === 8)), 'every setting in all 8 languages');
const spec = JSON.parse(fs.readFileSync(path.join(A, 'app.json'), 'utf8'));
ok(spec.settings.every((s) => lang.SETTINGS[s.key] && (s.options || []).every((o) => (s.key === 'lang' && lang.LANGS.indexOf(o[0]) >= 0) || lang.SETTINGS[s.key][o[0]])), 'every setting of app.json (and its choices) has its translations');
const sch = JSON.parse(JSON.stringify(spec.settings));
lang.settings(sch, 'de');
ok(sch.find((s) => s.key === 'sound').label === 'Warnton' && sch.find((s) => s.key === 'banned').options[0][1] === 'Aus (wie vorgeschrieben)', 'settings in German');
ok(sch.find((s) => s.key === 'ukraine').label === 'Entwickelt in der Ukraine' && /^Russland ist der Aggressor/.test(sch.find((s) => s.key === 'ukraine').default), '"Made in Ukraine" row in German');
ok(lang.make('pl')('in_dist', { d: '300 m', l: 50, label: 'A4' }) === 'za 300 m, limit 50 · A4' && lang.make('xx')('camera') === 'КАМЕРА', 'filling in; an unknown language falls back to Ukrainian');

// units and zones
const badge = require(path.join(A, 'badge'));
ok(badge.fmtDist(1240, 'kmh', lang.make('de')).v === '1,2' && badge.fmtDist(1240, 'kmh', lang.make('en')).v === '1.2' && badge.fmtDist(250, 'mph', lang.make('en')).u === 'ft'
    && badge.fmtDist(3218, 'mph', lang.make('en')).v === '2.0' && badge.inUnits(40.2, 'mph') === 25, 'distances and speeds in km / mi, limit 40.2 km/h = 25 mph');

// the HUD without the car's speed / without our sign: pixels where the sign is (left) and where the speed is (row 2)
const hudA = { id: 1, dist: 500, limit: 50, speed: 72, over: 2, label: 'x', units: 'kmh', zone: false };
const px = (cv, x, y) => cv.d[(y * cv.w + x) * 4 + 3];
const lit = (cv, x0, y0, x1, y1) => { let k = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (px(cv, x, y)) k++; return k; };
const hFull = badge.draw(hudA, 'hud', {}), hNoSpeed = badge.draw(hudA, 'hud', { noSpeed: true }), hNoSign = badge.draw(hudA, 'hud', { noLimit: true });
ok(lit(hFull, 198, 88, 296, 116) > 50 && lit(hNoSpeed, 198, 112, 296, 116) === 0, 'HUD: the speed is left out with noSpeed');
ok(lit(hNoSpeed, 194, 92, 296, 104) > 200 && lit(hNoSpeed, 146, 126, 296, 150) === 0, 'HUD without the speed: the bar beside the camera, nothing below');
ok(lit(hFull, 54, 14, 70, 22) > 0 && lit(hNoSign, 54, 14, 70, 22) === 0, 'HUD: no sign with noLimit');

// the number in the middle of its sign: the dark pixels inside the white disc
const offCentre = (limit, style, cx, cy, r) => {
    const cv = badge.draw(Object.assign({}, hudA, { limit }), 'hud', { style });
    let l = 1e9, t = 1e9, right = -1, b = -1;
    for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
        if (Math.hypot(x - cx, y - cy) < r && cv.d[(y * cv.w + x) * 4] < 128) { l = Math.min(l, x); right = Math.max(right, x + 1); t = Math.min(t, y); b = Math.max(b, y + 1); }
    }
    return Math.max(Math.abs((l + right) / 2 - cx), Math.abs((t + b) / 2 - cy));
};
ok([5, 30, 50, 70, 90, 100, 130].every((k) => offCentre(k, 'classic', 62, 70, 42) <= 1 && offCentre(k, 'bmw', 67, 72, 36) <= 1), 'the number is in the middle of its sign, within a pixel');

// the styles (styles.js): every kind and case draws, in each language; the classic one is the default
const stCases = [hudA, Object.assign({}, hudA, { over: 0, speed: 40 }), Object.assign({}, hudA, { zone: true, over: 1 }),
    Object.assign({}, hudA, { limit: null }), Object.assign({}, hudA, { units: 'mph', limit: 40.2 })];
let stOk = true;
['bmw', 'minimal'].forEach((style) => ['hud', 'cluster', 'map'].forEach((k) => stCases.forEach((c) => lang.LANGS.forEach((l) => {
    [{}, { noSpeed: true }, { noLimit: true }].forEach((o) => {
        try { const cv = badge.draw(c, k, Object.assign({ style, tr: lang.make(l), phase: 0.3 }, o)); if (!lit(cv, 0, 0, cv.w, cv.h)) stOk = false; } catch (e) { stOk = false; console.log(style, k, l, e.message); }
    });
}))));
ok(stOk, 'styles: bmw and minimal draw every kind, case and language');
ok(Buffer.compare(Buffer.from(badge.draw(hudA, 'hud', { style: 'classic' }).d), Buffer.from(hFull.d)) === 0, 'style classic = the picture as before');
const near0 = Object.assign({}, hudA, { over: 0, speed: 40, dist: 400 });
const ringPx = (cv) => lit(cv, 102, 30, 108, 36);
ok(ringPx(badge.draw(near0, 'hud', { style: 'bmw' })) > 0 && ringPx(badge.draw(near0, 'hud', { style: 'minimal' })) === 0, 'bmw: the ring round the sign');
const b0 = badge.draw(hudA, 'hud', { style: 'bmw', phase: 0 }), b5 = badge.draw(hudA, 'hud', { style: 'bmw', phase: 0.5 });
ok(Buffer.compare(Buffer.from(b0.d), Buffer.from(b5.d)) !== 0, 'bmw: over the limit it breathes (the phase changes the picture)');
ok(lit(badge.draw(near0, 'hud', { style: 'minimal' }), 120, 100, 296, 120) === 0 && lit(badge.draw(hudA, 'hud', { style: 'minimal' }), 120, 100, 296, 120) > 50,
    'minimal: the camera and the speed only over the limit');
ok(require(path.join(A, 'styles')).animated('bmw', hudA) && !require(path.join(A, 'styles')).animated('minimal', hudA), 'only bmw over the limit animates');

// the HUD's camera-only look: a red ring, the camera (gone in the blink's off half), the distance; no sign, no speed
const camOn = badge.draw(hudA, 'hud', { style: 'camera' }), camOff = badge.draw(hudA, 'hud', { style: 'camera', blink: true });
const redAt = (cv, x, y) => { const i = (y * cv.w + x) * 4; return cv.d[i] > 180 && cv.d[i + 1] < 60 && cv.d[i + 3] > 0; };
ok(redAt(camOn, 60, 72 - 50) && lit(camOn, 40, 55, 80, 90) > 300 && lit(camOff, 40, 55, 80, 90) === 0, 'HUD camera style: the camera blinks inside the red ring');
ok(lit(camOn, 140, 100, 296, 150) === 0 && lit(camOn, 140, 40, 296, 96) > 300, 'HUD camera style: the distance and nothing under it (no speed)');
ok(lit(badge.draw(hudA, 'cluster', { style: 'camera' }), 0, 0, 440, 168) > 0, 'the camera style is the HUD\'s only: the cluster draws as before');

// position: other shapes a unit may send, and what the page is told when nothing fits
const P = require(path.join(A, 'position'));
ok(P.findPair('{"currentLocation":{"latitude":49.84,"longitude":24.03}}').lat === 49.84, 'position: a value sent as JSON text');
ok(P.findPair({ location: { coordinate: [49.84, 24.03, 300] } }).lon === 24.03 && P.findPair({ heading: [1, 2] }) === null, 'position: a coordinate as [lat, lon]');
const psrc = new P.PositionSource(null, quietLog, [{ iface: 'a.b.Positioning', inst: '1', name: 'currentLocation', kind: 'field' }]);
psrc._value(psrc.cands[0], { pos: { x: 1, y: 2 } });
psrc._value(psrc.cands[0], { latitude: 0, longitude: 0 });
const pst = psrc.status()[0];
ok(pst.misses === 2 && pst.zero === 1 && /= 0, 0/.test(pst.shape), 'position: misses counted, 0,0 told apart, the keys kept for the page (' + pst.shape + ')');
psrc._value(psrc.cands[0], { pos: { x: 1, y: 2 } });
ok(psrc.status()[0].shape === 'pos.x:number pos.y:number', 'position: the shape is keys only, never values');

// the car's own limit (car_limit.js)
const { CarLimit, findLimit } = require(path.join(A, 'car_limit'));
ok(findLimit(50).v === 50 && findLimit(0) === null && findLimit(255) === null && findLimit(53) === null, 'car limit: a plain number');
ok(findLimit({ speedLimit: { value: 70 }, unit: 1, status: 2 }).v === 70 && findLimit({ signType: 3, speedLimitValue: 90 }).v === 90, 'car limit: inside a struct');
ok(findLimit({ counter: 40, distanceToSign: 100 }) === null && findLimit({ a: 35, b: 10, c: 20, d: 1 }) === null, 'car limit: no guess among unnamed numbers');
const clHandlers = {};
const cl = new CarLimit({ watch: (i, inst, h) => { Object.assign(clHandlers, h); return Promise.resolve({}); } }, quietLog,
    [{ iface: 'de.bmw.x.SpeedLimitInfo', inst: '1', name: 'speedLimit', kind: 'field' }]).start();
ok(!cl.shows(50), 'car limit: nothing before the car says anything');
clHandlers.speedLimit({ value: 50 });
ok(cl.shows(50) && !cl.shows(70) && cl.status()[0].value === 50, 'car limit: the same limit is seen');
clHandlers.speedLimit({ value: 30 });
ok(cl.shows(48.3, 'mph') && !cl.shows(48.3, 'kmh') && !cl.shows(50, 'kmh'), 'car limit: 30 mph = a 48 km/h camera, in mph countries only');
clHandlers.speedLimit({ value: 50 });
ok(!cl.shows(48.3, 'mph') && !cl.shows(80, 'kmh') && cl.shows(80.5, 'mph'), 'car limit: 50 is not a 30 mph camera nor an 80 km/h one');
clHandlers.speedLimit({ value: 0 });
ok(!cl.shows(50) && cl.values().length === 0, 'car limit: 0 = no limit known');

// a limit taken from the road (the 7th element of a row) is told apart from the camera's own
const roadPacks = new Packs({ bundled: { json: (n) => (n === 'index.json' ? { packs: { gb: { iso: 'GB', units: 'mph' } } }
    : [{}, ['o1', 52.9, -1.5, 64.4, 'x', null, 1], ['o2', 52.8, -1.5, 48.3, 'y', null]]) } });
ok(roadPacks.cameras(['gb']).map((c) => c.limit + ':' + c.roadLimit).join() === '64.4:true,48.3:false', 'packs: the road\'s limit is marked');

const { AlertEngine } = require(path.join(A, 'alerts'));
// drives of [bearing, metres, km/h] legs, a fix a second: what is shown at each
const driven = (cams, legs) => {
    const e = new AlertEngine(cams, { lead: 20, minWarn: 300, maxWarn: 1200 }), out = [];
    let p = { lat: 47, lon: 2 }, t = 0;
    legs.forEach((l) => { for (let left = l[1]; left > 0; left -= l[2] / 3.6) { p = geo.offset(p.lat, p.lon, l[0], l[2] / 3.6); t += 1000; const a = e.update({ lat: p.lat, lon: p.lon, t }, l[2]); out.push({ p, id: a && a.id }); } });
    return (id, from, to) => { const c = cams.find((k) => k.id === id); return out.filter((o) => { const d = geo.distance(o.p.lat, o.p.lon, c.lat, c.lon); return d >= from && d < to; }).map((o) => o.id); };
};
const camAt = (id, legs, more) => Object.assign({ id, limit: 50 }, more, legs.reduce((q, l) => geo.offset(q.lat, q.lon, l[0], l[1]), { lat: 47, lon: 2 }));
const slowing = driven([camAt('f', [[0, 5000]], { limit: 110, legal: 'zones' })], [[0, 1600, 112], [0, 3300, 108]]);
ok(slowing('f', 100, 3900).every((id) => id === 'f'), 'alerts: a danger zone stays when the car slows under 110 km/h');
const round = driven([camAt('r', [[0, 520], [90, 150]])], [[0, 500, 48], [280, 12, 25], [320, 14, 25], [0, 16, 25], [45, 16, 25], [90, 14, 25], [100, 14, 25], [90, 250, 48]]);
ok(round('r', 0, 90).some((id) => id === 'r'), 'alerts: a camera just past a roundabout is not lost while the car turns away from it');
const hairpin = driven([camAt('h', [[0, 400], [90, 30], [180, 150], [90, 30], [0, 330]])], [[0, 400, 40], [90, 30, 20], [180, 150, 40], [90, 30, 20], [0, 600, 40]]);
ok(hairpin('h', 0, 90).some((id) => id === 'h'), 'alerts: after a hairpin the camera warns again');
const slip = driven([camAt('m', [[0, 1920]], { limit: 112.7 }), camAt('s', [[0, 1500], [15, 450]], { limit: 48.3 })], [[0, 1500, 110], [15, 250, 80], [15, 400, 50]]);
ok(slip('s', 100, 250).some((id) => id === 's'), 'alerts: a slip road\'s camera takes over from the motorway\'s');
const passed = driven([camAt('p', [[0, 1000]])], [[0, 1600, 60]]);
ok(passed('p', 30, 290).filter((id) => id === 'p').length >= 15 && driven([camAt('p', [[0, 1000]])], [[0, 1100, 60], [180, 400, 60]])('p', 100, 300).slice(-10).every((id) => id === null), 'alerts: a passed camera is quiet, also when the car turns back');

// the button bar as the head unit lays it out (Settings is a tab in the header)
const { HMI7 } = require(path.join(A, '..', '..', 'kit', 'runtime', 'display'));
const { Recorder } = require(path.join(A, '..', '..', 'kit', 'runtime', 'record'));
const barLang = require(path.join(A, 'lang')), ruler = new Recorder(1, 1);
const wide = barLang.LANGS.filter((l) => ['btn_test', 'btn_db', 'btn_sound', 'btn_audio'].reduce((x, k) =>
    x + HMI7.btn.pad + ruler.textWidth(barLang.make(l)(k), HMI7.btn.size, { font: 'label' }) * HMI7.btn.k, HMI7.btn.x) > HMI7.screen.w);
ok(!wide.length, 'the buttons fit the screen in every language ' + wide.join());

// the speed between GPS fixes, for a car that sends none
const { FixSpeed } = require(path.join(A, 'position'));
const fs1 = new FixSpeed();
let at = { lat: 52.9, lon: -1.5 };
for (let i = 0; i <= 10; i++) { fs1.feed({ lat: at.lat, lon: at.lon, t: i * 1000 }); at = geo.offset(at.lat, at.lon, 90, 14); }
ok(Math.abs(fs1.now(10500) - 50.4) < 1 && fs1.now(20000) === 0, 'speed from GPS: 50 km/h; none when the fixes stop');

// a camera on a road across the car's is not the car's; without a known road it warns as before
const toCamera = (course) => {
    const e = new AlertEngine([{ id: 1, lat: 52.9, lon: -1.5, limit: 50, course }], {});
    return [0, 1, 2, 3].map((i) => e.update({ lat: 52.898 + i * 0.0003, lon: -1.5, t: i * 1000 }, 50)).some(Boolean);
};
ok(toCamera(5) && toCamera(175) && toCamera(undefined) && !toCamera(90), 'alerts: a camera on a crossing road stays quiet');

// average speed sections: 4 km east, half at 80 and half at 120 km/h
const { Sections, hold } = require(path.join(A, 'sections'));
const secEnd = geo.offset(52, 0, 90, 4000);
const secOne = (directed) => { const s = new Sections(); s.set([{ id: 's', path: [[52, 0], [52, 0.03], [secEnd.lat, secEnd.lon]], directed, cams: [] }]); return s; };
const driveSec = (s, from, to, kmh, side) => {
    const out = [], dir = to > from ? 1 : -1;
    let x = from, t = 0;
    while ((to - x) * dir > 0) {
        const v = kmh(x), q = geo.offset(52, 0, 90, x), p = side ? geo.offset(q.lat, q.lon, 0, side(x)) : q;
        out.push({ x, r: s.update({ lat: p.lat, lon: p.lon, t }, v, dir > 0 ? 90 : 270) });
        x += dir * v / 3.6; t += 1000;
    }
    return out;
};
const slowFast = (x) => (x < 2000 ? 80 : 120);
let sr = driveSec(secOne(true), -300, 4300, slowFast);
const lastIn = sr.filter((e) => e.r).pop();
ok(sr.every((e) => !!e.r === (e.x > 0 && e.x < 3999)), 'section: measured from its start to its end');
ok(Math.abs(lastIn.r.avg - 96) < 1 && lastIn.r.left < 40, 'section: 80 then 120 km/h is 96 on average, not 100');
ok(Math.abs(sr.filter((e) => e.x > 1000)[0].r.avg - 80) < 0.5, 'section: 80 while driven at 80');
ok(driveSec(secOne(true), 4300, -300, slowFast).every((e) => !e.r) && driveSec(secOne(false), 4300, -300, slowFast).some((e) => e.r), 'section: the other way only when it is measured both ways');
ok(driveSec(secOne(true), 1500, 4300, slowFast).every((e) => !e.r), 'section: joined on the way is not measured');
ok(driveSec(secOne(true), -300, 4300, slowFast, (x) => (x > 1500 ? Math.min(400, x - 1500) : 0)).filter((e) => e.x > 1800).every((e) => !e.r), 'section: over when the car leaves the road');
const h1 = hold({ len: 4000, left: 2000, avg: 100 }, 90);
ok(Math.abs(4000 / (2000 / 100 + 2000 / h1) - 90) < 0.01 && h1 < 90, 'section: the speed to hold ends exactly at the limit (' + Math.round(h1) + ')');
ok(hold({ len: 4000, left: 2000, avg: 88 }, 90) === null && hold({ len: 4000, left: 200, avg: 120 }, 90) === null && hold({ len: 4000, left: 2000, avg: 100 }, null) === null, 'section: no advice within the limit, or when only crawling would do');
const tunnel = secOne(true);
driveSec(tunnel, -300, 1000, () => 100);
const outOf = geo.offset(52, 0, 90, 3000), before = tunnel.on;
const after = tunnel.update({ lat: outOf.lat, lon: outOf.lon, t: before.t + (3000 - before.s) / (100 / 3.6) * 1000 }, 100, 90);
ok(after && Math.abs(after.avg - 100) < 1, 'section: goes on after a tunnel without a position');

ok(['ENGLISCH__UK', 'DEUTSCH', 'SPANISCH__US', 'PORTUGIESISCH', 255].map(lang.forCar).join() === 'en,de,es,en,en', 'language: the BMW\'s own, English for one the app lacks');

// entering a country: told once two looks agree, not the first time ever, not again within the hour
const { Border, LIMITS } = require(path.join(A, 'borders'));
const bf = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'speedcam-border-')), 'country.txt');
const bd = new Border(bf);
const walk = (list, t0) => list.map((c, i) => bd.at(c, t0 + i * 30000));
ok(walk(['gb', 'gb', 'gb'], 0).every((x) => x === null), 'border: the first country ever is not told');
ok(walk(['fr', 'gb', 'fr', 'fr', 'fr'], 1e6).join() === ',,,fr,', 'border: France, once, after two looks in a row');
ok(walk(['es', 'es', 'fr', 'fr'], 2e6).join() === ',es,,', 'border: back within the hour is not told again');
ok(new Border(bf).code === 'fr', 'border: the country is kept for the next start');
ok(Object.keys(P0.index).filter((k) => P0.meta(k).group !== 'us' && !LIMITS[k]).sort().join() === 'cy,li,mc,me,mk,mt,xk', 'border: every country has its limits but those without a confirmed figure');

// red from the speed a fixed camera of that country usually fines
const { isFine, example } = require(path.join(A, 'fines'));
const mph = (v) => v * 1.609344;
ok([[20, 24], [30, 35], [40, 46], [50, 57], [60, 68], [70, 79]].every((r) => isFine(mph(r[1]), mph(r[0]), 'GB') && !isFine(mph(r[1] - 1), mph(r[0]), 'GB')),
    'fines: the UK police table (30 mph: from 35)');
ok([['UA', 50, 70], ['FR', 50, 55], ['FR', 130, 136], ['ES', 120, 126], ['PT', 50, 55], ['IT', 50, 55], ['NL', 50, 56], ['PL', 50, 60], ['SE', 50, 53], [undefined, 50, 53], ['US-NY', 50, 70]]
    .every((r) => !isFine(r[2], r[1], r[0]) && isFine(r[2] + 1, r[1], r[0])), 'fines: each country its own, the smallest tolerance where unknown');
const inMph = (iso, units, k) => { const e = example(iso, units); return [e.limit].concat(e.speeds).map((v) => Math.round(v / k)).join(); };
ok(inMph('GB', 'mph', 1.609344) === '30,25,32,35' && inMph('UA', 'kmh', 1) === '50,45,52,71' && inMph('FR', 'kmh', 1) === '50,45,52,56', 'fines: the test warning shows the country\'s own numbers');
const redIn = (iso) => new AlertEngine([], {})._over(60, 50, iso);
ok(redIn('UA') === 1 && redIn('FR') === 2, 'fines: 60 at a limit of 50 is amber in Ukraine, red in France');

// the Store's page: what is new in this version, in English and the other 7 languages
const newIn = (s) => typeof s === 'string' && s.indexOf(spec.version) > 0 && s.length <= 1000;
ok(newIn(spec.description) && ['uk', 'de', 'pl', 'fr', 'it', 'es', 'cs'].every((c) => spec.texts && spec.texts[c] && newIn(spec.texts[c].description)),
    'the Store description says what is new in ' + spec.version + ' in all 8 languages');
const eng = new AlertEngine([{ id: 'fr:1', lat: 48.85, lon: 2.35, limit: 50, legal: 'zones' }, { id: 'pl:1', lat: 52.2, lon: 21, limit: 50, legal: 'ok' }], () => ({ lead: 20, minWarn: 300 }));
ok(eng.warnFor({ legal: 'zones' }, 90) === 2000 && eng.warnFor({ legal: 'zones' }, 130) === 4000 && eng.warnFor({ legal: 'ok' }, 90) === 500, 'a danger zone starts 2 km (4 km on a motorway) before the camera');
['ok', 'banned', 'zones'].forEach((m) => ok(fs.readFileSync(path.join(__dirname, '..', '..', 'tools', 'speedcam_ua', 'countries.py'), 'utf8').indexOf("'" + m + "'") > 0, 'countries.py uses legal mode ' + m));

// the chime: a WAV, and the AudioManager / MediaPlayer steps with a fake bus
const { Chime, wav, STYLES } = require(path.join(A, 'chime'));
Object.keys(STYLES).forEach((k) => {
    const b = wav(1, k);
    let pk = 0;
    for (let i = 44; i < b.length; i += 4) pk = Math.max(pk, Math.abs(b.readInt16LE(i)));
    ok(b.length === 44 + Math.round(48000 * STYLES[k].len) * 4 && pk > 26000 && pk <= 26214, 'sound "' + k + '": ' + STYLES[k].len + ' s, peak ' + pk);
});
const w = wav(0.5);
let peak = 0;
for (let i = 44; i < w.length; i += 2) peak = Math.max(peak, Math.abs(w.readInt16LE(i)));
ok(w.toString('ascii', 0, 4) === 'RIFF' && w.readUInt32LE(24) === 48000 && w.length === 44 + 24000 * 4 && peak > 5000 && peak <= 32767 * 0.8 * 0.5 + 1,
    'chime WAV: 0.5 s, 48 kHz stereo, at the volume (peak ' + peak + ')');
function fakeBus(o) {
    const calls = [];
    let conns = (o.prev || []).slice();
    return {
        calls,
        proxy: (iface, inst) => Promise.resolve({ iface, inst }),
        onAvailable: (p, fn) => { if (!(o.noPlayer && /MediaPlayer/.test(p.iface))) setTimeout(() => fn(true), 1); return Promise.resolve(); },
        call: (p, m, a) => {
            calls.push(m + (a && a.sourceID !== undefined ? ' ' + a.sourceID + '>' + a.sinkID : '') + (a && a.mainConnectionID !== undefined ? ' ' + a.mainConnectionID : '')
                + (m === 'playFile' ? ' ' + p.inst : ''));
            if (m === 'getListMainSources') return Promise.resolve({ listMainSources: [{ sourceID: 1048, name: 'OAPGenericOverlay' }, { sourceID: 1046, name: 'OAPGenericMedia' }] });
            if (m === 'getListMainConnections') return Promise.resolve({ listMainConnections: conns });
            if (m === 'connect') {
                if (o.refuse) return Promise.resolve({ amError: 'E_NOT_POSSIBLE' });
                conns = conns.filter((c) => c.sinkID !== a.sinkID).concat([{ mainConnectionID: 77, sourceID: a.sourceID, sinkID: a.sinkID, connectionState: 2 }]);
                return Promise.resolve({ amError: 'E_OK', mainConnectionID: 77 });
            }
            if (m === 'disconnect') { conns = conns.filter((c) => c.mainConnectionID !== a.mainConnectionID); return Promise.resolve({ amError: 'E_OK' }); }
            return Promise.resolve({});
        },
    };
}
const tmpD = fs.mkdtempSync(path.join(os.tmpdir(), 'chime-'));
const chimeRuns = [
    ['overlay', {}, (c, l) => c.join() === 'getListMainSources,getListMainConnections,connect 1048>1024,getListMainConnections,playFile OapGenericOverlay,disconnect 77' && l.ok],
    ['media', { prev: [{ mainConnectionID: 5, sourceID: 1, sinkID: 1024, connectionState: 2 }] },
        (c, l) => /connect 1046>1024,.*playFile OapGenericMedia,disconnect 77,connect 1>1024$/.test(c.join()) && l.ok],
    ['overlay', { refuse: true }, (c, l) => !/playFile|disconnect/.test(c.join()) && !l.ok && /refused/.test(l.steps[0])],
    ['interrupt', { noPlayer: true }, (c, l) => /connect 1047>1024/.test(c.join()) && /disconnect 77$/.test(c.join()) && !l.ok && /not offered/.test(l.steps.join())],
];
const chimeDone = chimeRuns.map((r) => {
    const bus = fakeBus(r[1]);
    const dd = fs.mkdtempSync(path.join(tmpD, 'd-'));
    const ch = new Chime(bus, quietLog, { scale: 0.01, tmpDir: tmpD, dataDir: dd });
    return ch.play(r[0], 0.7).then((last) => {
        ok(r[2](bus.calls, last) && !fs.existsSync(path.join(dd, 'chime-connection.json')),
            'chime ' + r[0] + (r[1].refuse ? ' refused' : r[1].noPlayer ? ' without its player' : '') + ': ' + bus.calls.join(', '));
    });
});
setTimeout(() => {
    ok(pr.done && pr.sources.length === 1 && pr.sources[0].name === 'MediaPlayer' && pr.sinks[0].id === 1024 && pr.tries === 3 && !pr.error,
        'audio probe retries until the audio manager answers (' + pr.tries + ' tries)');
    Promise.all(chimeDone.concat([upd, upFail, upSame, upChosen, upCut, upCommit, upDns])).then(() => console.log('unit: ' + n + ' checks passed'));
}, 400);
