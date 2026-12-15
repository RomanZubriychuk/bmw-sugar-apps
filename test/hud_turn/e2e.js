'use strict';
/**
 * End-to-end test on the PC: the Store's build step with a made-up interface catalog, the built app in the kit's
 * stubbed head unit, a fake cluster-render, and a drive up to a right turn as the navigation's route box sends it.
 *
 *   node test/hud_turn/e2e.js [outDir]     (exit code 1 on a failed check; pictures in outDir, default preview/hud_turn)
 */
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'preview', 'hud_turn'));
const TMP = fs.mkdtempSync('/tmp/hud-turn-e2e-');
const LIST_IFACE = 'de.bmw.infotainment.navigation.guidance.GuidanceEventList';
const GUIDE_IFACE = 'de.bmw.infotainment.navigation.guidance.Guidance';
const fails = [];
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) fails.push(what); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const catalog = {
    interfaces: {
        // as in the car (2026-12-14): the box's service also has registeredViews and viewsChanged, listed first
        [LIST_IFACE]: { serviceId: 0xFB1B, version: 5, fields: { registeredViews: { dataRef: 'Screens', getter: { id: 9 }, notifier: { id: 10 } } },
            events: { viewsChanged: { arguments: [{ dataRef: 'Screens' }] }, guidanceEventList: { arguments: [{ dataRef: 'Screens' }] } },
            // the content read by a call on that firmware
            methods: { getViewContent: { id: 11, inArgs: [{ name: 'viewName', dataRef: 'String' }], outArgs: [{ name: 'content', dataRef: 'Screens' }] },
                queryContent: { id: 13, inArgs: [{ name: 'viewConfigs', dataRef: 'ViewConfigs' }] },
                setViewConfig: { id: 12, inArgs: [{ name: 'viewName', dataRef: 'String' }] } } },
        [GUIDE_IFACE]: { serviceId: 0xFB1A, version: 7, fields: {
            guidanceState: { dataRef: 'UInt32', getter: { id: 1 }, notifier: { id: 2 } },
            guidingProvider: { dataRef: 'UInt32', getter: { id: 3 }, notifier: { id: 4 } },
            voiceGuidanceSetting: { dataRef: 'UInt32', getter: { id: 5 }, notifier: { id: 6 } },
        } },
        // the phone's guidance elsewhere (0.5.1 looks for it)
        'de.bmw.infotainment.connectivity.AndroidAutoNavigation': { serviceId: 0x5A01, version: 1, fields: {
            nextTurnEvent: { dataRef: 'UInt32', getter: { id: 1 }, notifier: { id: 2 } }, voiceGuidanceEnabled: { dataRef: 'UInt32', getter: { id: 3 } } } },
        'de.bmw.infotainment.connectivity.AndroidAutoProjectedManager': { serviceId: 0x5A02, version: 1, fields: {
            projectedGuidanceActive: { dataRef: 'Boolean', getter: { id: 1 }, notifier: { id: 2 } } } },
        'de.bmw.infotainment.hmi.RICServiceGuidance': { serviceId: 0x5A03, version: 1, methods: {
            ric_setManeuverData: { id: 1, inArgs: [{ name: 'data', dataRef: 'ViewConfig' }] } } },
        'de.bmw.infotainment.navigation.poi.PoiSearch': { serviceId: 2, version: 1, fields: { results: { dataRef: 'UInt32', getter: { id: 6 } } } },
        'de.bmw.infotainment.vehicle.Vehicle2': { serviceId: 4, version: 1, fields: { statusCarSpeed2: { dataRef: 'Spd', getter: { id: 7 }, notifier: { id: 8 } } } },
    },
    instanceIDs: {
        [LIST_IFACE]: { IC: 128, CID: 129 }, [GUIDE_IFACE]: { Main_Instance: 128 },
        'de.bmw.infotainment.navigation.poi.PoiSearch': { Main_Instance: 1 }, 'de.bmw.infotainment.connectivity.AndroidAutoNavigation': { 1: 1 },
        'de.bmw.infotainment.connectivity.AndroidAutoProjectedManager': { 1: 1 }, 'de.bmw.infotainment.hmi.RICServiceGuidance': { 1: 1 }, 'de.bmw.infotainment.vehicle.Vehicle2': { 1: 1 },
    },
    datatypes: {
        Screens: { type: 'array', elementDataRef: 'UInt8' },
        ViewConfigs: { type: 'array', elementDataRef: 'ViewConfig' },
        ViewConfig: { type: 'struct', members: [{ name: 'viewId', dataRef: 'String' }, { name: 'width', dataRef: 'UInt16' }] },
        Spd: { type: 'struct', members: [{ name: 'speedVehicleCentreOfGravity', dataRef: 'UInt16' }] },
    },
};

