'use strict';
/**
 * scene.js - M8 startup splash: GTA-style photo, zoom into her eye, drift
 * video revealed from the pupil, the owner's M8 drift clip, and at the
 * end the championship trophy alone on clean black.
 * Frames live in frames.js (416x148 wide, 10 fps, 93 frames, RGB24 posterized,
 * zlib+base64) and are inflated once, lazily.
 * drawScene(cv, W, H, t): t = seconds into the animation (0..DURATION).
 * cv is a software kit Canvas (canvas.js drawPicture), the same path the
 * home-screen widget uses. The GPU/Recorder picture path showed black on
 * the car (1.3.2), so it is not used at all any more.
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

function drawSceneInner(cv, W, H, t) {
    // dark backdrop with neon edge stripes (fills the sides of the wide screen)
    cv.gradientRect(0, 0, W, H, [[0, '#0a0f1e'], [0.55, '#101828'], [1, '#05070d']]);

    // Edge to edge, no margins: one cover-scaled frame fills the whole
    // canvas (frames are authored at the page aspect, so on the main
    // screen nothing is cropped; the widget cover-crops top/bottom).
    const index = Math.max(0, Math.min(frames().count - 1, Math.floor(t * frames().fps)));
    const fadeIn = easeInOut(t / 0.35);
    const cover = Math.max(W / frames().width, H / frames().height);
    const cw = frames().width * cover, ch = frames().height * cover;
    const bx = (W - cw) / 2, by = (H - ch) / 2;
    if (cv.picture && makePicture) {
        if (cv.alpha) cv.alpha(fadeIn);
        cv.picture(framePicture(index), bx, by, cw, ch);
        if (cv.alpha) cv.alpha(1);
    } else if (cv.drawPicture) {
        cv.drawPicture(frameRGBA(index), frames().width, frames().height, bx, by, cw, ch, fadeIn, null);
    } else if (cv.drawImage) {
        cv.drawImage(frameRGBA(index), frames().width, frames().height, bx, by, cw, ch);
    } else {
        throw new Error('no picture path on canvas');
    }

    // title rises over the drift, then leaves before the trophy finale
    const titleIn = easeInOut((t - 4.8) / 0.7) * (1 - easeInOut((t - 6.6) / 0.5));
    if (titleIn > 0) {
        const size = H * 0.16;
        const ty = H - H * 0.10 + (1 - titleIn) * H * 0.04;
        cv.fillRect(0, ty - size * 0.72, W, size * 1.05, alpha('#000000', 0.38 * titleIn));
        cv.text('M8', W * 0.5, ty, size, alpha('#ffffff', titleIn),
            { align: 'center', font: 'bold', spacing: size * 0.06 });
    }

    // fade to black at the very end so the close is not a hard cut
    const fade = easeInOut((t - (DURATION - 0.35)) / 0.35);
    if (fade > 0) cv.fillRect(0, 0, W, H, alpha('#000000', fade));

}

let drawing = false; // re-entrancy guard: main + widget loops share this module
function drawScene(cv, W, H, t) {
    if (drawing) return; // a frame is already being drawn; skip, never recurse
    drawing = true;
    try { drawSceneInner(cv, W, H, t); }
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
