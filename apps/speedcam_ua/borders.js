'use strict';
/**
 * borders.js - the reminder when the car enters another country: its usual limits, units and what the app may show.
 *
 *   const b = new Border(file);  b.at(code, t) -> code of a country just entered, or null
 *   LIMITS[code] -> [town, other roads, motorway] in the country's units; null: none, or no single figure
 *
 * Where a country's figure depends on the road or the region, the lowest common one (Belgium: Flanders' 70, Ireland:
 * local roads' 60, Spain: streets with one lane each way, 30). Sources: docs/speedcam_ua/README.en.md. Plain Node 8.
 */
const fs = require('fs');

const LIMITS = {
    ua: [50, 90, 130], al: [40, 80, 110], ad: [50, 90, null], at: [50, 100, 130], be: [50, 70, 120], ba: [50, 80, 130], bg: [50, 90, 140],
    hr: [50, 80, 130], cz: [50, 90, 130], dk: [50, 80, 130], ee: [50, 90, null], fi: [50, 80, 120], fr: [50, 80, 130], de: [50, 100, null],
    gr: [50, 80, 130], hu: [50, 90, 130], is: [50, 90, null], ie: [50, 60, 120], it: [50, 90, 130], lv: [50, 80, null], lt: [50, 90, 130],
    lu: [50, 90, 130], md: [50, 90, null], nl: [50, 80, 100], no: [50, 80, 100], pl: [50, 90, 140], pt: [50, 90, 120], ro: [50, 90, 130],
    sm: [50, 70, null], rs: [50, 80, 130], sk: [50, 90, 130], si: [50, 80, 130], es: [30, 90, 120], se: [50, 70, 110], ch: [50, 80, 120],
    gb: [30, 60, 70],
};
const QUIET_MS = 3600000;       // a country shown is not shown again this soon: a road along a border

class Border {
    constructor(file) {
        this.file = file;
        this.seen = null;
        this.shownAt = {};
        try { this.code = fs.readFileSync(file, 'utf8').trim() || null; } catch (e) { this.code = null; }
    }

    /** code: the country of the nearest camera; it counts once two looks in a row agree. The first country ever is not announced. */
    at(code, t) {
        const sure = code && code === this.seen;
        this.seen = code;
        if (!sure || code === this.code) return null;
        const first = this.code === null;
        this.code = code;
        try { if (this.file) fs.writeFileSync(this.file, code); } catch (e) { /* read-only: told again after a restart */ }
        const quiet = this.shownAt[code] !== undefined && t - this.shownAt[code] < QUIET_MS;
        this.shownAt[code] = t;
        return first || quiet || !LIMITS[code] ? null : code;
    }
}

module.exports = { Border, LIMITS };
