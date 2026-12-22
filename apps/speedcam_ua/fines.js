'use strict';
/**
 * fines.js - where the speed turns red: the speed from which a fixed camera of that country usually leads to a fine.
 *
 *   isFine(speed, limit, iso) -> boolean      km/h; iso: the camera's country ('GB', 'US-NY', ...)
 *
 * Sources: docs/speedcam_ua/README.en.md, "When the speed turns red". A country without a confirmed figure gets
 * the smallest measuring tolerance in Europe, so red comes too early rather than too late.
 * Plain Node 8.
 */
const MPH = 1.609344;
const DEFAULT = [3, 0.03];
// over the limit by more than: km/h, or this share of the limit where that is more
const OVER = {
    UA: [20, 0],
    FR: [5, 0.05], ES: [5, 0.05], PT: [5, 0.05], IT: [5, 0.05],
    NL: [6, 0.06],
    PL: [10, 0],
};

function isFine(speed, limit, iso) {
    // the police guidance is a table in whole mph: 10 % + 2, from that speed on
    if (iso === 'GB') return Math.round(speed / MPH) >= Math.round(limit / MPH * 1.1 + 2);
    const o = OVER[iso] || (/^US/.test(iso) ? OVER.UA : DEFAULT);
    return speed > limit + Math.max(o[0], limit * o[1]);
}

module.exports = { isFine };
