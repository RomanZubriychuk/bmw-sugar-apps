'use strict';
/**
 * rules.js - what HUD Turn reads inside the head unit, as data: which DLT lines hud-turn-d forwards and at which log
 * level, which uprobes it sets (none until the rules say so), and how aa.js reads the lines (rules.json "parse",
 * "parseFrom"). The newest of three wins, by "version": the copy below (what this release knows), the one kept in the
 * app's data folder, and data/hud_turn/rules.json on the repository's main branch, fetched every 30 minutes while
 * there is internet. So a format seen in the car is read with a change to that file, without a new release.
 * Nothing is sent but the request.
 *
 *   const r = new RulesSource({ dir, url, log }).start(); r.on('rules', (rules, from) => ...); r.rules, r.from, r.error
 * Plain Node 8.
 */
const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');
const { get } = require('./roads_update');

const URL = 'https://raw.githubusercontent.com/Zakh294/bmw-sugar-apps/main/data/hud_turn/rules.json';
const EVERY = 30 * 60 * 1000;

const BUILT_IN = {
    version: 1,
    dlt: {
        levels: { AAPD: 6 },
        forward: ['AAPD/*', 'HMI/NAVI'],
        match: '(?i)navig|maneuver|manoeuvre|turn|step|distance|cue|road|lane|roundabout|destination|guid',
    },
    uprobes: [],
    parseFrom: ['AAPD/*', 'uprobe/*'],
    parse: [],
};

/** The rules if they look like rules (the service checks them again, strictly). */
function valid(r) {
    return !!(r && typeof r === 'object' && typeof r.version === 'number' && r.dlt && typeof r.dlt === 'object'
        && (!r.parse || Array.isArray(r.parse)) && (!r.uprobes || Array.isArray(r.uprobes)));
}

class RulesSource extends EventEmitter {
    constructor(o) {
        super();
        o = o || {};
        this.dir = o.dir;
        this.url = o.url || URL;
        this.log = o.log || console;
        this.get = o.get || get;
        this.rules = BUILT_IN;
        this.from = 'built-in';
        this.error = null;
        this.fetched = 0;
        this.timer = null;
        const kept = this.dir ? path.join(this.dir, 'rules.json') : null;
        this.file = kept;
        if (kept) {
            try {
                const r = JSON.parse(fs.readFileSync(kept, 'utf8'));
                if (valid(r) && r.version >= this.rules.version) { this.rules = r; this.from = 'saved'; }
            } catch (e) { /* none yet */ }
        }
    }

    start() {
        const run = () => { this.fetch().then(() => { this.timer = setTimeout(run, EVERY); }); };
        setImmediate(run);
        return this;
    }

    stop() { if (this.timer) clearTimeout(this.timer); this.timer = null; }

    /** One fetch; resolves either way. */
    fetch() {
        return Promise.resolve().then(() => this.get(this.url, 30000)).then((buf) => {
            const r = JSON.parse(buf.toString('utf8'));
            if (!valid(r)) throw new Error('not rules');
            this.error = null;
            this.fetched = Date.now();
            if (r.version > this.rules.version || (r.version === this.rules.version && this.from === 'built-in')) {
                this.rules = r;
                this.from = 'github';
                if (this.file) { try { fs.writeFileSync(this.file, JSON.stringify(r, null, 1)); } catch (e) { /* read-only */ } }
                this.log.info('rules: v' + r.version + ' from github');
                this.emit('rules', r, this.from);
            }
        }).catch((e) => { this.error = String(e && e.message || e); });
    }
}

module.exports = { RulesSource, BUILT_IN, URL, valid };
