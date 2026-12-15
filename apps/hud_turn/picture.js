'use strict';
/**
 * picture.js - the whole HUD picture: the arrow in perspective (scene.js) and, under it, the distance and the road.
 *
 *   picture(view, opts) -> kit Canvas of scene.SIZE, straight RGBA, black = see-through on the HUD
 *   view = { m, dist, bend, phase, advance }, opts = { style, color, text, bright, shape }
 * Plain Node 8.
 */
let Canvas;
try { Canvas = require('./kit/canvas').Canvas; } catch (e) { Canvas = require('../../kit/runtime/canvas').Canvas; }
const scene = require('./scene');

/** A distance as shown: 80 м, 350 м, 1,2 км. */
function fmtDist(m) {
    if (m === null || m === undefined || !isFinite(m)) return '';
    if (m >= 1000) return (Math.round(m / 100) / 10).toFixed(1).replace('.', ',') + ' км';
    if (m < 100) return Math.max(0, Math.round(m / 5) * 5) + ' м';
    return Math.round(m / 10) * 10 + ' м';
}

/** A manoeuvre in a word or two. */
function what(m) {
    if (m.type === 'roundabout') return 'кільце' + (m.exitNumber ? ', ' + m.exitNumber + '-й' : '');
    if (m.type === 'uturn') return 'розворот';
    if (m.type === 'fork') return m.angle < 0 ? 'лівіше' : 'правіше';
    const a = m.angle || 0, side = a < 0 ? 'ліворуч' : 'праворуч';
    return Math.abs(a) < 60 ? 'плавно ' + side : Math.abs(a) > 110 ? 'різко ' + side : side;
}

function fit(cv, s, size, w, font) {
    s = String(s || '');
    while (s.length > 3 && cv.textWidth(s, size, { font, literal: true }) > w) s = s.slice(0, -2) + '…';
    return s;
}

/** Draws the picture into cv (a Canvas, or anything with its drawing calls) at its own 0, 0. */
function drawPicture(cv, view, opts) {
    opts = opts || {};
    const H = scene.SIZE[1];
    scene.draw(cv, view, { style: opts.style, color: opts.color, complex: opts.complex, maxGap: opts.maxGap, arrow: opts.arrow, chevronSize: opts.chevronSize, pulse: opts.pulse, shape: opts.shape });
    if (opts.text !== false && view.m) {
        // the distance big at the bottom, the road under it; a dark plate so the arrow does not run through them
        const d = fmtDist(view.dist), col = scene.COLORS[opts.color] || scene.COLORS.cyan;
        const road = view.m.type === 'roundabout' && view.m.exitNumber ? view.m.exitNumber + '-й виїзд · ' + (view.m.road || '') : view.m.road;
        const ch = opts.complex !== 'off' ? scene.chainOf(view.m, opts.maxGap, view.bend) : null;
        const W = scene.SIZE[0];
        if (opts.textSide === 'below') {
            // under the arrow (scene.setTilt keeps the room): the distance in the middle, what comes after beside it,
            // the road under them
            const dw = d ? cv.textWidth(d, 38, { font: 'bold', literal: true }) : 0, then = ch ? 'потім ' + what(ch.m) + ' · ' + fmtDist(ch.gap) : '';
            const tw = then ? cv.textWidth(then, 20, { font: 'bold', literal: true }) + 16 : 0, x = Math.round(W / 2 - (dw + tw) / 2);
            cv.roundRect(Math.max(4, x - 12), H - scene.BELOW + 2, Math.min(W - 8, dw + tw + 24), scene.BELOW - 6, 10, [0, 0, 0, 255]);
            if (d) cv.text(d, x, H - 32, 38, [255, 255, 255, 255], { font: 'bold', literal: true });
            if (then) cv.text(then, x + dw + 16, H - 36, 20, [255, 255, 255, 255], { font: 'bold', literal: true });
            if (road) cv.text(fit(cv, road, 18, W - 40, 'label'), W / 2, H - 8, 18, [col[0], col[1], col[2], 255], { font: 'label', align: 'center', literal: true });
            return cv;
        }
        // right of the arrow by default: on the left it sits over the car's own speed and cruise readout
        const right = opts.textSide !== 'left';
        const x0 = right ? W - 206 : 6, tx = right ? W - 14 : 14, align = right ? 'right' : 'left';
        // a complex junction: what comes right after, a line over the distance on the same plate
        if (d || ch) cv.roundRect(x0, H - (ch ? 112 : 86), 200, ch ? 106 : 80, 10, [0, 0, 0, 255]);
        if (ch) cv.text('потім ' + what(ch.m) + ' · ' + fmtDist(ch.gap), tx, H - 86, 18, [255, 255, 255, 255], { font: 'bold', align, literal: true });
        if (d) cv.text(d, tx, H - 44, 40, [255, 255, 255, 255], { font: 'bold', align, literal: true });
        if (road) cv.text(fit(cv, road, 20, 240, 'label'), tx, H - 14, 20, [col[0], col[1], col[2], 255], { font: 'label', align, literal: true });
    }
    return cv;
}

function picture(view, opts) {
    opts = opts || {};
    const cv = new Canvas(scene.SIZE[0], scene.SIZE[1]).clear([0, 0, 0, 255]);
    drawPicture(cv, view, opts);
    if (opts.bright !== undefined && opts.bright < 0.995) scene.dim(cv, opts.bright);
    return cv;
}

/**
 * cv's drawing calls moved by (ox, oy) and scaled by k: the page draws the preview straight into its own picture
 * (the kit's page canvas records drawing calls, it has no pixels to copy into).
 */
function placed(cv, ox, oy, k) {
    const P = (pts) => pts.map((p) => [ox + p[0] * k, oy + p[1] * k]);
    return {
        fill: (pts, c) => cv.fill(P(pts), c),
        stroke: (pts, w, c) => cv.stroke(P(pts), w * k, c),
        line: (xa, ya, xb, yb, w, c) => cv.line(ox + xa * k, oy + ya * k, ox + xb * k, oy + yb * k, w * k, c),
        circle: (x, y, r, c) => cv.circle(ox + x * k, oy + y * k, r * k, c),
        roundRect: (x, y, w, h, r, c) => cv.roundRect(ox + x * k, oy + y * k, w * k, h * k, r * k, c),
        fillRect: (x, y, w, h, c) => cv.fillRect(ox + x * k, oy + y * k, w * k, h * k, c),
        text: (s, x, y, size, c, o) => cv.text(s, ox + x * k, oy + y * k, size * k, c, o) / k,
        textWidth: (s, size, o) => cv.textWidth(s, size * k, o) / k,
    };
}

module.exports = { picture, drawPicture, placed, fmtDist, what };