// a route box payload, as unit.js makes it
const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32BE(v >>> 0, 0); return b; };
const str = (s) => { const t = Buffer.from(s, 'utf8'); return Buffer.concat([u32(t.length + 4), Buffer.from([0xef, 0xbb, 0xbf]), t, Buffer.from([0])]); };
function box(dist, dir, text) {
    const tail = Buffer.alloc(40); tail.writeUInt32BE(4, 20); tail.writeUInt32BE(1, 24);
    const f64 = Buffer.alloc(8); f64.writeDoubleBE(1.0, 0);
    const body = Buffer.concat([Buffer.alloc(33), str(dist), u32(4), f64, u32(0), u32(0), u32(1), str(text), tail, u32(dir), u32(4), u32(1), Buffer.alloc(4)]);
    const ev = Buffer.concat([u32(body.length), u32(2), body]);
    return Buffer.concat([u32(0), str('IC.RB.Main'), u32(1), u32(0), u32(0), Buffer.from([1]), u32(ev.length), ev]);
}

async function main() {
    fs.mkdirSync(OUT, { recursive: true });
    cp.execSync('tar -C "' + ROOT + '" --exclude=.git --exclude=dist --exclude=preview --exclude="apps/*/kit" --exclude="apps/speedcam_ua/packs" -cf - . | tar -C "' + TMP + '" -xf -');
    fs.writeFileSync(path.join(TMP, 'catalog.json'), JSON.stringify(catalog));
    const build = cp.execSync('python3 tools/store_build.py --preview-only hud_turn', {
        cwd: TMP, env: Object.assign({}, process.env, { MGU_SOMEIP_CATALOG: path.join(TMP, 'catalog.json') }) }).toString();
    console.log(build.trim().split('\n').map((l) => '  | ' + l).join('\n'));
    const cands = require(path.join(TMP, 'apps', 'hud_turn', 'guidance_candidates.js')).list;
    check(cands[0] && cands[0].iface === LIST_IFACE && cands[0].name === 'guidanceEventList' && cands[0].inst === 'IC' && cands[0].role === 'list', 'store_build finds the route box, instance 0x80');
    check(cands.some((c) => c.name === 'guidanceState' && c.role === 'state') && !cands.some((c) => /voice|results/.test(c.name)), 'and the guidance state, not the decoys');
    const gc = require(path.join(TMP, 'apps', 'hud_turn', 'guidance_candidates.js'));
    check(cands.findIndex((c) => c.name === 'registeredViews') > cands.findIndex((c) => c.name === 'guidanceEventList'), 'registeredViews / viewsChanged after the event list');
    check((gc.members || []).indexOf('GuidanceEventList.registeredViews:F') >= 0 && gc.members.indexOf('GuidanceEventList.guidanceEventList:E') >= 0, 'the services\' members listed for the page');
    const spec = JSON.parse(fs.readFileSync(path.join(TMP, 'apps', 'hud_turn', 'app.json'), 'utf8'));
    check(gc.calls && gc.calls.inst === 'IC' && gc.calls.methods.getViewContent && gc.calls.methods.getViewContent.in[0].value === '$VIEW' && !gc.calls.methods.setViewConfig, 'the read calls listed with their arguments, not the setters');
    check(spec.signals[LIST_IFACE] && (spec.signals[LIST_IFACE]._methods || []).join() === 'getViewContent,queryContent', 'app.json allows the read calls');
    check(JSON.stringify(gc.calls.methods.queryContent.in[0].value) === '[{"viewId":"$VIEW","width":0}]', 'a call\'s argument skeleton from the datatypes');
    check(cands.some((c) => c.role === 'probe' && c.name === 'nextTurnEvent') && !cands.some((c) => c.name === 'voiceGuidanceEnabled')
        && (gc.probes || []).indexOf('AndroidAutoNavigation.nextTurnEvent:F') >= 0, 'other turn-like members watched and listed (the phone\'s guidance)');
    check(cands.some((c) => c.role === 'state' && c.name === 'projectedGuidanceActive')
        && (gc.projection || []).some((n) => /^RICServiceGuidance#5A03\.ric_setManeuverData:M\(ViewConfig\)$/.test(n)), 'the projection\'s state watched; the cluster\'s guidance calls listed with their types ' + JSON.stringify(gc.projection));
    check(spec.signals[LIST_IFACE] && spec.signals[LIST_IFACE]._broadcasts.indexOf('guidanceEventList') >= 0 && spec.signals[LIST_IFACE]._instances === 'IC', 'app.json gets the event, optional');

    const stage = path.join(TMP, 'dist', 'hud_turn');
    const specPath = path.join(stage, 'source', 'javascript', 'kit', 'app-spec.json');
    const rt = JSON.parse(fs.readFileSync(specPath, 'utf8'));
    const sockPath = path.join(TMP, 'render.sock');
    rt.config.socketPath = sockPath;
    fs.writeFileSync(specPath, JSON.stringify(rt));
    const srv = await require('../lib/fake_cluster_render').start(sockPath);
    const js = path.join(stage, 'source', 'javascript');
    const { Canvas } = require(path.join(js, 'kit', 'canvas'));
    const { headUnit } = require(path.join(TMP, 'kit', 'tools', 'hu-stub'));
    let page = null;
    const logLines = [];
    const log = { info: (m) => logLines.push(m), warn: (m) => console.log('  warn: ' + m), error: (m, e) => console.log('  error: ' + m + ' ' + (e && e.stack || e || '')), debug: () => {} };
    fs.mkdirSync(path.join(TMP, 'data'), { recursive: true });
    // the drive below starts from the neon band and steps through the styles from it (green wave chevrons are the default since 0.10.4)
    const hu = headUnit(stage, { dataDir: path.join(TMP, 'data'), fresh: true, sets: { style: 'ribbon', color: 'cyan' }, image: (name, cv) => { page = cv; }, log });
    const defs = {};
    JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', 'hud_turn', 'app.json'), 'utf8')).settings.forEach((x) => { defs[x.key] = x.default; });
    check(defs.style === 'chevrons' && defs.color === 'green' && defs.pulse === 'wave' && defs.flow === true, 'the default look: green chevrons with a wave of light');
    const subs = {};
    hu.ctx.signals = { watch: async (iface, inst, handlers) => { (subs[iface] = subs[iface] || []).push(handlers); return { iface, available: true, error: null }; } };
    hu.ctx.log = log;
    hu.ui.text = async () => {};
    const feed = (iface, field, v) => (subs[iface] || []).forEach((h) => { if (h[field]) h[field](v); });
    hu.start();
    await sleep(600);
    const hudLayer = () => Array.from(srv.layers.values()).find((l) => l.target === 'hud' && l.kind === 'image');
    const meshLayer = () => Array.from(srv.layers.values()).find((l) => l.target === 'hud' && l.kind === 'mesh');
    const snap = (name) => {
        const l = hudLayer();
        if (!l || !l.px) return;
        const cv = new Canvas(l.iw, l.ih).clear('#000000');
        for (let i = 0; i < l.px.length; i += 4) { const a = l.px[i + 3] / 255; for (let c = 0; c < 3; c++) cv.d[i + c] = Math.round(l.px[i + c] * a); cv.d[i + 3] = 255; }
        fs.writeFileSync(path.join(OUT, name + '.png'), cv.png());
    };
    check(srv.log.some((m) => m.op === 'hello'), 'the app connected to cluster-render');
    check(!hudLayer() || !hudLayer().visible, 'nothing on the HUD without a route');

    // 50 km/h up to a right turn: the box sends 600, 500 ... 0 m, every 50 m
    const bends = [];
    for (let d = 600; d >= 0; d -= 50) {
        feed(LIST_IFACE, 'guidanceEventList', box(String(d), 5, 'Horodotska St'));
        feed('de.bmw.infotainment.vehicle.Vehicle2', 'statusCarSpeed2', { speedVehicleCentreOfGravity: Math.round(50 / 0.015625) });
        await sleep(700);
        const l = hudLayer();
        bends.push([d, !!(l && l.visible)]);
        if ([400, 250, 150, 100, 50, 0].indexOf(d) >= 0) snap('drive_' + d + 'm');
        if (d === 50) {
            const g = meshLayer(), p = g && g.parts;
            check(g && g.visible && p[1] && p[2] && p[3], 'the GPU arrow: a mesh layer of three parts, shown');
            check(p && p[2].vertices === 576 && p[3].vertices === 9 && p[2].indices > 0, 'its geometry went');
            check(p && p[2].uniforms.u_path && p[2].uniforms.u_path.length === 384 && p[3].uniforms.u_head, 'the way and the head as uniforms');
            check(p && p[3].uniforms.u_head[2] > 0.3, 'the head points right at 50 m (' + (p && p[3].uniforms.u_head) + ')');
            check(g && hudLayer() && g.x === hudLayer().x && g.w === hudLayer().w, 'the mesh lies over the picture');
        }
        if (d === 150) { page = null; await hu.loopFn(); if (page) fs.writeFileSync(path.join(OUT, 'page_driving.png'), page.png()); }
    }
    check(bends.find((b) => b[0] === 600)[1], 'shown from 600 m (the default shows from 800 m)');
    check(bends.find((b) => b[0] === 300)[1] && bends.find((b) => b[0] === 50)[1], 'shown on the way in');
    check(logLines.some((l) => /guidance: turn 90° in/.test(l)), 'the log names the manoeuvre');

    // the box empties: gone after a moment
    feed(LIST_IFACE, 'guidanceEventList', Buffer.concat([u32(0), str('IC.RB.Main'), u32(1), u32(0), u32(0), Buffer.from([0]), u32(0)]));
    await sleep(3600);
    feed(LIST_IFACE, 'guidanceEventList', Buffer.concat([u32(0), str('IC.RB.Main'), u32(1), u32(0), u32(0), Buffer.from([0]), u32(0)]));
    await sleep(400);
    check(!hudLayer().visible && !meshLayer().visible, 'gone when the box empties (picture and GPU arrow)');

    // the test button and every style
    hu.handlers.BTN_TEST();
    await sleep(9000);
    check(hudLayer().visible, 'the test button shows a turn');
    snap('test_right_200m');
    page = null; await hu.loopFn(); if (page) fs.writeFileSync(path.join(OUT, 'page_test.png'), page.png());
    check(!!page, 'the page draws');
    hu.handlers.BTN_DIAG();
    page = null; await hu.loopFn(); if (page) fs.writeFileSync(path.join(OUT, 'page_diag.png'), page.png());
    check(!!page, 'the diagnostics page draws');
    hu.handlers.BTN_DIAG();
    page = null; await hu.loopFn(); if (page) fs.writeFileSync(path.join(OUT, 'page_qr.png'), page.png());
    check(!!page, 'the QR report draws');
    // read back when the decoder's library is there (pip install zxing-cpp pillow)
    try {
        const out = require('child_process').execFileSync('python3', [path.join(__dirname, '../../tools/hud_turn/qr_decode.py'), path.join(OUT, 'page_qr.png')], { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
        check(/hud_turn-report/.test(out) && /== app/.test(out) && /guide /.test(out), 'the QR report reads back: ' + out.split('\n').slice(0, 2).join(' | '));
    } catch (e) { console.log('skip the QR read-back: ' + String(e.message).split('\n')[0]); }
    hu.handlers.BTN_DIAG();
    for (let i = 0; i < 4; i++) {
        hu.handlers.BTN_STYLE();
        await sleep(400);
        snap('style_' + (i + 2));
        if (i === 0) {
            // chevrons: their run goes to the GPU with every tick (0.4.1; a renderer animation did not play in the car)
            const ph = () => { const p = meshLayer().parts[4]; return p && p.uniforms.u_phase ? p.uniforms.u_phase[0] : null; };
            const a = ph();
            await sleep(230);
            const b = ph();
            check(a !== null && b !== null && a !== b && meshLayer().parts[4].uniforms.u_chev[2] === 1, 'chevrons move: u_phase ' + a + ' -> ' + b);
        }
    }
    console.log(fails.length ? fails.length + ' failed' : 'all passed');
    process.exit(fails.length ? 1 : 0);
}

main().catch((e) => { console.log(e && e.stack || e); process.exit(1); });
