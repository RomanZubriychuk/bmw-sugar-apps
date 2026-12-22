'use strict';
/**
 * badge.js - the picture of a camera warning, as straight RGBA for a cluster-render image layer.
 *
 *   draw(alert, kind, { warnDist, blink, tr, units, noSpeed, noLimit, style, phase }) -> kit Canvas (cv.w x cv.h, cv.d = RGBA)
 *   style: 'classic' (here), 'bmw' or 'minimal' (styles.js)
 *   tr: the language (lang.make), units: 'kmh' | 'mph' | 'auto' (as the camera's country: alert.units)
 *   kind: 'hud'     the windshield HUD: no background (black is see-through on a projection); noSpeed / noLimit leave
 *                   out the car's speed / the limit sign there, which BMW's own HUD panel already shows
 *         'cluster' the instrument cluster without a phone map: a compact dark card
 *         'map'     inside the Waze / Google map on the cluster (Maps on cluster): a wide banner like a navigation
 *                   alert - the limit sign, "КАМЕРА" with the distance, where the camera is, the car's speed, a bar
 *
 * Every kind: the speed-limit sign (red ring, white disc, the limit), the distance (m / km, or ft / mi with mph), the
 * car's speed (white within the limit, amber over it, red and blinking past the fine threshold) and a bar that runs
 * out at the camera. A danger zone (France: alert.zone) shows the zone instead of the distance, and no bar.
 * Entering a country (alert.country): its usual limits, one look in every style.
 * An average speed section (alert.section): one look in every style, the average so far as "Ø 52" and the way left.
 * Text in any of the app's languages: the kit picks its "cyrillic" atlas for Cyrillic, the Latin atlases carry the
 * European letters (tools/bake_fonts_i18n.py).
 * Plain Node 8.
 */
// the kit beside the app when built, the repository's kit/ for the tests
let Canvas, fonts;
try { Canvas = require('./kit/canvas').Canvas; fonts = require('./kit/fonts'); } catch (e) { Canvas = require('../../kit/runtime/canvas').Canvas; fonts = require('../../kit/runtime/fonts'); }
const lang = require('./lang');
const styles = require('./styles');

const MPH = 1.609344;

const SIZE = { hud: [300, 150], cluster: [440, 168], map: [640, 132] };
const RED = '#e3141b', HOT = '#ff3b30', AMBER = '#ffb31a', WHITE = '#ffffff', GREY = '#a7b0ba', CARD = [14, 16, 20, 238];

function camera(cv, x, y, s, c, hole) {
    // the photo camera of the app's icon: 1.3 s wide, 1.04 s high, (x, y) its top left corner
    const k = s * 1.3 / 60, h = hole || [0, 0, 0, 255];
    cv.fill([[17, 9], [22, 1.5], [24, 0], [36, 0], [38, 1.5], [43, 9]].map((p) => [x + p[0] * k, y + p[1] * k]), c);
    cv.roundRect(x, y + 7 * k, 60 * k, 41 * k, 7 * k, c);
    cv.circle(x + 30 * k, y + 28 * k, 15 * k, h);
    cv.circle(x + 30 * k, y + 28 * k, 10 * k, c);
    cv.roundRect(x + 48 * k, y + 12.5 * k, 7 * k, 5 * k, 2 * k, h);
}

/** The digits of a sign with their ink (not their advance box) in the middle of (cx, cy). */
function digits(cv, lim, cx, cy, fs) {
    const f = fonts.get('bold', fs, lim), k = fs / f.size;
    let pen = 0, l = 1e9, r = -1e9, t = 1e9, b = -1e9;
    for (const ch of lim) {
        const g = f.glyphs[ch.codePointAt(0)];            // [atlas x, y, w, h, left, top, advance]
        const ink = (c) => { for (let y = 0; y < g[3]; y++) if (f.alpha[(g[1] + y) * f.atlasW + g[0] + c] > 100) return true; return false; };
        let a = 0, z = g[2];
        while (a < z && !ink(a)) a++;
        while (z > a && !ink(z - 1)) z--;
        l = Math.min(l, pen + (g[4] + a) * k); r = Math.max(r, pen + (g[4] + z) * k); t = Math.min(t, g[5] * k); b = Math.max(b, (g[5] + g[3]) * k);
        pen += g[6] * k;
    }
    cv.text(lim, cx - (l + r) / 2, cy - (t + b) / 2, fs, [0, 0, 0, 255], { font: 'bold', literal: true });
}

