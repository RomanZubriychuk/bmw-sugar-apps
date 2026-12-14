'use strict';
/**
 * report.js - everything the diagnostics know, as QR codes for one phone photo (the owner's choice, 2026-12-14: no
 * reading of small text off photos). The codes are the kit's QR log format (kit/runtime/qrlog.js: a text line
 * "MGULOG2 d1 hud_turn-report <version> <page>/<pages>", then the lines deflated with the kit's dictionary), read back
 * by tools/hud_turn/qr_decode.py. Two codes on the page at a time; the oldest lines are left out past 8 codes.
 *
 *   const codes = reportCodes(lines, head)   -> [{ q, page, pages }]   (q: qr.encode's result)
 *   drawCodes(cv, codes, from, x, y, h)       two codes side by side from code `from`
 * Plain Node 8.
 */
let qrlog, qr;
try { qrlog = require('./kit/qrlog'); qr = require('./kit/qr'); } catch (e) {
    qrlog = require('../../kit/runtime/qrlog'); qr = require('../../kit/runtime/qr');
}

const SIZE = 'medium';

/** The report's lines as codes. */
function reportCodes(lines, head) {
    // no VIN in a report (the kit's log does the same)
    const text = (lines || []).join('\n').replace(/\b[A-HJ-NPR-Z0-9]{17}\b/g, '<VIN>');
    const pages = qrlog.pages(text, SIZE, head || 'hud_turn-report');
    return pages.map((b, i) => ({ q: qr.encode(b, { version: qrlog.SIZES[SIZE].version, ecl: 'L' }), page: i + 1, pages: pages.length, bytes: b.length }));
}

/** One code, black on white with its quiet zone, `px` page pixels a module; runs of dark modules as one rectangle. */
function drawCode(cv, q, x, y, px) {
    const n = q.size + 8;
    cv.fillRect(x, y, n * px, n * px, [255, 255, 255, 255]);
    for (let r = 0; r < q.size; r++) {
        for (let c = 0; c < q.size;) {
            if (!q.get(c, r)) { c++; continue; }
            let e = c;
            while (e < q.size && q.get(e, r)) e++;
            cv.fillRect(x + (c + 4) * px, y + (r + 4) * px, (e - c) * px, px, [0, 0, 0, 255]);
            c = e;
        }
    }
    return n * px;
}

/** Two codes (from, from + 1) side by side in a box h high; returns the width used. */
function drawCodes(cv, codes, from, x, y, h) {
    let w = 0;
    for (let i = from; i < Math.min(codes.length, from + 2); i++) {
        const q = codes[i].q, px = Math.max(1, Math.floor(h / (q.size + 8)));
        w += drawCode(cv, q, x + w, y, px) + 24;
    }
    return w;
}

module.exports = { reportCodes, drawCodes, drawCode, SIZE };
