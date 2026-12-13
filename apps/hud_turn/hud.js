'use strict';
/**
 * hud.js - the picture on the HUD through cluster-render (robertnisipeanu/idrive-apps, the service HUD Widgets,
 * Maps on cluster and SpeedCam draw with): one image layer on target "hud", hidden while there is no turn.
 * The HUD target is 800 x 480; the picture is placed in the middle, moved by hudX / hudY and scaled by size %.
 * Plain Node 8.
 */
const { ClusterRender } = require('./cluster_render_client');
const scene = require('./scene');

const HUD = { w: 800, h: 480 };
const BASE = { y: 40 };

class Hud {
    /** opts(): { size (%), hudX, hudY (px, + up), socketPath } read on every show. */
    constructor(appId, log, opts) {
        this.log = log;
        this.opts = opts;
        this.cr = new ClusterRender(appId, (opts() || {}).socketPath);
        this.layer = null;
        this.at = null;
        this.state = '-';
        this.ready = false;
        this.last = null;
        this.cr.on('ready', () => {
            this.ready = true;
            this.log.info('cluster-render ready');
            if (this.last) this.show(this.last);
        });
        this.cr.on('disconnected', () => { this.ready = false; });
        this.cr.on('layer', (ref, state, reason) => { if (ref === this.layer) this.state = state + (reason ? ' (' + reason + ')' : ''); });
        this.cr.on('refused', (op, ref, reason) => this.log.warn('cluster-render refused ' + op + ': ' + reason));
    }

    start() { this.cr.connect(); return this; }
    stop() { try { this.cr.close(); } catch (e) { /* exiting */ } }

    _rect() {
        const o = this.opts() || {}, iw = scene.SIZE[0], ih = scene.SIZE[1];
        const f = Math.max(0.4, Math.min(1.2, (o.size || 100) / 100));
        const w = Math.min(HUD.w, Math.round(iw * f)), h = Math.min(HUD.h, Math.round(ih * f));
        const x = Math.max(0, Math.min(HUD.w - w, Math.round((HUD.w - w) / 2 + (Number(o.hudX) || 0))));
        const y = Math.max(0, Math.min(HUD.h - h, BASE.y - (Number(o.hudY) || 0)));
        return { x, y, w, h, iw, ih };
    }

    /** cv: a kit Canvas of scene.SIZE, or null to hide. */
    show(cv) {
        this.last = cv;
        if (!cv) { if (this.layer) this.cr.set(this.layer, { visible: false }); return; }
        const r = this._rect();
        if (!this.layer) {
            this.layer = this.cr.image({ target: 'hud', klass: 'alert', z: 30, x: r.x, y: r.y, w: r.w, h: r.h, iw: r.iw, ih: r.ih, visible: false });
            this.at = r;
        } else if (this.at.x !== r.x || this.at.y !== r.y || this.at.w !== r.w || this.at.h !== r.h) {
            this.cr.set(this.layer, { x: r.x, y: r.y, w: r.w, h: r.h });
            this.at = r;
        }
        this.cr.pixels(this.layer, null, Buffer.from(cv.d.buffer, cv.d.byteOffset, cv.d.byteLength));
        this.cr.set(this.layer, { visible: true });
    }

    status() { return { connected: this.ready && this.cr.ready, layer: this.state }; }
}

module.exports = { Hud, HUD };
