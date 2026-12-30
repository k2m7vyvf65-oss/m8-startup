'use strict';
/**
 * scene.js - M8 startup splash: GTA-style photo, zoom into her eye, drift
 * video revealed from the pupil, then the owner's M8 drift clip.
 * Frames live in frames.js (320x180, 10 fps, 65 frames, RGB24 posterized,
 * zlib+base64) and are inflated once, lazily.
 * drawScene(cv, W, H, t): t = seconds into the animation (0..DURATION).
 */
const zlib = require('zlib');
let FRAMES = null; // loaded lazily: parsing 2.9 MB of base64 must not block app start
function frames() { if (!FRAMES) FRAMES = require('./frames'); return FRAMES; }

const DURATION = 6.5; // seconds, then main.js closes the screen

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const easeInOut = (x) => { x = clamp01(x); return x * x * (3 - 2 * x); };
const alpha = (hex, a) => hex + ('0' + Math.round(clamp01(a) * 255).toString(16)).slice(-2);

let rgb = null;        // inflated RGB24 frames
let rgba = null;       // reusable RGBA buffer for one frame
let rgbaIndex = -1;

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

function drawScene(cv, W, H, t) {
    // dark backdrop with neon edge stripes (fills the sides of the wide screen)
    cv.gradientRect(0, 0, W, H, [[0, '#0a0f1e'], [0.55, '#101828'], [1, '#05070d']]);

    // video frame, 16:9, fitted inside the canvas and centred
    const scale = Math.min(W / frames().width, H / frames().height);
    const vw = frames().width * scale, vh = frames().height * scale;
    const vx = (W - vw) / 2, vy = (H - vh) / 2;
    const index = Math.max(0, Math.min(frames().count - 1, Math.floor(t * frames().fps)));
    const fadeIn = easeInOut(t / 0.35);
    if (cv.drawPicture) {
        cv.drawPicture(frameRGBA(index), frames().width, frames().height, vx, vy, vw, vh, fadeIn, null);
    } else {
        cv.drawImage(frameRGBA(index), frames().width, frames().height, vx, vy, vw, vh);
    }

    // M tricolour stripes on the side bars (wide screen) or top/bottom (widget)
    const stripeW = Math.max(4, W * 0.006);
    ['#5bb8e6', '#1c3f94', '#e22739'].forEach((c, i) => {
        if (vx > stripeW * 4) {
            cv.fillRect(vx - stripeW * (4 - i), vy, stripeW, vh, alpha(c, 0.9 * fadeIn));
            cv.fillRect(vx + vw + stripeW * (i + 1), vy, stripeW, vh, alpha(c, 0.9 * fadeIn));
        }
    });

    // title rises over the last second
    const titleIn = easeInOut((t - 5.4) / 0.7);
    if (titleIn > 0) {
        const size = H * 0.16;
        const ty = vy + vh - H * 0.10 + (1 - titleIn) * H * 0.04;
        cv.fillRect(vx, ty - size * 0.72, vw, size * 1.05, alpha('#000000', 0.38 * titleIn));
        cv.text('M8', W * 0.5, ty, size, alpha('#ffffff', titleIn),
            { align: 'center', font: 'bold', spacing: size * 0.06 });
    }

    // fade to black at the very end so the close is not a hard cut
    const fade = easeInOut((t - (DURATION - 0.5)) / 0.5);
    if (fade > 0) cv.fillRect(0, 0, W, H, alpha('#000000', fade));
}

module.exports = { drawScene, DURATION };
