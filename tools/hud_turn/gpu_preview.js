'use strict';
/**
 * node tools/hud_turn/gpu_preview.js [outDir] - the GPU arrow (apps/hud_turn/gpu.js) drawn by a real GPU on the PC:
 * its shaders, geometry and uniforms in WebGL (GLSL ES 1.00, as the car's) in headless Chromium through Playwright,
 * over the rest of the picture from the CPU, as cluster-render puts the mesh layer over the image layer.
 * Writes gpu_<style>.png (frames side by side: CPU above, GPU below) and gpu_<style>.gif with Pillow, and fails
 * when a shader does not compile. Default outDir: preview/hud_turn/gpu. Nothing here runs in the car.
 */
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const scene = require('../../apps/hud_turn/scene');
const gpu = require('../../apps/hud_turn/gpu');
const { picture } = require('../../apps/hud_turn/picture');
const { CASES } = require('../../apps/hud_turn/demo');

const OUT = path.resolve(process.argv[2] || path.join(__dirname, '..', '..', 'preview', 'hud_turn', 'gpu'));
const PICK = [0, 5, 8, 4];
const STYLES = (process.env.STYLES || 'ribbon,chevrons,solid,minimal,street').split(',');
const [W, H] = scene.SIZE;

function frames(style, n) {
    const out = [];
    PICK.forEach((ci) => {
        const c = CASES[ci], bender = new scene.Bender(90);
        bender.reset(scene.targetBend(450, c.m, 'steps'));
        for (let i = 0; i <= n; i++) {
            const d = Math.max(0, 450 - i * 450 / (n - 4)), t = i * 100;
            const bend = bender.step(scene.targetBend(d, c.m, 'steps'), 1 + t * (60 / n));
            const m = Object.assign({ dist: d }, c.m);
            if (m.next) m.next = Object.assign({ dist: d + m.next.gap }, m.next);
            const view = { m, dist: d, bend, phase: (i % 10) / 10 }, look = { style, color: 'cyan' };
            const sh = gpu.shape(scene.wayOf(view, look), style);
            out.push({
                cpu: picture(view, look).png().toString('base64'),
                decor: picture(view, Object.assign({ arrow: false }, look)).png().toString('base64'),
                sh, mode: { ribbon: 0, street: 0, chevrons: 1, solid: 2, minimal: 3 }[style], phase: view.phase,
            });
        }
    });
    return out;
}

const PAGE = `<html><body style="margin:0;background:#000"><canvas id="g" width="${W}" height="${H}"></canvas><canvas id="c" width="${W}" height="${H * 2}"></canvas></body></html>`;

