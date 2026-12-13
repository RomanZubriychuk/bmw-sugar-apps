'use strict';
/** node tools/hud_turn/make_icon.js -> apps/hud_turn/icon.png: the app's 140x140 tile, a white turn arrow in perspective. */
const fs = require('fs');
const path = require('path');
const { Canvas } = require('../../kit/runtime/canvas');
const scene = require('../../apps/hud_turn/scene');

const big = new Canvas(scene.SIZE[0], scene.SIZE[1]).clear([0, 0, 0, 0]);
const m = { type: 'turn', angle: 90 };
scene.draw(big, { m, dist: 60, bend: 90 }, { style: 'solid', color: 'white' });
// the arrow's box, square, scaled down by averaging (straight alpha)
let x0 = big.w, y0 = big.h, x1 = 0, y1 = 0;
for (let y = 0; y < big.h; y++) for (let x = 0; x < big.w; x++) if (big.d[(y * big.w + x) * 4 + 3] > 8) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
const side = Math.max(x1 - x0, y1 - y0) + 16, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, N = 140, pad = 10, k = side / (N - 2 * pad);
const out = new Canvas(N, N);
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let r = 0, g = 0, b = 0, a = 0, n = 0;
    for (let sy = 0; sy < k; sy++) for (let sx = 0; sx < k; sx++) {
        const X = Math.round(cx - side / 2 + (x - pad) * k + sx), Y = Math.round(cy - side / 2 + (y - pad) * k + sy);
        n++;
        if (X < 0 || Y < 0 || X >= big.w || Y >= big.h) continue;
        const i = (Y * big.w + X) * 4, al = big.d[i + 3];
        r += big.d[i] * al; g += big.d[i + 1] * al; b += big.d[i + 2] * al; a += al;
    }
    const o = (y * N + x) * 4;
    if (a) { out.d[o] = r / a; out.d[o + 1] = g / a; out.d[o + 2] = b / a; out.d[o + 3] = a / n; }
}
fs.writeFileSync(path.join(__dirname, '..', '..', 'apps', 'hud_turn', 'icon.png'), out.png(9));
