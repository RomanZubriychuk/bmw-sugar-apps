'use strict';
/**
 * hud.js - the picture on the HUD through cluster-render (robertnisipeanu/idrive-apps, the service HUD Widgets,
 * Maps on cluster and SpeedCam draw with): one image layer on target "hud", hidden while there is no turn.
 * The HUD target's size comes from the service's hello (800 x 480; 480 x 240 on F series cars); the picture is
 * placed in the middle, moved by hudX / hudY and scaled by size %. With the GPU (gpu.js) the arrow is a mesh layer
 * over the image, which then carries the rest (distance, road, ring, streets); if the service refuses the mesh,
 * the whole picture goes back to the image.
 * Plain Node 8.
 */
const { ClusterRender } = require('./cluster_render_client');
const { GpuArrow } = require('./gpu');
const scene = require('./scene');

const HUD = { w: 800, h: 480 };
const BASE = { y: 40 };

/** 'hud:480x240' from the hello's targets: { w, h }, or null. */
function hudSize(targets) {
    const m = /(?:^|,)hud:(\d+)x(\d+)/.exec(String(targets || ''));
    return m ? { w: +m[1], h: +m[2] } : null;
}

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
        this.size = { w: HUD.w, h: HUD.h };
        this.gpu = new GpuArrow(this.cr, log);
        this.cr.on('ready', () => {
            this.ready = true;
            const sz = hudSize(this.cr.targets);
            if (sz) this.size = sz;
            this.log.info('cluster-render ready, hud ' + this.size.w + 'x' + this.size.h);
            this.gpu.reset();
            if (this.last) this.show(this.last, this.lastArrow);
        });
        this.cr.on('disconnected', () => { this.ready = false; });
        this.cr.on('layer', (ref, state, reason) => { if (ref === this.layer) this.state = state + (reason ? ' (' + reason + ')' : ''); });
        this.cr.on('refused', (op, ref, reason) => this.log.warn('cluster-render refused ' + op + ': ' + reason));
    }

    start() { this.cr.connect(); return this; }
    stop() { try { this.cr.close(); } catch (e) { /* exiting */ } }

    _rect() {
        const o = this.opts() || {}, iw = scene.SIZE[0], ih = scene.SIZE[1];
        const S = this.size, k = S.h / HUD.h;
        // the same share of the HUD whatever its size, never squeezed
        const f = Math.min(Math.max(0.4, Math.min(1.2, (o.size || 100) / 100)) * Math.min(1, S.w / HUD.w, k), S.w / iw, S.h / ih);
        const w = Math.round(iw * f), h = Math.round(ih * f);
        const x = Math.max(0, Math.min(S.w - w, Math.round((S.w - w) / 2 + (Number(o.hudX) || 0) * k)));
        const y = Math.max(0, Math.min(S.h - h, Math.round((BASE.y - (Number(o.hudY) || 0)) * k)));
        return { x, y, w, h, iw, ih };
    }

    /** Whether the arrow goes to the GPU: asked for and not refused. */
    useGpu(want) { return !!want && !this.gpu.failed; }

    /**
     * cv: a kit Canvas of scene.SIZE, or null to hide. arrow: { view, look } for the GPU arrow over it (cv then
     * drawn without the arrow), or null.
     */
    show(cv, arrow) {
        this.last = cv;
        this.lastArrow = arrow || null;
        if (!cv) { if (this.layer) this.cr.set(this.layer, { visible: false }); this.gpu.hide(); return; }
        const r = this._rect();
        if (arrow && !this.gpu.failed) { this.gpu.place(r); this.gpu.show(arrow.view, arrow.look); } else this.gpu.hide();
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

    /** Only the GPU arrow moves (the image unchanged). */
    arrow(view, look) {
        if (this.layer && !this.gpu.failed && this.last) { this.lastArrow = { view, look }; this.gpu.show(view, look); }
    }

    status() {
        return { connected: this.ready && this.cr.ready, layer: this.state, size: this.size.w + 'x' + this.size.h,
            gpu: this.gpu.failed ? 'відмова: ' + this.gpu.failed : this.gpu.visible ? 'так' : '-' };
    }
}

module.exports = { Hud, HUD, hudSize };