/* In the page: cluster-render's mesh pass, as far as gpu.js uses it (parts in order, no depth, alpha blending). */
function pageMain(args) {
    const g = document.getElementById('g').getContext('webgl', { premultipliedAlpha: false, preserveDrawingBuffer: true, alpha: true });
    const errs = [];
    const compile = (vs, fs) => {
        const mk = (type, src) => {
            const s = g.createShader(type);
            g.shaderSource(s, src);
            g.compileShader(s);
            if (!g.getShaderParameter(s, g.COMPILE_STATUS)) errs.push(g.getShaderInfoLog(s));
            return s;
        };
        const p = g.createProgram();
        g.attachShader(p, mk(g.VERTEX_SHADER, vs));
        g.attachShader(p, mk(g.FRAGMENT_SHADER, fs));
        g.bindAttribLocation(p, 0, 'a_position');
        g.linkProgram(p);
        if (!g.getProgramParameter(p, g.LINK_STATUS)) errs.push(g.getProgramInfoLog(p));
        return p;
    };
    const buf = (geo) => {
        const vb = g.createBuffer(), ib = g.createBuffer();
        g.bindBuffer(g.ARRAY_BUFFER, vb);
        g.bufferData(g.ARRAY_BUFFER, new Float32Array(geo.positions), g.STATIC_DRAW);
        g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, ib);
        g.bufferData(g.ELEMENT_ARRAY_BUFFER, new Uint16Array(geo.indices), g.STATIC_DRAW);
        return { vb, ib, n: geo.indices.length };
    };
    const parts = [
        { p: compile(args.HEAD_VS, args.HEAD_FS), b: buf(args.head) },
        { p: compile(args.BAND_VS, args.FS), b: buf(args.band) },
        { p: compile(args.HEAD_VS, args.HEAD_FS), b: buf(args.head) },
    ];
    if (errs.length) return { errs };
    const set = (p, name, v, arr) => {
        const loc = g.getUniformLocation(p, arr ? name + '[0]' : name);
        if (!loc) return;
        if (arr || v.length === 4) g.uniform4fv(loc, v);
        else if (v.length === 1) g.uniform1f(loc, v[0]);
    };
    window.draw = (f) => {
        g.viewport(0, 0, args.W, args.H);
        g.clearColor(0, 0, 0, 0);
        g.clear(g.COLOR_BUFFER_BIT);
        g.enable(g.BLEND);
        g.blendFunc(g.SRC_ALPHA, g.ONE_MINUS_SRC_ALPHA);
        const sh = f.sh, col = [39 / 255, 211 / 255, 1, 1];
        parts.forEach((pt, i) => {
            g.useProgram(pt.p);
            set(pt.p, 'u_cam', args.cam);
            set(pt.p, 'u_cam2', args.cam2);
            set(pt.p, 'u_color', col);
            if (i === 1) {
                set(pt.p, 'u_path', sh.path, true);
                set(pt.p, 'u_band', sh.band);
                set(pt.p, 'u_look', [f.mode, 0, 1, sh.band[2]]);
                set(pt.p, 'u_phase', [f.phase]);
            } else {
                set(pt.p, 'u_head', sh.head);
                set(pt.p, 'u_hsize', i === 0 ? sh.glow : sh.hsize);
                set(pt.p, 'u_look', [i === 0 ? 5 : f.mode, 0, 1, 1]);
            }
            g.bindBuffer(g.ARRAY_BUFFER, pt.b.vb);
            g.enableVertexAttribArray(0);
            g.vertexAttribPointer(0, 3, g.FLOAT, false, 0, 0);
            g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, pt.b.ib);
            g.drawElements(g.TRIANGLES, pt.b.n, g.UNSIGNED_SHORT, 0);
        });
        const load = (b64) => new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.src = 'data:image/png;base64,' + b64; });
        return Promise.all([load(f.cpu), load(f.decor)]).then((ims) => {
            const c = document.getElementById('c').getContext('2d');
            c.drawImage(ims[0], 0, 0);
            c.drawImage(ims[1], 0, args.H);
            c.drawImage(document.getElementById('g'), 0, args.H);
            return document.getElementById('c').toDataURL('image/png').split(',')[1];
        });
    };
    return { errs: [] };
}

async function main() {
    const { chromium } = require('playwright');
    fs.mkdirSync(OUT, { recursive: true });
    const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
    const page = await browser.newPage();
    await page.setContent(PAGE);
    const C = scene.CAM;
    const init = await page.evaluate(pageMain, {
        W, H, BAND_VS: gpu.BAND_VS, HEAD_VS: gpu.HEAD_VS, FS: gpu.FS, HEAD_FS: gpu.HEAD_FS,
        band: gpu.bandGeometry(), head: gpu.headGeometry(),
        cam: [C.f, C.cx, C.cy, C.h], cam2: [Math.cos(C.pitch), Math.sin(C.pitch), W, H],
    });
    if (init.errs.length) { console.error('shader errors:\n' + init.errs.join('\n')); await browser.close(); process.exit(1); }
    for (const style of STYLES) {
        const dir = path.join(OUT, style);
        fs.mkdirSync(dir, { recursive: true });
        const fr = frames(style, 34);
        for (let i = 0; i < fr.length; i++) {
            const png = await page.evaluate((f) => window.draw(f), fr[i]);
            fs.writeFileSync(path.join(dir, String(i).padStart(4, '0') + '.png'), Buffer.from(png, 'base64'));
        }
    }
    await browser.close();
    const py = `
import os, sys
from PIL import Image
out = sys.argv[1]
for s in sys.argv[2].split(','):
    d = os.path.join(out, s); fs = sorted(os.listdir(d))
    ims = [Image.open(os.path.join(d, f)).convert('RGB') for f in fs]
    ims[0].resize((480, 420)).save(os.path.join(out, 'gpu_' + s + '.gif'), save_all=True, append_images=[i.resize((480, 420)) for i in ims[1:]], duration=120, loop=0)
    pick = [ims[k] for k in (25, 33, 60, 68, 95, 103, 130, 138) if k < len(ims)]
    sheet = Image.new('RGB', (640 * 4, 560 * 2))
    for k, im in enumerate(pick): sheet.paste(im, ((k % 4) * 640, (k // 4) * 560))
    sheet.save(os.path.join(out, 'gpu_' + s + '.png'))
`;
    cp.execFileSync('python3', ['-c', py, OUT, STYLES.join(',')], { stdio: 'inherit' });
    console.log('shaders compiled; pictures in ' + OUT);
}

main().catch((e) => { console.error(e); process.exit(1); });
