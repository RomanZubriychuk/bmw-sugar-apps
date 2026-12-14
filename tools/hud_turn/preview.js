'use strict';
/**
 * node tools/hud_turn/preview.js [outDir] - the HUD picture on the PC: an approach to each test manoeuvre in every
 * style, as PNG frames, and (with Python's Pillow) one animated GIF per style plus a sheet of all styles.
 * Default outDir: preview/hud_turn/frames. Nothing here runs in the car.
 */
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const scene = require('../../apps/hud_turn/scene');
const { picture } = require('../../apps/hud_turn/picture');
const { CASES } = require('../../apps/hud_turn/demo');

const OUT = path.resolve(process.argv[2] || path.join(__dirname, '..', '..', 'preview', 'hud_turn', 'frames'));
const PICK = [0, 1, 5, 7, 8, 9, 10];    // right, left, roundabouts (3rd, 2nd), right-then-left, fork-then-right, roundabout-then-left
const FPS = 10;

fs.mkdirSync(OUT, { recursive: true });
scene.STYLES.forEach((style) => {
    const dir = path.join(OUT, style);
    fs.mkdirSync(dir, { recursive: true });
    let f = 0;
    PICK.forEach((ci) => {
        const c = CASES[ci], bender = new scene.Bender(90);
        bender.reset(scene.targetBend(450, c.m, 'steps'));
        // 450 m to 0 in 6 s (sped up), then half a second at the junction
        for (let i = 0; i <= 65; i++) {
            const d = Math.max(0, 450 - i * 450 / 60), t = i * 1000 / FPS;
            const bend = bender.step(scene.targetBend(d, c.m, 'steps'), 1 + t);
            const m = Object.assign({ dist: d }, c.m);
            if (m.next) m.next = Object.assign({ dist: d + m.next.gap }, m.next);
            const cv = picture({ m, dist: d, bend, phase: (i % 10) / 10 }, { style, color: 'cyan' });
            fs.writeFileSync(path.join(dir, String(f++).padStart(4, '0') + '.png'), cv.png());
        }
    });
});
console.log('frames in ' + OUT);
const py = `
import os, sys
from PIL import Image
out = sys.argv[1]; styles = sys.argv[2].split(',')
for s in styles:
    d = os.path.join(out, s); fs = sorted(os.listdir(d))
    ims = [Image.open(os.path.join(d, f)).convert('RGB').resize((480, 210)) for f in fs]
    ims[0].save(os.path.join(out, '..', 'hud_turn_' + s + '.gif'), save_all=True, append_images=ims[1:], duration=100, loop=0)
`;
try {
    cp.execFileSync('python3', ['-c', py, OUT, scene.STYLES.join(',')], { stdio: 'inherit' });
    console.log('GIFs in ' + path.dirname(OUT));
} catch (e) { console.log('no GIFs (python3 with Pillow needed): ' + e.message.split('\n')[0]); }