/** The size (at most size, at least min) at which str fits w px. */
function fitSize(cv, str, size, w, min, font) {
    const tw = cv.textWidth(str, size, { font: font || 'label', literal: true });
    return tw <= w ? size : Math.max(min, Math.floor(size * w / tw));
}

function sign(cv, cx, cy, r, limit) {
    cv.circle(cx, cy, r, RED);
    cv.circle(cx, cy, r * 0.76, WHITE);
    const lim = String(limit || '?');
    const fs = lim.length >= 3 ? r * 0.82 : r * 1.0;
    digits(cv, lim, cx, cy, fs);
}

/** A distance as { v, u }: m / km (1,2 km), or with mph ft / mi (0.4 mi). */
function fmtDist(m, units, tr) {
    tr = tr || lang.make('uk');
    if (units === 'mph') {
        const ft = m / 0.3048;
        if (ft < 1000) return { v: String(Math.max(0, Math.round(ft / 50) * 50)), u: tr('ft') };
        if (m / MPH >= 9950) return { v: String(Math.round(m / MPH / 1000)), u: tr('mi') };
        return { v: (Math.round(m / MPH / 100) / 10).toFixed(1), u: tr('mi') };
    }
    const comma = tr.lang !== 'en';
    if (m >= 9950) return { v: String(Math.round(m / 1000)), u: tr('km') };
    if (m >= 1000) { const v = (Math.round(m / 100) / 10).toFixed(1); return { v: comma ? v.replace('.', ',') : v, u: tr('km') }; }
    return { v: String(Math.max(0, Math.round(m / 10) * 10)), u: tr('m') };
}

/** km/h in the units: a whole number (a limit in mph comes back to its round value). */
function inUnits(kmh, units) { return kmh === null || kmh === undefined ? null : Math.round(units === 'mph' ? kmh / MPH : kmh); }

function unitsOf(a, opts) { return opts.units === 'kmh' || opts.units === 'mph' ? opts.units : a.units === 'mph' ? 'mph' : 'kmh'; }

function speedColour(a, plain) { return a.over === 2 ? HOT : a.over === 1 ? AMBER : plain; }

/** str cut with an ellipsis to fit w px. */
function fit(cv, str, size, w) {
    str = String(str || '');
    if (cv.textWidth(str, size, { literal: true }) <= w) return str;
    while (str.length > 1 && cv.textWidth(str + '…', size, { literal: true }) > w) str = str.slice(0, -1);
    return str.replace(/[\s,]+$/, '') + '…';
}

/** The zone's name in w px: the last word on a line of its own (y2), one word between the lines; smaller where it would not fit. */
function zoneText(cv, tr, x, w, y1, y2, size, font, c) {
    const words = tr('zone').split(' '), last = words.pop(), top = words.join(' ');
    const o = { font, literal: true };
    const sz = Math.min(fitSize(cv, last, size, w, 16, font), top ? fitSize(cv, top, size, w, 16, font) : size);
    if (top) cv.text(top, x, y1, sz, c, o);
    cv.text(last, x, top ? y2 : Math.round((y1 + y2) / 2), sz, c, o);
}

/** The room a speed with its unit takes: always three digits, so nothing moves between 99 and 100. */
function speedWidth(cv, unit, size) { return cv.textWidth('188', size, { font: 'bold', literal: true }) + 5 + cv.textWidth(unit, 18, { literal: true }); }

function bar(cv, x, y, w, h, f, a, track) {
    cv.roundRect(x, y, w, h, h / 2, track);
    if (f > 0) cv.roundRect(x, y, Math.max(h, w * f), h, h / 2, a.over ? speedColour(a) : WHITE);
}

