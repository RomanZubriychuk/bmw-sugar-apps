'use strict';
/**
 * fines.js - where the speed turns red: the speed from which a fixed camera of that country usually leads to a fine.
 *
 *   isFine(speed, limit, iso) -> boolean      km/h; iso: the camera's country ('GB', 'US-NY', ...)
 *   example(iso, units) -> { limit, speeds }  for the test warning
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

/** The test warning's example in a country's units: a town's limit and the speeds within it, over it and fined, km/h. */
function example(iso, units) {
    const k = units === 'mph' ? MPH : 1, town = units === 'mph' ? 30 : 50;
    let red = town + 1;
    while (!isFine(red * k, town * k, iso)) red++;
    return { limit: town * k, speeds: [town - 5, town + 2, red].map((v) => v * k) };
}

module.exports = { isFine, example };
