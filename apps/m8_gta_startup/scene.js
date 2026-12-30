'use strict';
/**
 * scene.js - M8 startup splash: GTA-style photo, zoom into her eye, drift
 * video revealed from the pupil, the owner's M8 drift clip, and at the
 * end the championship trophy alone on clean black.
 * Frames live in frames.js (416x148 wide, 10 fps, 93 frames, RGB24 posterized,
 * zlib+base64) and are inflated once, lazily.
 * drawScene(cv, W, H, t, view): t = seconds into the animation
 * (0..DURATION). view is an optional logical-pixel rectangle
 * {x, y, w, h} to fill; main.js passes the renderer's whole visible
 * area on iDrive 8 (2880x960, app area 2880x764), whose aspect is much
 * wider than the frames. There the whole frame stays visible (contain,
 * no distortion and no crop of the woman/trophy) over a darkened cover
 * backdrop made from the same frame, so the screen is still filled edge
 * to edge. On iDrive 7 no view is passed and the old exact-fill drawing
 * is unchanged. cv is a kit Recorder (GPU picture) or a software Canvas
 * (the home-screen widget path).
 */
const zlib = require('zlib');
// Recorder pictures for the full-screen GPU layout (kit/runtime/record.js,
// copied beside the app as ./kit/ in the built package). The widget keeps
// the software Canvas path below.
let makePicture = null;
try { makePicture = require('./kit/record').makePicture; }
catch (e) { try { makePicture = require('../../kit/runtime/record').makePicture; } catch (e2) { /* software only */ } }
let FRAMES = null; // loaded lazily: parsing MBs of base64 must not block app start
function frames() { if (!FRAMES) FRAMES = require('./frames'); return FRAMES; }

const DURATION = 9.3; // seconds, then main.js closes the screen

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const easeInOut = (x) => { x = clamp01(x); return x * x * (3 - 2 * x); };
const alpha = (hex, a) => hex + ('0' + Math.round(clamp01(a) * 255).toString(16)).slice(-2);

let rgb = null;        // inflated RGB24 frames
let rgba = null;       // reusable RGBA buffer for one frame
let rgbaIndex = -1;
let lastError = '';    // shown on screen on failure instead of hiding it

function frameRGBA(index) {
    if (!rgb) rgb = zlib.inflateSync(Buffer.from(frames().data, 'base64'));
    if (index === rgbaIndex && rgba) return rgba;
    const px = frames().width * frames().height;
    if (!rgba) rgba = new Uint8Array(px * 4);
    const base = index * px * 3;
    for (let i = 0, s = base, d = 0; i < px; i++, s += 3, d += 4) {
        rgba[d] = rgb[s]; rgba[d + 1] = rgb[s + 1]; rgba[d + 2] = rgb[s + 2]; rgba[d + 3] = 255;
    }
    rgbaIndex = index;
    return rgba;
}

const pictures = []; // one Recorder picture per frame, created on first use
function framePicture(index) {
    if (!pictures[index]) {
        const w = frames().width, h = frames().height;
        pictures[index] = makePicture(w, h, () => {
            // premultiplied RGBA, a private copy (frameRGBA reuses its buffer)
            if (!rgb) rgb = zlib.inflateSync(Buffer.from(frames().data, 'base64'));
            const px = w * h, out = new Uint8Array(px * 4), base = index * px * 3;
            for (let i = 0, s = base, d = 0; i < px; i++, s += 3, d += 4) {
                out[d] = rgb[s]; out[d + 1] = rgb[s + 1]; out[d + 2] = rgb[s + 2]; out[d + 3] = 255;
            }
            return out;
        });
    }
    return pictures[index];
}

function drawFrame(cv, index, x, y, w, h, a) {
    if (cv.picture && makePicture) {
        if (cv.alpha) cv.alpha(a);
        cv.picture(framePicture(index), x, y, w, h);
        if (cv.alpha) cv.alpha(1);
    } else if (cv.drawPicture) {
        cv.drawPicture(frameRGBA(index), frames().width, frames().height, x, y, w, h, a, null);
    } else if (cv.drawImage) {
        cv.drawImage(frameRGBA(index), frames().width, frames().height, x, y, w, h);
    } else {
        throw new Error('no picture path on canvas');
    }
}