function drawMap(cv, a, opts) {
    const W = cv.w, H = cv.h, tr = opts.tr || lang.make('uk'), u = unitsOf(a, opts);
    // a red left edge: the red card, the dark one over it from x 10
    cv.roundRect(0, 0, W, H, 22, [14, 16, 20, 255]);
    cv.roundRect(10, 24, 6, H - 48, 3, RED);
    if (a.over === 2 && !opts.blink) cv.strokeRoundRect(1, 1, W - 2, H - 2, 21, 4, RED);
    sign(cv, 30 + 50, H / 2, 50, inUnits(a.limit, u));
    const x0 = 152;
    // line 1: the camera, "CAMERA", the distance (a zone: its name)
    camera(cv, x0, 18, 30, HOT, CARD);
    if (a.zone) {
        cv.text(fit(cv, tr('zone'), 34, W - x0 - 160), x0 + 50, 50, 34, WHITE, { font: 'bold', literal: true });
    } else {
        const head = tr('camera');
        cv.text(head, x0 + 50, 50, 24, GREY, { literal: true });
        const lw = cv.textWidth(head, 24, { literal: true });
        const d = fmtDist(a.dist, u, tr);
        const dx = x0 + 50 + lw + 16;
        const dw = cv.text(d.v, dx, 50, 50, WHITE, { font: 'num', literal: true });
        cv.text(d.u, dx + dw + 6, 50, 30, GREY, { literal: true });
    }
    // the car's speed, right
    const right = W - 22;
    if (a.speed > 0 && !(a.over === 2 && opts.blink)) {
        cv.text(String(inUnits(a.speed, u)), right, 50, 46, speedColour(a, WHITE), { font: 'bold', align: 'right', literal: true });
        cv.text(tr(u), right, 74, 18, GREY, { align: 'right', literal: true });
    }
    // line 2: where it is (a zone: what it is, not where)
    cv.text(fit(cv, a.zone ? tr('zone_hint') : a.label || '', 22, right - x0 - (a.speed > 0 ? 90 : 0)), x0, 92, 22, '#dfe5ec', { literal: true });
    // the bar
    if (!a.zone) bar(cv, x0, H - 22, right - x0, 8, Math.max(0, Math.min(1, a.dist / (opts.warnDist || 800))), a, [60, 64, 72, 255]);
}

/**
 * The HUD: no background. opts.noSpeed leaves out the car's speed (BMW shows it beside), opts.noLimit the limit sign
 * (the car shows the same one): without the speed the camera goes beside the bar, without the sign a big camera
 * takes its place.
 */
function drawHud(cv, a, opts) {
    const W = cv.w, H = cv.h, tr = opts.tr || lang.make('uk'), u = unitsOf(a, opts), pad = 4, BLACK = [0, 0, 0, 255];
    const withSign = !opts.noLimit, withSpeed = !opts.noSpeed;
    let x0;
    if (withSign) { sign(cv, pad + 58, 70, 58, inUnits(a.limit, u)); x0 = pad + 130; }
    else { camera(cv, pad + 2, 44, 46, HOT, BLACK); x0 = pad + 84; }
    // line 1: the distance, big (a zone: its name in two lines)
    if (a.zone) {
        zoneText(cv, tr, x0, W - pad - x0, 34, 68, 30, 'bold', WHITE);
    } else {
        const d = fmtDist(a.dist, u, tr);
        const w = cv.text(d.v, x0, 64, 62, WHITE, { font: 'num', literal: true });
        cv.text(d.u, x0 + w + 6, 64, 30, GREY, { literal: true });
    }
    // line 2: the camera (beside the sign) and the car's speed; without the speed the bar comes up to this line
    let barX = x0, barY = H - 18;
    const roomy = x0 + 46 + speedWidth(cv, tr(u), 36) <= W - pad;
    if (withSign && withSpeed) { if (roomy) camera(cv, x0, 84, 28, HOT, BLACK); }
    else if (withSign) { camera(cv, x0, 84, 28, HOT, BLACK); barX = x0 + 48; barY = 94; }
    else if (!withSpeed) barY = 94;
    if (withSpeed && a.speed > 0 && !(a.over === 2 && opts.blink)) {
        const sx = withSign && roomy ? x0 + 46 : x0;
        const sw = cv.text(String(inUnits(a.speed, u)), sx, 112, 36, speedColour(a, '#d9e4ee'), { font: 'bold', literal: true });
        cv.text(tr(u), sx + sw + 5, 112, 18, GREY, { literal: true });
    }
    if (a.zone) return cv;
    bar(cv, barX, barY, W - pad - barX, 8, Math.max(0, Math.min(1, a.dist / (opts.warnDist || 800))), a, [80, 80, 80, 255]);
    return cv;
}

/** The cluster card (dark, red edge). */
function drawCard(cv, alert, opts) {
    const W = cv.w, H = cv.h, tr = opts.tr || lang.make('uk'), u = unitsOf(alert, opts), pad = 14;
    cv.roundRect(0, 0, W, H, 22, CARD);
    cv.strokeRoundRect(1, 1, W - 2, H - 2, 21, 4, RED);
    const r = 60, cx = 20 + r, cy = H / 2;
    sign(cv, cx, cy, r, inUnits(alert.limit, u));
    const x0 = cx + r + 22;
    if (alert.zone) {
        zoneText(cv, tr, x0, W - pad - x0, 40, 76, 32, 'bold', WHITE);
    } else {
        const d = fmtDist(alert.dist, u, tr);
        const w = cv.text(d.v, x0, 70, 64, WHITE, { font: 'num', literal: true });
        cv.text(d.u, x0 + w + 6, 70, 32, GREY, { literal: true });
    }
    const blinkOff = alert.over === 2 && opts.blink;
    camera(cv, x0, 88, 32, HOT, CARD);
    if (alert.speed > 0 && !blinkOff) {
        const sx = x0 + 56;
        const sw = cv.text(String(inUnits(alert.speed, u)), sx, 120, 40, speedColour(alert, WHITE), { font: 'bold', literal: true });
        cv.text(tr(u), sx + sw + 5, 120, 20, GREY, { literal: true });
    }
    if (alert.zone) return cv;
    const f = Math.max(0, Math.min(1, alert.dist / (opts.warnDist || 800)));
    bar(cv, x0, H - 24, W - pad - x0, 9, f, alert, [60, 64, 72, 255]);
    return cv;
}

/** Entering a country (alert.country: { name, limits, units, legal }): its usual limits as three signs, and what the app does there. */
function drawCountry(cv, a, kind, opts) {
    const W = cv.w, H = cv.h, tr = opts.tr || lang.make('uk'), c = a.country, hud = kind === 'hud', wide = kind === 'map';
    if (!hud) { cv.roundRect(0, 0, W, H, 22, CARD); cv.strokeRoundRect(1, 1, W - 2, H - 2, 21, 2, [60, 64, 72, 255]); }
    const pad = hud ? 4 : 20, r = wide ? 34 : hud ? 32 : 36, top = wide ? 30 : hud ? 24 : 32, textW = wide ? 280 : W - 2 * pad;
    cv.text(fit(cv, c.name, hud ? 24 : 28, textW), pad, wide ? 58 : top, hud ? 24 : 28, WHITE, { font: 'bold', literal: true });
    const rule = tr(c.units) + ' · ' + tr('cams_' + c.legal), rs = fitSize(cv, rule, hud ? 17 : 19, textW, 15);
    cv.text(fit(cv, rule, rs, textW), pad, wide ? 90 : H - (hud ? 4 : 14), rs, GREY, { literal: true });
    const x0 = wide ? 320 : pad, step = (W - pad - x0) / 3, cy = wide ? 50 : top + r + 8;
    ['town', 'road', 'motorway'].forEach((k, i) => {
        const cx = x0 + step * (i + 0.5);
        if (c.limits[i]) sign(cv, cx, cy, r, c.limits[i]);
        else cv.text('–', cx, cy + 10, 36, GREY, { font: 'bold', align: 'center', literal: true });
        cv.text(tr(k), cx, cy + r + 18, 16, GREY, { align: 'center', literal: true });
    });
    return cv;
}