function drawSceneInner(cv, W, H, t, view) {
    const vx = view ? view.x : 0, vy = view ? view.y : 0;
    const vw = view ? view.w : W, vh = view ? view.h : H;
    // dark backdrop (fills any side the frame itself does not)
    cv.gradientRect(vx, vy, vw, vh, [[0, '#0a0f1e'], [0.55, '#101828'], [1, '#05070d']]);

    const index = Math.max(0, Math.min(frames().count - 1, Math.floor(t * frames().fps)));
    const fadeIn = easeInOut(t / 0.35);
    const frameAspect = frames().width / frames().height;
    const viewAspect = vw / vh;
    if (view && Math.abs(viewAspect / frameAspect - 1) > 0.10) {
        // Much wider/taller area than the frames (iDrive 8): a plain cover
        // would crop the woman's head/body and the trophy, and a stretch
        // would distort them. Fill edge to edge with the same frame
        // cover-scaled and darkened, then draw the whole frame contained
        // in the middle at its true aspect.
        const cover = Math.max(vw / frames().width, vh / frames().height);
        const cw = frames().width * cover, ch = frames().height * cover;
        drawFrame(cv, index, vx + (vw - cw) / 2, vy + (vh - ch) / 2, cw, ch, fadeIn);
        cv.fillRect(vx, vy, vw, vh, alpha('#000000', 0.45 * fadeIn));
        const contain = Math.min(vw / frames().width, vh / frames().height);
        const fw = frames().width * contain, fh = frames().height * contain;
        drawFrame(cv, index, vx + (vw - fw) / 2, vy + (vh - fh) / 2, fw, fh, fadeIn);
    } else {
        // Edge to edge, no margins: one cover-scaled frame fills the whole
        // canvas (frames are authored at the iDrive 7 page aspect, so on
        // that main screen nothing is cropped; the widget cover-crops).
        const cover = Math.max(vw / frames().width, vh / frames().height);
        const cw = frames().width * cover, ch = frames().height * cover;
        drawFrame(cv, index, vx + (vw - cw) / 2, vy + (vh - ch) / 2, cw, ch, fadeIn);
    }

    // title rises over the drift, then leaves before the trophy finale
    const titleIn = easeInOut((t - 4.8) / 0.7) * (1 - easeInOut((t - 6.6) / 0.5));
    if (titleIn > 0) {
        const size = vh * 0.16;
        const ty = vy + vh - vh * 0.10 + (1 - titleIn) * vh * 0.04;
        cv.fillRect(vx, ty - size * 0.72, vw, size * 1.05, alpha('#000000', 0.38 * titleIn));
        cv.text('M8', vx + vw * 0.5, ty, size, alpha('#ffffff', titleIn),
            { align: 'center', font: 'bold', spacing: size * 0.06 });
    }

    // fade to black at the very end so the close is not a hard cut
    const fade = easeInOut((t - (DURATION - 0.35)) / 0.35);
    if (fade > 0) cv.fillRect(vx, vy, vw, vh, alpha('#000000', fade));

}

let drawing = false; // re-entrancy guard: main + widget loops share this module
function drawScene(cv, W, H, t, view) {
    if (drawing) return; // a frame is already being drawn; skip, never recurse
    drawing = true;
    try { drawSceneInner(cv, W, H, t, view); }
    catch (e) {
        // never throw into the render loop, but do not hide the failure
        lastError = String((e && e.message) || e).slice(0, 80);
        try {
            cv.fillRect(0, 0, W, H, '#0a0f1e');
            cv.text('M8', W * 0.5, H * 0.52, H * 0.22, '#ffffff', { align: 'center', font: 'bold' });
            cv.text('ERR ' + lastError, W * 0.5, H * 0.72, Math.max(16, H * 0.05), '#ff5555',
                { align: 'center', font: 'label' });
        } catch (e2) { /* ignore */ }
    } finally { drawing = false; }
}

module.exports = { drawScene, DURATION };