/** An average speed section: the sign, the average ("Ø 52 mph"), the way left, its bar and the most to drive to end within the limit ("max 46"). */
function drawSection(cv, a, kind, opts) {
    const W = cv.w, H = cv.h, tr = opts.tr || lang.make('uk'), u = unitsOf(a, opts), hud = kind === 'hud';
    if (!hud) { cv.roundRect(0, 0, W, H, 22, CARD); cv.strokeRoundRect(1, 1, W - 2, H - 2, 21, 4, a.over ? speedColour(a) : [60, 64, 72, 255]); }
    const r = kind === 'map' ? 50 : hud ? 56 : 60, left = hud ? 4 : 18;
    const x0 = opts.noLimit ? left : left + 2 * r + 18, right = W - (hud ? 4 : 20);
    if (!opts.noLimit) sign(cv, left + r, H / 2 - (hud ? 5 : 0), r, inUnits(a.limit, u));
    const base = kind === 'map' ? 58 : hud ? 60 : 72, size = kind === 'map' ? 52 : hud ? 56 : 62;
    let x = x0 + cv.text('Ø', x0, base, Math.round(size * 0.62), GREY, { font: 'bold', literal: true }) + 8;
    if (!(a.over === 2 && opts.blink)) {
        x += cv.text(String(inUnits(a.speed, u)), x, base, size, speedColour(a, WHITE), { font: 'num', literal: true }) + 6;
        const us = fitSize(cv, tr(u), 20, right - x, 11, 'label');
        cv.text(tr(u), x, base, us, GREY, { literal: true });
    }
    const d = fmtDist(a.dist, u, tr), y2 = base + (kind === 'map' ? 34 : 40);
    if (a.hold) cv.text('max ' + Math.floor((u === 'mph' ? a.hold / MPH : a.hold) + 0.01), right, y2, hud ? 22 : 26, AMBER, { font: 'bold', align: 'right', literal: true });
    const icon = !hud || !a.hold;
    if (icon) camera(cv, x0, y2 - 22, 24, HOT, hud ? [0, 0, 0, 255] : CARD);
    cv.text(d.v + ' ' + d.u, x0 + (icon ? 44 : 0), y2, hud ? 22 : 26, WHITE, { literal: true });
    bar(cv, x0, H - (kind === 'map' ? 22 : 26), right - x0, 8, Math.max(0, Math.min(1, a.dist / (opts.warnDist || a.len))), a, [80, 80, 80, 255]);
    return cv;
}

/**
 * opts: { warnDist, blink, tr, units, noSpeed, noLimit (the last two: the HUD only), style ('classic' | 'bmw' |
 * 'minimal', styles.js), phase (0..1, the bmw style's breathing) }.
 */
function draw(alert, kind, opts) {
    opts = opts || {};
    const sz = SIZE[kind] || SIZE.hud;
    const cv = new Canvas(sz[0], sz[1]).clear([0, 0, 0, 0]);
    if (alert.country) return drawCountry(cv, alert, kind, opts);
    if (alert.section) return drawSection(cv, alert, kind, opts);
    if (opts.style === 'camera' && kind === 'hud') return styles.draw(cv, alert, 'hud', Object.assign({}, opts, { tr: opts.tr || lang.make('uk') }), HELP);
    if (opts.style && styles.has(opts.style)) {
        return styles.draw(cv, alert, kind === 'map' || kind === 'cluster' ? kind : 'hud', Object.assign({}, opts, { tr: opts.tr || lang.make('uk') }), HELP);
    }
    if (kind === 'map') drawMap(cv, alert, opts);
    else if (kind === 'cluster') drawCard(cv, alert, opts);
    else drawHud(cv, alert, opts);
    return cv;
}

/** The picture at k brightness (0..1): colours scaled, alpha kept. */
function dim(cv, k) {
    const d = cv.d;
    for (let i = 0; i < d.length; i += 4) {
        d[i] = Math.round(d[i] * k); d[i + 1] = Math.round(d[i + 1] * k); d[i + 2] = Math.round(d[i + 2] * k);
    }
    return cv;
}

const HELP = { camera, digits, fitSize, zoneText, speedWidth, fmtDist, inUnits, unitsOf, fit };

module.exports = { fit, draw, dim, SIZE, fmtDist, inUnits };
