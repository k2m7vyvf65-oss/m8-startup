'use strict';
/**
 * view.js - M Judge screen drawing (1600x520 logical, iDrive 7 page).
 * Pure drawing on a kit Canvas/Recorder: same code renders in the car and
 * in tools/make_preview.js on a PC. Hebrew UI (0.3.0): strings are written
 * in logical order and converted with hebrew.js visual() before drawing,
 * because the kit canvas draws strictly left-to-right. Layout is mirrored
 * RTL: tabs run right-to-left (דריפט first, at the right), labels are
 * right-aligned, bars fill from the right. Hebrew glyphs come
 * from kit/runtime/fonts/hebrew.json (Noto Sans Hebrew Bold, baked by
 * tools/bake_hebrew_font.py); fonts.get() switches to it for any string
 * containing Hebrew. Title stays Latin neon "M JUDGE".
 *
 * Style (0.2.0): GTA Vice City neon, like the owner's M8 startup animation -
 * sunset gradient sky, striped synthwave sun, palm + skyline silhouettes,
 * neon pink/cyan outlined tabs and semi-transparent dark panels so the big
 * numbers stay readable, chrome-neon title, gold stars with a pink halo.
 *
 * Canvas limits honoured: no shadowBlur/glow primitive and no clip() in the
 * software Canvas, so glow is faked with translucent offset copies (8-digit
 * hex alpha works in both the Recorder and the software Canvas) and the sun
 * stripes are chord polygons. Only primitives present in both paths are
 * used: gradientRect, rampRect, roundRect, strokeRoundRect, circle, line,
 * polyline, fill, text, textWidth. Node 8 compatible.
 */
const { visual, hasHebrew } = require('./hebrew');
const { LIVE_GROUPS, liveRowsForGroup, livePage, gaugeSignal, normalizeGaugeSlots } = require('./logic');
const W = 1600, H = 520;
/* Photoreal car picture (0.15.0): cropped from the owner reference render,
 * embedded in carimage.js (premultiplied RGBA, zlib+base64, lazy inflate).
 * Recorder path uses a GPU picture; software Canvas blends the same pixels. */
let makePicture = null;
try { makePicture = require('./kit/record').makePicture; }
catch (e) { try { makePicture = require('../../kit/runtime/record').makePicture; } catch (e2) { /* software only */ } }
let carPic = null, carRGBA = null;
function carPixels() {
    if (!carRGBA) {
        const img = require('./carimage');
        carRGBA = require('zlib').inflateSync(Buffer.from(img.data, 'base64'));
        carRGBA.w = img.width; carRGBA.h = img.height;
    }
    return carRGBA;
}
function drawCarImage(cv, x, y, w, h) {
    try {
        if (cv.picture && makePicture) {
            if (!carPic) { const px = carPixels(); carPic = makePicture(px.w, px.h, () => px); }
            cv.picture(carPic, x, y, w, h, 0);
        } else if (cv.drawPicture) {
            const px = carPixels();
            cv.drawPicture(px, px.w, px.h, x, y, w, h, 1, null);
        } else { drawDriftCar3D(cv, x + w / 2, y + h / 2, 24, 0, 0, 1.24); }
    } catch (e) { drawDriftCar3D(cv, x + w / 2, y + h / 2, 24, 0, 0, 1.24); }
}

/* Transparent M8 + neon ring (0.20.0, owner M-Judge-UI.zip): ringimage.js,
 * drawn 696x232 at x=452 y=194 exactly per the owner spec. */
let ringPic = null, ringRGBA = null;
function drawRingImage(cv, x, y, w, h) {
    try {
        if (!ringRGBA) {
            const img = require('./ringimage');
            ringRGBA = require('zlib').inflateSync(Buffer.from(img.data, 'base64'));
            ringRGBA.w = img.width; ringRGBA.h = img.height;
        }
        if (cv.picture && makePicture) {
            if (!ringPic) ringPic = makePicture(ringRGBA.w, ringRGBA.h, () => ringRGBA);
            cv.picture(ringPic, x, y, w, h, 0);
            return true;
        } else if (cv.drawPicture) {
            cv.drawPicture(ringRGBA, ringRGBA.w, ringRGBA.h, x, y, w, h, 1, null);
            return true;
        }
    } catch (e) { /* fall through */ }
    return false;
}

/* Transparent M8 rear view (0.22.0, owner M-Judge-Launch.zip):
 * rearimage.js, drawn 336x224 at x=632 y=192 per the ZIP spec. */
let rearPic = null, rearRGBA = null;
function drawRearImage(cv, x, y, w, h) {
    try {
        if (!rearRGBA) {
            const img = require('./rearimage');
            rearRGBA = require('zlib').inflateSync(Buffer.from(img.data, 'base64'));
            rearRGBA.w = img.width; rearRGBA.h = img.height;
        }
        if (cv.picture && makePicture) {
            if (!rearPic) rearPic = makePicture(rearRGBA.w, rearRGBA.h, () => rearRGBA);
            cv.picture(rearPic, x, y, w, h, 0);
            return true;
        } else if (cv.drawPicture) {
            cv.drawPicture(rearRGBA, rearRGBA.w, rearRGBA.h, x, y, w, h, 1, null);
            return true;
        }
    } catch (e) { /* fall through */ }
    return false;
}

/* Full gauges background (0.18.0): the owner reference render itself -
 * header, tabs, gauges, car and buttons - with demo numbers painted
 * out (gaugesbg.js). Live values + arcs are drawn over it below. */
let bgPic = null, bgRGBA = null;
function bgPixels() {
    if (!bgRGBA) {
        const img = require('./gaugesbg');
        bgRGBA = require('zlib').inflateSync(Buffer.from(img.data, 'base64'));
        bgRGBA.w = img.width; bgRGBA.h = img.height;
    }
    return bgRGBA;
}
function drawGaugesBg(cv) {
    try {
        if (cv.picture && makePicture) {
            if (!bgPic) { const px = bgPixels(); bgPic = makePicture(px.w, px.h, () => px); }
            cv.picture(bgPic, 0, 0, W, H, 0);
            return true;
        } else if (cv.drawPicture) {
            const px = bgPixels();
            cv.drawPicture(px, px.w, px.h, 0, 0, W, H, 1, null);
            return true;
        }
    } catch (e) { /* fall through to vector gauges */ }
    return false;
}

const MODES = ['דריפט', 'לאנץ׳', 'שעונים', 'יומן', 'גילוי', 'תקלות'];
const C = {
    // Vice City palette
    sky: [[0, '#05070d'], [0.5, '#04060b'], [1, '#020308']],
    silhouette: '#05070d',
    panel: '#050a14e6',
    panelSoft: '#07101ee6',
    text: '#ffffff', dim: '#b8c7dd', faint: '#6f819c',
    pink: '#ff1f9d', pinkSoft: '#ff5fc8', cyan: '#00e5ff', cyanSoft: '#7df9ff',
    purple: '#7b2ff7', orange: '#ff9e3d', gold: '#ffd166',
    green: '#39ff88', amber: '#ffb347', red: '#ff2e63', blue: '#00c2ff',
    mLight: '#35b6ff', mDark: '#1746a8', mRed: '#e52b3c',
};

const fmt = (v, digits) => (v === null || v === undefined || !isFinite(v) ? '--' : Number(v).toFixed(digits));
const fmtTime = (v) => (v === null || v === undefined || !isFinite(v) ? '--.--' : Number(v).toFixed(2));
// 8-digit hex with alpha, e.g. alpha('#ff2e88', 0.25) -> '#ff2e8840'
function alpha(hex, a) {
    const v = Math.max(0, Math.min(255, Math.round(a * 255)));
    return hex + (v < 16 ? '0' : '') + v.toString(16);
}
// deterministic pseudo-random for skyline windows (same frame every redraw)
function rnd(seed) {
    let x = (seed * 2654435761) >>> 0;
    x ^= x >> 13; x = (x * 1274126177) >>> 0; x ^= x >> 16;
    return (x >>> 0) / 4294967296;
}

/* ---------------- backdrop: sky, sun, skyline, palms ---------------- */

function sun(cv) {
    // striped synthwave sun centred behind the panels; horizontal chord
    // bands with gaps that widen towards the bottom (no clip() available)
    const cx = W / 2, cy = 332, r = 206;
    const bands = 15;
    const top = ['#ffe259', '#ffb347', '#ff8c42', '#ff6b6b', '#ff2e88', '#d6336c', '#a11c68'];
    for (let i = 0; i < bands; i++) {
        const t0 = i / bands, t1 = (i + 1) / bands;
        const gap = 0.012 + t0 * t0 * 0.055;         // stripe gap grows downwards
        const y0 = cy - r + 2 * r * t0, y1 = cy - r + 2 * r * (t1 - gap);
        if (y1 <= y0) continue;
        const halfAt = (yy) => { const dy = (yy - cy) / r; return r * Math.sqrt(Math.max(0, 1 - dy * dy)); };
        const h0 = halfAt(y0), h1 = halfAt(y1);
        if (h0 < 2 && h1 < 2) continue;
        const col = top[Math.min(top.length - 1, Math.floor(t0 * top.length))];
        cv.fill([[cx - h0, y0], [cx + h0, y0], [cx + h1, y1], [cx - h1, y1]], alpha(col, 0.9));
    }
    // horizon glow line
    cv.fillRect(0, 458, W, 10, alpha(C.pink, 0.20));
    cv.fillRect(0, 462, W, 3, alpha(C.pinkSoft, 0.55));
}

function skyline(cv) {
    // dark buildings along the bottom strip, lit windows in neon colours
    const base = H, col = C.silhouette;
    let x = -10, i = 0;
    while (x < W + 10) {
        const bw = 46 + rnd(i * 3 + 1) * 74;
        const bh = 15 + rnd(i * 3 + 2) * 30;         // tops stay below the panels
        cv.fillRect(x, base - bh, bw, bh, col);
        if (rnd(i * 3 + 3) > 0.55) {                // rooftop block / antenna
            cv.fillRect(x + bw * 0.32, base - bh - 9, bw * 0.3, 9, col);
            cv.fillRect(x + bw * 0.45, base - bh - 22, 3, 14, col);
            cv.circle(x + bw * 0.45 + 1.5, base - bh - 24, 3, alpha(C.pink, 0.9));
        }
        const cols = Math.floor(bw / 15), rows = Math.floor(bh / 14);
        for (let a = 0; a < cols; a++) for (let b = 0; b < rows; b++) {
            const s = i * 131 + a * 17 + b * 7;
            if (rnd(s) > 0.52) {
                const wc = rnd(s + 1) > 0.5 ? C.cyanSoft : (rnd(s + 2) > 0.5 ? C.pinkSoft : C.gold);
                cv.fillRect(x + 6 + a * 15, base - bh + 6 + b * 14, 5, 7, alpha(wc, 0.75));
            }
        }
        x += bw + 4 + rnd(i * 5 + 4) * 16;
        i++;
    }
}

function palm(cv, x, dir, scale) {
    // silhouette palm at a screen edge: curved trunk + drooping fronds.
    // dir = +1 leans right (left edge), -1 leans left (right edge).
    const topX = x + dir * 46 * scale, topY = 96 * scale;
    const trunk = [];
    for (let i = 0; i <= 10; i++) {
        const t = i / 10;
        trunk.push([x + dir * 46 * scale * t * t, H - (H - topY) * t]);
    }
    cv.polyline(trunk, 17 * scale, C.silhouette);
    const fronds = 8;
    for (let f = 0; f < fronds; f++) {
        // fan of fronds, longer towards the screen centre, drooping at the tip
        const a = (-168 + f * (156 / (fronds - 1))) * Math.PI / 180;
        const len = (86 + 34 * Math.sin(f / (fronds - 1) * Math.PI)) * scale;
        const pts = [];
        for (let i = 0; i <= 8; i++) {
            const t = i / 8;
            pts.push([
                topX + dir * Math.cos(a) * len * t,
                topY + Math.sin(a) * len * 0.62 * t + 58 * scale * t * t,
            ]);
        }
        cv.polyline(pts, 8 * scale, alpha(C.pink, 0.30));   // neon rim light
        cv.polyline(pts.map((p) => [p[0], p[1] - 3 * scale]), 7 * scale, C.silhouette);
    }
    cv.circle(topX, topY + 4 * scale, 9 * scale, C.silhouette);  // coconuts
    cv.circle(topX + dir * 13 * scale, topY + 9 * scale, 7 * scale, C.silhouette);
}

function backdrop(cv) {
    cv.gradientRect(0, 0, W, H, C.sky);
    // faint perspective grid floor, like the reference render
    for (let i = 0; i <= 24; i++) {
        const x = i * (W / 24);
        cv.line(x, 470, 800 + (x - 800) * 1.7, H, 1, alpha(C.cyan, 0.05));
    }
    for (let i = 0; i < 5; i++) {
        const y = 452 + i * i * 3.4;
        cv.line(0, y, W, y, 1, alpha(C.cyan, 0.05));
    }
    // diagonal M slash band across the top centre (reference header)
    [[C.mDark, 0], ['#0b3f8f', 46], [C.pink, 92]].forEach((b) => {
        const x = 700 + b[1];
        cv.fill([[x, 0], [x + 34, 0], [x - 14, 58], [x - 48, 58]], alpha(b[0], 0.55));
    });
    cv.fillRect(0, 57, W, 2, alpha(C.cyan, 0.35));
}

/* ---------------- chrome / neon helpers ---------------- */

function neonText(cv, str, x, y, size, core, glow, opts) {
    // fake glow: translucent copies around a bright core (no shadowBlur)
    const s = visual(str);
    const o = Object.assign({}, opts);
    if (hasHebrew(str)) o.spacing = 0;   // letter-spacing looks wrong on Hebrew
    const d = Math.max(2, size * 0.045);
    [[-d, 0], [d, 0], [0, -d], [0, d], [-d, -d], [d, d]].forEach((off) =>
        cv.text(s, x + off[0], y + off[1], size, alpha(glow, 0.18), o));
    cv.text(s, x, y, size, core, o);
}
function neonLine(cv, x0, y0, x1, y1, col) {
    cv.line(x0, y0, x1, y1, 7, alpha(col, 0.25));
    cv.line(x0, y0, x1, y1, 2.5, col);
}
function mStripes(cv, x, y, h) {
    // three slanted M bars, neon edition
    const cols = [C.mLight, C.mDark, C.mRed], w = h * 0.34, slant = h * 0.42;
    cols.forEach((col, i) => {
        const bx = x + i * (w + 4);
        cv.fill([[bx + slant + 3, y + 3], [bx + slant + w + 3, y + 3], [bx + w + 3, y + h + 3], [bx + 3, y + h + 3]],
            alpha(col, 0.35));
        cv.fill([[bx + slant, y], [bx + slant + w, y], [bx + w, y + h], [bx, y + h]], col);
    });
    return x + 3 * (w + 4) + slant;
}

function tabRects() {
    // RTL: mode 0 (דריפט) is the rightmost tab; rects stay in mode order so
    // main.js tap handling (rects[i] -> mode i) is unchanged.
    const y = 60, h = 46, gap = 0, total = W - 32;
    const w = (total - gap * (MODES.length - 1)) / MODES.length;
    return MODES.map((name, i) => ({ name, x: W - 16 - (i + 1) * w - i * gap, y, w, h }));
}

function header(cv, state) {
    backdrop(cv);
    const d = state.data || {};
    // left: M stripes + model / chassis + DEMO badge (reference: M8 / F93)
    mStripes(cv, 22, 12, 30);
    const model = state.model || 'M8';
    const chassis = model === 'M8' ? ' / F93' : '';
    neonText(cv, model + chassis, 108, 38, 34, '#ffffff', C.cyan,
        { align: 'left', font: 'bold', spacing: 1 });
    if (d.demo) {
        cv.strokeRoundRect(268, 13, 72, 28, 5, 2, C.cyan);
        cv.text('DEMO', 304, 34, 19, C.cyanSoft, { align: 'center', font: 'bold', spacing: 2 });
    }
    // right: M JUDGE + M stripes
    const stripesW = 54;
    mStripes(cv, W - 22 - stripesW, 12, 30);
    neonText(cv, 'M JUDGE', W - 22 - stripesW - 18, 40, 40, '#ffffff', C.cyan,
        { align: 'right', font: 'bold', spacing: 2 });
    // flat Hebrew tabs with dividers, active = cyan underline (reference)
    tabRects().forEach((r, i) => {
        const active = state.mode === i;
        if (i > 0) cv.line(r.x + r.w, r.y + 6, r.x + r.w, r.y + r.h - 6, 1.5,
            alpha(C.cyanSoft, 0.25));
        if (active) {
            cv.fillRect(r.x + 14, r.y + r.h - 4, r.w - 28, 4, C.cyan);
            cv.fillRect(r.x + 14, r.y + r.h - 8, r.w - 28, 4, alpha(C.cyan, 0.30));
            neonText(cv, r.name, r.x + r.w / 2, r.y + 33, 28, '#ffffff', C.cyan,
                { align: 'center', font: 'bold' });
        } else {
            cv.text(visual(r.name), r.x + r.w / 2, r.y + 33, 28, C.dim,
                { align: 'center', font: 'bold' });
        }
    });
    cv.fillRect(0, 106, W, 2, alpha(C.cyan, 0.30));
}

function panel(cv, x, y, w, h, accent) {
    const col = accent || C.cyan;
    cv.roundRect(x, y, w, h, 10, C.panel);
    cv.strokeRoundRect(x, y, w, h, 10, 6, alpha(col, 0.14));   // neon halo
    cv.strokeRoundRect(x, y, w, h, 10, 2, alpha(col, 0.75));
}
function label(cv, s, x, y, size, col, align) {
    cv.text(visual(s), x, y, size || 26, col || C.cyanSoft,
        { align: align || 'right', font: 'bold', spacing: hasHebrew(s) ? 0 : 3 });
}
function star(cv, cx, cy, r, col) {
    const pts = [];
    for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + i * Math.PI / 5, rad = i % 2 ? r * 0.45 : r;
        pts.push([cx + rad * Math.cos(a), cy + rad * Math.sin(a)]);
    }
    cv.fill(pts, col);
}
function stars(cv, cx, cy, r, filled) {
    for (let i = 0; i < 5; i++) {
        const x = cx + (2 - i) * r * 2.3;   // first star at the right (RTL)
        if (i < filled) {
            star(cv, x, cy, r * 1.28, alpha(C.pink, 0.35));    // pink halo
            star(cv, x, cy, r, C.gold);
            star(cv, x, cy - r * 0.12, r * 0.55, '#fff3c4');
        } else {
            star(cv, x, cy, r, '#1c2c47');
        }
    }
}
function footer(cv, state, note, hideSpeed) {
    const d = state.data || {};
    // RTL footer: note at the right, speed/rpm at the left; dark shadow
    // first because the footer sits over the skyline silhouettes
    cv.text(visual(note || ''), W - 95, H - 17, 22, alpha('#000000', 0.85),
        { align: 'right', font: 'label' });
    cv.text(visual(note || ''), W - 96, H - 18, 22, '#e8d8ff',
        { align: 'right', font: 'label' });
    if (!hideSpeed) {
        const s = visual(fmt(d.speed, 0) + ' קמ״ש · ' + fmt(d.rpm, 0) + ' סל״ד');
        cv.text(s, 97, H - 17, 26, alpha('#000000', 0.85), { align: 'left', font: 'bold' });
        cv.text(s, 96, H - 18, 26, C.cyanSoft, { align: 'left', font: 'bold' });
    }
}

/* ---------------- modes ---------------- */

/* Drift screen (0.10.0, car 0.10.1): layout almost identical to the owner's two
 * reference photos, more GTA / Vice City neon and pseudo-3D. Open layout,
 * NO boxed panels: full-bleed blue-purple -> pink/orange scene, thin
 * divider lines, angle column LEFT, speed column RIGHT (as in the
 * reference), centre perspective-ellipse dial with a rear-three-quarter
 * black coupe (shaded polygons, glowing tail lights, smoke trails
 * streaming from the rear tyres), points + multiplier + bonuses on top.
 * After a slide ends, a summary card (stars, points, max angle,
 * duration, distance, שיא חדש!) replaces the points row for ~6 s.
 * All angles are estimates from lateral G + speed (logic.js); labels say
 * אומדן and counter-steer is -- until a steering signal is verified. */
function fmtThousands(v) {
    const n = String(Math.round(Math.abs(v || 0)));
    return n.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}
function ellipsePts(cx, cy, rx, ry, a0, a1, n) {
    const pts = [];
    for (let i = 0; i <= n; i++) {
        const a = a0 + (a1 - a0) * i / n;
        pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
    }
    return pts;
}
function arcPts(cx, cy, r, a0, a1, n) {
    return ellipsePts(cx, cy, r, r, a0, a1, n);
}

/* Pseudo-3D M8 Gran Coupe (0.10.1), rear three-quarter from above.
 * A real pinhole camera behind/above the car (not a top-down squash):
 * local coords u = longitudinal (nose +184, tail -184), v = lateral
 * (+v = car's left), z = height. The body and glasshouse are smooth
 * meshes lofted through cross-sections (wide rear haunches, tapered
 * cabin, fastback roofline to a short decklid with lip spoiler), each
 * quad flat-shaded from its 3D normal with a neon fresnel rim, painter
 * sorted far-to-near and backface culled. Heading rotates with the
 * drift angle (positive = nose left, as in the reference), so at 0 deg
 * it reads as a wide, low straight rear view and at +-36 deg as a
 * rear three-quarter with the near flank, counter-steered front wheel,
 * L-shaped tail lights, quad exhausts and soft smoke streaming back. */
function drawDriftCar3D(cv, cx, cy, angleSigned, speed, phase, scale) {
    scale = scale || 1;
    const A = angleSigned * Math.PI / 180;
    const F = [-Math.sin(A), Math.cos(A)];        // nose direction (world X,Y)
    const L = [-Math.cos(A), -Math.sin(A)];       // car's left (world X,Y)
    const D = 520, HC = 240, FOC = 610 * scale, TH = 21 * Math.PI / 180;
    const COS = Math.cos(TH), SIN = Math.sin(TH);
    const OY = cy - 18;                            // optical centre
    // local (u,v,z) -> [screenX, screenY, cameraDepth]
    const P = (u, v, z) => {
        const X = u * 0.94 * F[0] + v * L[0];
        const Y = u * 0.94 * F[1] + v * L[1];
        const ry = Y + D, rz = z - HC;
        const depth = ry * COS - rz * SIN;
        const up = ry * SIN + rz * COS;
        return [cx + FOC * X / depth, OY - FOC * up / depth, depth];
    };
    const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
    const lerp = (a, b, t) => a + (b - a) * t;
    // smooth (smoothstep) interpolation through [u, value] control points
    const prof = (pts, u) => {
        if (u <= pts[0][0]) return pts[0][1];
        for (let i = 1; i < pts.length; i++) {
            if (u <= pts[i][0]) {
                const t = (u - pts[i - 1][0]) / (pts[i][0] - pts[i - 1][0]);
                return lerp(pts[i - 1][1], pts[i][1], t * t * (3 - 2 * t));
            }
        }
        return pts[pts.length - 1][1];
    };
    // M8 Gran Coupe proportions: long, low, wide haunches, tapered cabin
    const HW = [[-184, 64], [-178, 74], [-152, 78], [-118, 80.5], [-80, 78],
        [-30, 76], [30, 75], [80, 76], [118, 77], [150, 75], [172, 70], [184, 56]];
    const SHOULDER = [[-184, 40], [-160, 48], [-120, 51], [-60, 52], [0, 51],
        [60, 49], [110, 45], [150, 39], [184, 27]];
    const DECK = [[-184, 45], [-160, 51], [-120, 53], [-60, 52], [0, 51],
        [60, 49], [110, 45], [150, 38], [184, 28]];
    const CABW = [[-130, 12], [-118, 34], [-96, 44], [-64, 48], [-28, 49],
        [8, 49], [36, 47], [54, 41], [70, 25], [80, 6]];
    const ROOF = [[-130, 51], [-118, 59], [-96, 66], [-64, 69.5], [-28, 70.5],
        [8, 70.5], [36, 68], [54, 61], [70, 50], [80, 46]];
    const CABBASE = [[-130, 49], [-64, 50], [0, 49.5], [54, 47], [80, 45]];

    const hex = (r, g, b, a) => {
        const h = (x) => ('0' + clamp(Math.round(x), 0, 255).toString(16)).slice(-2);
        return '#' + h(r) + h(g) + h(b) +
            (a === undefined ? '' : h(clamp(a, 0, 1) * 255));
    };
    const LIGHT = [-0.42, -0.55, 0.72];           // key light, camera-left above
    const VIEW = [0, -0.92, 0.39];                // towards the camera
    const quads = [];
    // material: base rgb, ambient, diffuse gain, rim rgb + strength
    const MAT = {
        body: { c: [40, 44, 58], amb: 0.55, dif: 1.05, rim: [255, 46, 136], rimK: 0.28 },
        bodyTop: { c: [30, 34, 48], amb: 0.62, dif: 1.1, rim: [0, 229, 255], rimK: 0.22 },
        glass: { c: [12, 34, 56], amb: 0.6, dif: 1.15, rim: [125, 249, 255], rimK: 0.45 },
        roof: { c: [46, 50, 66], amb: 0.7, dif: 1.05, rim: [255, 113, 206], rimK: 0.25 },
        dark: { c: [12, 13, 22], amb: 0.7, dif: 0.8, rim: [123, 47, 247], rimK: 0.35 },
    };
    function addQuad(p3, mat, force) {
        // world points + normal for shading / culling
        const w = p3.map((q) => [
            q[0] * 0.94 * F[0] + q[1] * L[0],
            q[0] * 0.94 * F[1] + q[1] * L[1],
            q[2],
        ]);
        const e1 = [w[1][0] - w[0][0], w[1][1] - w[0][1], w[1][2] - w[0][2]];
        const e2 = [w[2][0] - w[0][0], w[2][1] - w[0][1], w[2][2] - w[0][2]];
        let n = [e1[1] * e2[2] - e1[2] * e2[1],
                 e1[2] * e2[0] - e1[0] * e2[2],
                 e1[0] * e2[1] - e1[1] * e2[0]];
        const nl = Math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]) || 1;
        n = [n[0] / nl, n[1] / nl, n[2] / nl];
        let facing = n[0] * VIEW[0] + n[1] * VIEW[1] + n[2] * VIEW[2];
        if (facing < 0) { n = [-n[0], -n[1], -n[2]]; facing = -facing; }
        if (!force && facing < 0.015) return;     // backface
        const dif = Math.max(0, n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2]);
        const rim = Math.pow(1 - facing, 3) * mat.rimK;
        let k = mat.amb + mat.dif * dif;
        const cu = (p3[0][0] + p3[2][0]) / 2, cvv2 = (p3[0][1] + p3[2][1]) / 2;
        const cz = (p3[0][2] + p3[2][2]) / 2;
        if (mat === MAT.bodyTop || mat === MAT.roof) {
            k += 0.55 * Math.exp(-Math.pow(cvv2 / 26, 2));       // centre sheen
            k += 0.18 * Math.exp(-Math.pow((cu + 40) / 90, 2));
        } else if (mat === MAT.glass) {
            k += 0.5 * Math.exp(-Math.pow((cu + cvv2 * 0.7 + 30) / 55, 2)); // glass streak
        } else if (mat === MAT.body) {
            k += 0.35 * clamp((cz - 8) / 44, 0, 1);              // flank gradient
        }
        const col = hex(
            mat.c[0] * k + mat.rim[0] * rim,
            mat.c[1] * k + mat.rim[1] * rim,
            mat.c[2] * k + mat.rim[2] * rim);
        const pts = p3.map((q) => P(q[0], q[1], q[2]));
        quads.push({
            pts: pts.map((q) => [q[0], q[1]]),
            depth: (pts[0][2] + pts[1][2] + pts[2][2] + pts[3][2]) / 4,
            col,
        });
    }
    const poly3 = (pts3, col) => cv.fill(
        pts3.map((q) => { const p = P(q[0], q[1], q[2]); return [p[0], p[1]]; }), col);
    const line3 = (a, b, wdt, col) => {
        const A2 = P(a[0], a[1], a[2]), B2 = P(b[0], b[1], b[2]);
        cv.line(A2[0], A2[1], B2[0], B2[1], wdt, col);
    };
    const path3 = (pts3, wdt, col) => cv.polyline(
        pts3.map((q) => { const p = P(q[0], q[1], q[2]); return [p[0], p[1]]; }), wdt, col);

    const ang = Math.abs(angleSigned);
    const nearSide = angleSigned >= 0 ? 1 : -1;   // +v flank faces camera

    /* ---- ground: contact shadow, neon underglow, soft smoke ---- */
    const footprint = (du, dv) => {
        const pts = [];
        for (let i = 0; i < 40; i++) {
            const t = i / 40 * Math.PI * 2;
            const p = P(Math.cos(t) * du, Math.sin(t) * dv, 0);
            pts.push([p[0], p[1]]);
        }
        return pts;
    };
    cv.fill(footprint(198, 96), alpha('#000000', 0.42));
    cv.fill(footprint(188, 88), alpha(C.pink, 0.13));
    cv.fill(footprint(172, 78), alpha(C.cyan, 0.07));
    cv.fill(footprint(160, 70), alpha('#000000', 0.35));
    const rearContact = (side) => P(-118, side * 72, 2);
    if (ang > 4 && speed > 10) {
        [-1, 1].forEach((side, wi) => {
            const start = rearContact(side);
            const behind = P(-118 - 150, side * 72, 2);
            let dx = behind[0] - start[0], dy = behind[1] - start[1];
            const bl = Math.sqrt(dx * dx + dy * dy) || 1;
            dx /= bl; dy /= bl;
            const len = Math.min(240, 140 + ang * 2.0);
            // soft white smoke only (clean reference look)
            for (let i = 0; i < 20; i++) {
                const t = (i + phase) / 20;
                const spread = (rnd(i * 11 + wi * 37) - 0.5) * 86 * t;
                const px = start[0] + dx * t * len - dy * spread;
                const py = start[1] + dy * t * len + dx * spread - t * 22;
                const r = 7 + t * (23 + ang * 0.35) * Math.min(1.2, speed / 55);
                cv.circle(px, py, r, alpha('#eef2f8', 0.11 * (1 - t) + 0.015));
            }
        });
    }

    /* ---- wheels (far side first, near side after the body) ---- */
    function wheel(side, u, steerDeg, withArch) {
        const hw = prof(HW, u);
        const vc = side * (hw - 7), zc = 23, R = 23;
        const steer = steerDeg * Math.PI / 180;
        const disc = (r, vOff, col, n) => {
            const pts = [];
            const nn = n || 26;
            for (let i = 0; i < nn; i++) {
                const t = i / nn * Math.PI * 2;
                const du = Math.cos(t) * r * Math.cos(steer);
                const dv = Math.cos(t) * r * Math.sin(steer);
                const p = P(u + du, vc + vOff + dv, zc + Math.sin(t) * r);
                pts.push([p[0], p[1]]);
            }
            cv.fill(pts, col);
            return pts;
        };
        if (withArch) {                                          // arch shadow
            const arch = [];
            for (let i = 0; i <= 20; i++) {
                const t = Math.PI * (0.12 + 1.76 * i / 20);      // lower 88% of disc
                const du = Math.cos(t) * (R + 5) * Math.cos(steer);
                const dv = Math.cos(t) * (R + 5) * Math.sin(steer);
                const p = P(u + du, vc + side * 1.2 + dv,
                    Math.min(zc + Math.sin(t) * (R + 5), prof(SHOULDER, u) - 1));
                arch.push([p[0], p[1]]);
            }
            cv.fill(arch, '#04050a');
        }
        disc(R, -side * 3.5, '#05060a');                             // tyre inner face
        disc(R, side * 3.5, '#07080d');                              // tyre outer face
        disc(R * 0.82, side * 6.2, '#14161f');                     // sidewall
        const facing = Math.abs(Math.sin(A + steer));
        if (facing < 0.22) return;                                 // edge-on: no spokes
        disc(R * 0.66, side * 6.8, '#3c4252');                     // brake disc
        disc(R * 0.60, side * 7.4, '#1d2029');                     // rim barrel
        const hub = P(u, vc + side * 8.4, zc);
        for (let i = 0; i < 5; i++) {                              // 5 double spokes
            [-0.10, 0.10].forEach((off) => {
                const t = i / 5 * Math.PI * 2 + 0.45 + off;
                const du = Math.cos(t) * R * 0.60 * Math.cos(steer);
                const dv = Math.cos(t) * R * 0.60 * Math.sin(steer);
                const tip = P(u + du, vc + side * 8.4 + dv, zc + Math.sin(t) * R * 0.60);
                cv.line(hub[0], hub[1], tip[0], tip[1], 3.4, '#aeb6c9');
            });
        }
        // red caliper hint behind the spokes
        const cal = P(u - 6, vc + side * 7.8, zc + 5);
        cv.circle(cal[0], cal[1], 3.6, alpha(C.red, 0.9));
        cv.circle(hub[0], hub[1], 3.4, '#c9d1e2');
        cv.circle(hub[0], hub[1], 1.6, '#22263a');
    }
    const steer = -clamp(angleSigned * 0.22, -10, 10);   // counter-steer visual
    wheel(-nearSide, -118, 0, false);
    if (ang >= 12) wheel(-nearSide, 118, steer, false);

    /* ---- body mesh: lofted cross-sections, sill -> shoulder -> deck ---- */
    const bodyProfile = (u) => {
        const hw = prof(HW, u), sh = prof(SHOULDER, u), dk = prof(DECK, u);
        const half = [
            [-0.86, 7], [-0.97, 15], [-1.015, 26], [-1.0, sh - 6],
            [-0.955, sh], [-0.80, dk - 1.6], [-0.55, dk + 0.4],
            [-0.28, dk + 1.2], [0, dk + 1.6],
        ];
        const pts = half.map((q) => [q[0] * hw, q[1]]);
        for (let i = half.length - 2; i >= 0; i--) pts.push([-half[i][0] * hw, half[i][1]]);
        return pts;
    };
    const stations = [];
    for (let u = -184; u <= 184; u += 5) stations.push(u);
    if (stations[stations.length - 1] < 184) stations.push(184);
    for (let s = 0; s < stations.length - 1; s++) {
        const u0 = stations[s], u1 = stations[s + 1];
        const p0 = bodyProfile(u0), p1 = bodyProfile(u1);
        for (let j = 0; j < p0.length - 1; j++) {
            const topSeg = j >= 4 && j <= p0.length - 6;
            addQuad([
                [u0, p0[j][0], p0[j][1]], [u1, p1[j][0], p1[j][1]],
                [u1, p1[j + 1][0], p1[j + 1][1]], [u0, p0[j + 1][0], p0[j + 1][1]],
            ], topSeg ? MAT.bodyTop : MAT.body);
        }
    }
    /* ---- glasshouse mesh: fastback cabin, narrower than the body ---- */
    const cabProfile = (u) => {
        const hw = prof(CABW, u), rf = prof(ROOF, u), bs = prof(CABBASE, u);
        const half = [
            [-1.0, bs], [-1.0, bs + (rf - bs) * 0.42], [-0.90, rf - 6],
            [-0.68, rf - 2.2], [-0.42, rf + 0.3], [-0.18, rf + 1.0], [0, rf + 1.3],
        ];
        const pts = half.map((q) => [q[0] * hw, q[1]]);
        for (let i = half.length - 2; i >= 0; i--) pts.push([-half[i][0] * hw, half[i][1]]);
        return pts;
    };
    const cabStations = [];
    for (let u = -130; u <= 80; u += 5) cabStations.push(u);
    if (cabStations[cabStations.length - 1] < 80) cabStations.push(80);
    for (let s = 0; s < cabStations.length - 1; s++) {
        const u0 = cabStations[s], u1 = cabStations[s + 1], um = (u0 + u1) / 2;
        const p0 = cabProfile(u0), p1 = cabProfile(u1);
        for (let j = 0; j < p0.length - 1; j++) {
            const vf = Math.abs(p0[j][0]) / Math.max(1, prof(CABW, u0));
            let mat;
            if (vf > 0.84) {
                // side glass, with body-colour C-pillar / A-pillar ends
                mat = (um > -88 && um < 50) ? MAT.glass : MAT.body;
            } else if (vf > 0.55) {
                mat = (um > -56 && um < 34) ? MAT.roof : MAT.glass;
            } else {
                // roof panel between the slopes, glass on the slopes
                mat = (um > -54 && um < 32) ? MAT.roof : MAT.glass;
            }
            addQuad([
                [u0, p0[j][0], p0[j][1]], [u1, p1[j][0], p1[j][1]],
                [u1, p1[j + 1][0], p1[j + 1][1]], [u0, p0[j + 1][0], p0[j + 1][1]],
            ], mat);
        }
    }
    /* ---- rear + front caps, lip spoiler ---- */
    const cap = (u, mat) => {
        const p = bodyProfile(u);
        const pts = p.map((q) => [u, q[0], q[1]]);
        // fan around the centroid, forced (caps face the camera at 0 deg)
        let cvv = 0, czz = 0;
        pts.forEach((q) => { cvv += q[1]; czz += q[2]; });
        const cen = [u, cvv / pts.length, czz / pts.length];
        for (let i = 0; i < pts.length; i++) {
            addQuad([cen, pts[i], pts[(i + 1) % pts.length], cen], mat, true);
        }
        addQuad([cen, pts[pts.length - 1],
            [u, pts[pts.length - 1][1], 5], [u, pts[0][1], 5]], MAT.dark, true);
    };
    cap(-184, MAT.body);
    cap(184, MAT.dark);
    for (let v = -60; v < 60; v += 15) {          // decklid lip spoiler
        addQuad([[-188, v, 48], [-172, v, 51.5], [-172, v + 15, 51.5],
            [-188, v + 15, 48]], MAT.roof, true);
    }
    quads.sort((a, b) => b.depth - a.depth);
    quads.forEach((q) => cv.fill(q.pts, q.col));

    /* ---- rear details: L tail lights, plate, diffuser, quad exhausts ---- */
    const rearPoly = (v0, v1, z0, z1, col) =>
        poly3([[-185.5, v0, z0], [-185.5, v1, z0], [-185.5, v1, z1], [-185.5, v0, z1]], col);
    [-1, 1].forEach((side) => {
        const vi = side * 15, vo = side * 67;
        // glow copies, then the L-shaped lamp (bar + inner drop)
        rearPoly(Math.min(vi, vo) - 3, Math.max(vi, vo) + 3, 33, 42,
            alpha(C.red, 0.30));
        rearPoly(vi, vo, 35.5, 40.5, '#ff1744');
        rearPoly(vi, side * 30, 30, 35.5, '#ff1744');
        rearPoly(vi, vo, 39, 40.5, '#ff8fa8');            // hot top edge
    });
    rearPoly(-15, 15, 37.6, 39.4, alpha(C.red, 0.75));    // light bar
    rearPoly(-21, 21, 16.5, 25.5, '#0a0c16');             // plate recess
    rearPoly(-19, 19, 18, 24, '#232840');
    line3([-186, -19, 24], [-186, 19, 24], 2, alpha(C.cyanSoft, 0.55));
    rearPoly(-60, 60, 5.5, 14.5, '#05060b');              // diffuser
    for (let v = -45; v <= 45; v += 15) {
        line3([-186, v, 6], [-186, v, 14], 2.5, alpha(C.purple, 0.65));
    }
    [-54, -41, 41, 54].forEach((v) => {                   // quad exhaust tips
        const e = P(-186, v, 10);
        cv.circle(e[0], e[1], 6.4, '#3a3f52');
        cv.circle(e[0], e[1], 4.2, '#05060a');
    });
    [C.mLight, C.mDark, C.mRed].forEach((col, i) => {     // subtle M stripes
        poly3([[-186, -45 + i * 7, 42], [-186, -40 + i * 7, 42],
            [-186, -40 + i * 7, 45], [-186, -45 + i * 7, 45]], col);
    });
    /* ---- front details (headlights + kidney hint, seen at big angle) ---- */
    if (ang > 72) [-1, 1].forEach((side) => {
        poly3([[183, side * 34, 27], [180, side * 62, 29],
            [178, side * 64, 34], [182, side * 36, 33]], alpha(C.gold, 0.85));
        poly3([[185, side * 6, 17], [185, side * 27, 17],
            [185, side * 27, 31], [185, side * 6, 31]], '#05060b');
        path3([[185.5, side * 6, 17], [185.5, side * 27, 17],
            [185.5, side * 27, 31], [185.5, side * 6, 31],
            [185.5, side * 6, 17]], 2, alpha(C.cyanSoft, 0.6));
    });

    /* ---- near flank details: crease, doors, skirt, mirror, glass trim ---- */
    const flank = (side) => {
        const crease = [], skirt = [], trim = [];
        for (let u = 158; u >= -168; u -= 14) {
            crease.push([u, side * (prof(HW, u) * 1.005 + 0.8), prof(SHOULDER, u) - 2.5]);
            skirt.push([u, side * (prof(HW, u) * 0.94 + 0.8), 10.5]);
        }
        path3(crease, 4, alpha(C.pink, 0.12));
        path3(crease, 1.8, alpha(C.pinkSoft, 0.45));
        path3(skirt, 3, alpha(C.cyan, 0.18));
        // door shutlines + handles (Gran Coupe: two doors per side)
        [52, -4, -72].forEach((u) => {
            path3([[u, side * (prof(HW, u) + 0.8), prof(SHOULDER, u) - 3],
                [u - 2, side * (prof(HW, u) * 1.01 + 0.8), 26],
                [u - 3, side * (prof(HW, u) * 0.95 + 0.8), 13]],
                2.2, alpha('#000000', 0.45));
        });
        [30, -28].forEach((u) => {
            line3([u, side * (prof(HW, u) + 1), 39],
                [u - 17, side * (prof(HW, u) + 1), 39.5], 3,
                alpha(C.cyanSoft, 0.5));
        });
        // frameless glass trim with Hofmeister kink at the C-pillar
        for (let u = 50; u >= -86; u -= 8) {
            trim.push([u, side * (prof(CABW, u) * 0.90 + 0.8), prof(ROOF, u) - 3.2]);
        }
        trim.push([-98, side * (prof(CABW, -98) * 0.97 + 0.8), prof(ROOF, -98) - 9]);
        trim.push([-106, side * (prof(CABW, -106) + 0.8), 51]);
        path3(trim, 4, alpha(C.cyan, 0.25));
        path3(trim, 2, alpha(C.cyanSoft, 0.65));
        // B/C pillar divisions in the glass
        [-4, -70].forEach((u) => {
            line3([u, side * (prof(CABW, u) * 0.99 + 0.6), 50],
                [u - 3, side * (prof(CABW, u) * 0.86 + 0.6), prof(ROOF, u) - 4],
                3.5, alpha('#05070f', 0.85));
        });
        // mirror on a stalk
        const mv = side * (prof(CABW, 52) + 11);
        line3([52, side * prof(CABW, 52), 56], [50, mv, 58], 3.5, '#0b0d18');
        poly3([[50, mv - 10, 54], [50, mv + 10, 54], [50, mv + 9, 62],
            [50, mv - 9, 62]], '#10121f');
        poly3([[48.5, mv - 8, 55.5], [48.5, mv + 8, 55.5],
            [48.5, mv + 7, 60.5], [48.5, mv - 7, 60.5]],
            alpha(C.cyan, 0.25));
    };
    [nearSide].forEach((side) => {
        const fender = [], dome = [];
        for (let u = 72; u <= 170; u += 14) {
            fender.push([u, side * 54, prof(DECK, u) + 1.2]);
            dome.push([u, side * 17, prof(DECK, u) + 2.0]);
        }
        path3(fender, 3, alpha(C.cyan, 0.28));
        path3(dome, 2.5, alpha(C.cyanSoft, 0.22));
    });
    flank(nearSide);
    if (ang < 10) flank(-nearSide);               // straight rear: both sides

    /* ---- near wheels over the body, with arches ---- */
    wheel(nearSide, -118, 0, true);
    if (ang >= 12) wheel(nearSide, 112, steer, true);
    if (ang < 10) {                               // both rear tyres at 0 deg
        wheel(-nearSide, -118, 0, true);
    }
    /* ---- sheen streaks: roof + deck + rear window ---- */
    poly3([[24, -16, 71.6], [-48, -12, 71.6], [-56, 14, 71.2], [12, 18, 71.2]],
        alpha('#ffffff', 0.12));
    poly3([[-72, -30, 68], [-114, -24, 60], [-122, 6, 57], [-80, 12, 67]],
        alpha(C.cyanSoft, 0.08));
    poly3([[-150, -52, 52.5], [-168, -40, 49], [-168, 30, 49], [-150, 42, 52.5]],
        alpha(C.pinkSoft, 0.08));
    /* ---- light smoke in front of the rear tyres + chevrons ---- */
    if (ang > 4 && speed > 10) {
        [-1, 1].forEach((side, wi) => {
            const start = rearContact(side);
            const behind = P(-268, side * 72, 2);
            let dx = behind[0] - start[0], dy = behind[1] - start[1];
            const bl = Math.sqrt(dx * dx + dy * dy) || 1;
            dx /= bl; dy /= bl;
            for (let i = 0; i < 12; i++) {
                const t = (i + phase) / 12;
                cv.circle(start[0] + dx * t * 120 + (rnd(i * 7 + wi * 13) - 0.5) * 40 * t,
                    start[1] + dy * t * 120 - t * 12,
                    9 + t * 26, alpha('#f7ecff', 0.20 * (1 - t) + 0.03));
            }
        });
    }
    if (speed <= 10) return;
    const nose = P(196, 0, 52);
    [0, 1].forEach((i) => {
        const bx = nose[0] + (angleSigned > 0 ? -1 : 1) * i * 4;
        const by = nose[1] - 14 - i * 15;
        cv.polyline([[bx - 25, by + 9], [bx, by - 7], [bx + 25, by + 9]],
            5, alpha('#ffffff', 0.85 - i * 0.35));
    });
}

function drawDrift(cv, s) {
    // 0.21.0: owner M-Judge-Drift.zip spec drawn vector-clean on 1600x520,
    // same chrome as gauges (0.20.0): bg #02060B, turquoise #09DEFF, gold
    // #FFC12C, Barlow numbers, Hebrew labels, transparent M8 ring image
    // 760x253 at x=420 y=215. Live estimates only (logic.js): angle signed
    // positive = nose left there, ZIP convention negative = left, so the
    // sign flips here. Missing values show a dash, never invented.
    const dr = s.drift || {};
    const F = (v) => v !== null && v !== undefined && isFinite(v);
    const clampN = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
    const pink = '#FF40C4', dim2 = '#A7C1D7';
    const line = (x, y, x2, y2, c, w, a) =>
        cv.line(x, y, x2, y2, w || 1, a === undefined ? c : alpha(c, a));
    const poly = (pts, c, a) => cv.fill(pts, a === undefined ? c : alpha(c, a));
    const he = (x, y, t, z, c) => uiHe(cv, x, y, t, z, c);
    const num = (x, y, t, z, c, align) => uiNum(cv, x, y, t, z, c, align);
    const fmtN = (n, dp, suffix) => F(n) ? Number(n).toFixed(dp) + suffix : '–';
    const point = (x, y, r, t) => [x + r * Math.sin(t), y - r * Math.cos(t)];
    const join = (u, v, c, w, a) => line(u[0], u[1], v[0], v[1], c, w, a);
    const arc = (x, y, r, start, end, color, w, a) => {
        const count = Math.max(2, Math.ceil(Math.abs(end - start) * r / 5));
        const pts = [];
        for (let k = 0; k <= count; k++)
            pts.push(point(x, y, r, start + (end - start) * k / count));
        cv.polyline(pts, w, a === undefined ? color : alpha(color, a));
    };

    // header + tabs (drift active, rightmost)
    cv.fillRect(0, 0, W, H, UI.bg);
    cv.fillRect(0, 0, W, 54, UI.head);
    ['#0562c2', '#1b3caa', '#b31b53'].forEach((c, i) => {
        const x = 715 + i * 75;
        poly([[x, 0], [x + 63, 0], [x + 16, 54], [x - 47, 54]], c, 0.27);
    });
    uiStripes(cv, 40, 15);
    num(158, 39, 'M8 / F93', 25, UI.white);
    line(238, 13, 238, 41, UI.blue, 1, 0.55);
    if (s.data && s.data.demo) num(305, 37, 'DEMO', 19, UI.cyan);
    num(1408, 40, 'M JUDGE', 35, UI.white);
    uiStripes(cv, 1526, 15);
    line(0, 54, W, 54, UI.cyan, 1, 0.42);
    const tab = W / 6;
    ['תקלות', 'גילוי', 'יומן', 'שעונים', 'לאנץ׳', 'דריפט'].forEach((t, i) => {
        if (i) line(i * tab, 65, i * tab, 88, UI.blue, 1, 0.52);
        he((i + 0.5) * tab, 85, t, 24, i === 5 ? UI.white : UI.dim);
    });
    line(0, 98, W, 98, UI.cyan, 1, 0.45);
    line(1357, 97, 1576, 97, UI.cyan, 4);
    [392, 1208].forEach((x) => line(x, 111, x, 507, UI.cyan, 1, 0.47));

    // centre floor grid + score / multiplier
    let i;
    for (i = -12; i <= 12; i++) line(800 + i * 13, 230, 800 + i * 33, 501, '#0877CB', 1, 0.2);
    for (i = 0; i < 13; i++) line(407, 230 + i * i * 1.88, 1193, 230 + i * i * 1.88, '#147ACA', 1, 0.19);
    for (i = 0; i < 24; i++) {
        line(449 + i * 7, 155, 455 + i * 7, 155, i < 16 ? UI.cyan : pink, 2, (i + 1) / 24);
        line(1151 - i * 7, 155, 1145 - i * 7, 155, i < 16 ? UI.cyan : pink, 2, (i + 1) / 24);
    }
    const summary = dr.summary && !dr.active ? dr.summary : null;
    const total = dr.sessionTotal !== undefined ? dr.sessionTotal : dr.score;
    const score = F(total) && total >= 0
        ? String(Math.floor(total)).replace(/\B(?=(?:\d{3})+(?!\d))/g, ',') : '–';
    const multV = dr.multiplier;
    const mult = F(multV) && multV > 0 ? '×' + String(+Number(multV).toFixed(1)) : '–';
    num(756, 176, score, Math.min(80, 418 / score.length), UI.white);
    arc(930, 155, 32, 0, Math.PI * 2, UI.gold, 3);
    num(928, 166, mult, Math.min(35, 106 / mult.length), UI.gold);
    for (i = 0; i < 2; i++) {
        join([782, 207 + 12 * i], [800, 195 + 12 * i], i ? UI.blue : UI.white, 4, i ? 0.6 : 1);
        join([800, 195 + 12 * i], [818, 207 + 12 * i], i ? UI.blue : UI.white, 4, i ? 0.6 : 1);
    }
    // recent bonuses (kept from earlier versions, small under the chevrons)
    (dr.bonuses || []).filter((b) => b.age === undefined || b.age < 3)
        .slice(-2).forEach((b, j) => {
            he(j ? 1010 : 590, 132, b.label + ' +' + b.points, 19, UI.gold);
        });

    // degree marks on the perspective ellipse, -90 left .. +90 right
    const mark = (deg, pad) => {
        const t = deg * Math.PI / 180;
        return [800 + (338 + pad) * Math.sin(t), 360 - (79 + pad) * Math.cos(t)];
    };
    for (i = -90; i <= 90; i += 5) {
        if (Math.abs(i) < 25) continue;
        const col = i < 0 ? UI.cyan : pink;
        join(mark(i, 0), mark(i, i % 30 === 0 ? 14 : 6), col, i % 30 === 0 ? 2.6 : 1.2, 0.9);
        if (i % 30 === 0) {
            const xy = mark(i, 33);
            num(xy[0], xy[1] + 6, Math.abs(i) + '°', 19, i < 0 ? UI.blue : '#FFADE4');
        }
    }
    // 0.24.0 dynamic tyre smoke: white plume from the rear tyres that
    // grows/spreads with estimated slip angle + speed and fades out with
    // no slide. Bounded (~34 soft circles max, no allocation-heavy work)
    // for the GPU/Node 8 renderer; drawn behind the car image with a few
    // faint wisps in front of the tyre bases, clear of the side numbers.
    const smokeAngle = F(dr.angleSigned) ? Math.abs(dr.angleSigned)
        : (F(dr.rearSlip) ? Math.abs(dr.rearSlip) : null);
    const smokeSpeed = F(dr.speed) ? dr.speed
        : (s.data && F(s.data.speed) ? s.data.speed : null);
    const smokeK = smokeAngle === null || smokeSpeed === null ? 0
        : clampN((smokeAngle - 4) / 34, 0, 1) *
            clampN((smokeSpeed - 8) / 52, 0, 1);
    const smokeDir = F(dr.angleSigned) && dr.angleSigned < 0 ? -1 : 1;
    const drawSmoke = (front) => {
        if (smokeK <= 0.01) return;
        const phase = (Date.now() % 2400) / 2400;
        const count = front ? 12 : Math.round(12 + smokeK * 22);
        // rear contact patches on the ring image (760x253 at 420,215)
        [[700, 408], [905, 404]].forEach((origin, wi) => {
            for (let i = 0; i < count; i++) {
                const t = (i / count + phase * (0.55 + smokeK * 0.7) +
                    rnd(i * 17 + wi * 41) * 0.05) % 1;
                const travel = (70 + smokeK * 210) * t;
                const spread = (rnd(i * 29 + wi * 53) - 0.5) *
                    (26 + smokeK * 150) * t;
                const x = origin[0] + smokeDir * travel * 0.82 + spread * 0.35;
                const y = origin[1] + travel * 0.30 + spread * 0.22 -
                    t * (10 + smokeK * 26);
                if (x < 418 || x > 1182 || y < 238 || y > 502) continue;
                const r = (8 + t * (26 + smokeK * 52)) * (front ? 0.7 : 1);
                const a = (front ? 0.16 : 0.30) * smokeK *
                    Math.sin(Math.PI * Math.min(1, t * 1.12));
                if (a > 0.004) cv.circle(x, y, r, alpha('#f4f7fb', a));
            }
        });
    };
    drawSmoke(false);
    if (!drawRingImage(cv, 420, 215, 760, 253)) drawCarImage(cv, 420, 215, 760, 253);
    drawSmoke(true);

    // left: signed angle gauge (negative = left), lateral G + history
    const angle = F(dr.angleSigned) ? -dr.angleSigned : null;
    const valid = F(angle);
    he(196, 138, 'זווית דריפט', 27);
    he(196, 167, 'אומדן', 19, dim2);
    line(108, 160, 150, 160, UI.cyan, 1.5);
    line(242, 160, 284, 160, UI.cyan, 1.5);
    const step = Math.PI / 150;
    arc(196, 346, 131, -60 * step, 60 * step, '#18364E', 9);
    for (i = -60; i <= 60; i += 2) {
        const major = i % 30 === 0;
        join(point(196, 346, major ? 115 : 121, i * step),
            point(196, 346, major ? 142 : 125, i * step),
            major ? UI.white : '#4786AE', major ? 2.3 : 1);
        if (major) {
            const labelPt = point(196, 346, 164, i * step);
            num(labelPt[0], labelPt[1] + 9, String(Math.abs(i)), 22, UI.white);
        }
    }
    let hue = UI.cyan;
    if (valid) {
        const theta = clampN(angle, -60, 60) * step;
        hue = angle > 0 ? pink : UI.cyan;
        arc(196, 346, 131, 0, theta, hue, 14, 0.24);
        arc(196, 346, 131, 0, theta, hue, 8);
        const tip = point(196, 346, 131, theta);
        line(tip[0], tip[1], tip[0] + 0.1, tip[1], hue, 19, 0.45);
        line(tip[0], tip[1], tip[0] + 0.1, tip[1], UI.white, 9);
    }
    num(195, 344, valid ? fmtN(Math.abs(angle), 0, '°') : '–', 94, UI.white);
    he(196, 377, valid ? (Math.abs(angle) < 0.5 ? 'ישר' : angle < 0 ? 'שמאלה' : 'ימינה')
        : 'אין נתון', 21, valid ? hue : dim2);
    line(30, 398, 362, 398, UI.blue, 1, 0.66);
    he(196, 429, 'תאוצה צידית', 20, dim2);
    const sideG = F(dr.sideG) ? Math.abs(dr.sideG) : (F(dr.smoothG) ? dr.smoothG : null);
    num(94, 484, fmtN(sideG, 2, ' g'), 45, UI.white);
    line(168, 484, 358, 484, UI.cyan, 1, 0.44);
    const hist = dr.gHistory || [];
    for (i = 0; i < Math.min(hist.length, 38); i++) {
        const h = hist[hist.length - i - 1];
        if (F(h)) {
            const height = clampN(Math.abs(h) * 38, 1, 42);
            cv.fillRect(353 - i * 5, 484 - height, 3.5, height, UI.cyan);
        }
    }

    // right: speed, estimated tyre slip, stability
    const speed = F(dr.speed) ? dr.speed : (s.data && F(s.data.speed) ? s.data.speed : null);
    num(1394, 205, fmtN(speed, 0, ''), 105, UI.white, 'right');
    he(1473, 192, 'קמ״ש', 25);
    line(1236, 226, 1570, 226, UI.blue, 1, 0.66);
    he(1404, 257, 'החלקת צמיגים משוערת', 21, dim2);
    const meter = (y, t, v, c) => {
        he(1519, y, t, 23);
        num(1268, y, fmtN(F(v) ? Math.abs(v) : null, 0, '°'), 39, UI.white);
        line(1247, y + 15, 1557, y + 15, '#294156', 6);
        if (F(v) && Math.abs(v) > 0)
            line(1247, y + 15, 1247 + 310 * clampN(Math.abs(v) / 60, 0, 1), y + 15, c, 6);
    };
    meter(300, 'קדמי', dr.frontSlip, UI.cyan);
    meter(369, 'אחורי', dr.rearSlip, pink);
    line(1236, 398, 1570, 398, UI.blue, 1, 0.66);
    he(1510, 435, 'יציבות', 23);
    const steady = dr.active ? dr.heldSteady : (F(dr.heldBest) && dr.heldBest > 0 ? dr.heldBest : dr.heldSteady);
    const stable = F(steady) ? clampN(steady * 100, 0, 100) : null;
    num(1282, 484, fmtN(stable, 0, '%'), 49, UI.white);
    for (i = 0; i < 10; i++) {
        const x = 1352 + 21 * i;
        const seg = (w, c) => poly([[x, 478], [x + 5, 463], [x + 5 + w, 463], [x + w, 478]], c);
        seg(17, '#23384B');
        if (stable !== null && stable > i * 10) seg(17 * clampN(stable / 10 - i, 0, 1), UI.cyan);
    }

    // summary card after a slide (kept), over the centre top
    if (summary) {
        const cardX = 548, cardW = 504;
        cv.roundRect(cardX, 112, cardW, 88, 14, '#050a14f5');
        cv.strokeRoundRect(cardX, 112, cardW, 88, 14, 2.5, alpha(UI.cyan, 0.75));
        const title = summary.stars >= 5 ? 'החלקה מטורפת'
            : summary.stars >= 3 ? 'החלקה חזקה'
            : summary.stars >= 1 ? 'החלקה טובה' : 'החלקה קצרה';
        label(cv, title, cardX + cardW - 22, 144, 25, UI.white, 'right');
        neonText(cv, fmtThousands(summary.score), cardX + 150, 150, 44,
            '#ffffff', C.pink, { align: 'center', font: 'num' });
        stars(cv, cardX + cardW - 118, 164, 12, summary.stars || 0);
        const dirTxt = summary.direction === 'left' ? 'שמאלה'
            : summary.direction === 'right' ? 'ימינה' : 'ישר';
        label(cv, fmt(summary.maxAngle !== undefined ? summary.maxAngle
                : summary.peakAngle, 0) + '° ' + dirTxt + ' · ' +
            fmt(summary.duration, 1) + ' שנ׳ · ' + fmt(summary.distance, 0) + ' מ׳' +
            (summary.newRecord ? ' · שיא חדש!' : ''),
            cardX + cardW - 22, 192, 22,
            summary.newRecord ? UI.gold : UI.dim, 'right');
    }
}
function drawLaunch(cv, s) {
    // 0.22.0: owner M-Judge-Launch.zip spec on 1600x520, same chrome as
    // gauges/drift: bg #02060B, turquoise #09DEFF, gold #FFC12C, Barlow
    // numbers, Hebrew labels, transparent M8 rear 336x224 at x=632 y=192.
    // 0-100 pink right, 100-200 cyan left, current speed + status centre,
    // שיא קודם (best before the last run, logic prevBest) + הפרש below.
    // Live timing from logic.js; missing = dash, never invented.
    const l = s.launch || {};
    const F = (v) => v !== null && v !== undefined && isFinite(v);
    const pink = '#FF47C8', green = '#49F6B2', dim2 = '#A7C1D7';
    const line = (x, y, x2, y2, c, w, a) =>
        cv.line(x, y, x2, y2, w || 1, a === undefined ? c : alpha(c, a));
    const poly = (pts, c, a) => cv.fill(pts, a === undefined ? c : alpha(c, a));
    const he = (x, y, t, z, c) => uiHe(cv, x, y, t, z, c);
    const num = (x, y, t, z, c, align) => uiNum(cv, x, y, t, z, c, align);

    // header + tabs (launch active, second from right)
    cv.fillRect(0, 0, W, H, UI.bg);
    cv.fillRect(0, 0, W, 54, UI.head);
    ['#0562c2', '#1b3caa', '#b31b53'].forEach((c, i) => {
        const x = 715 + i * 75;
        poly([[x, 0], [x + 63, 0], [x + 16, 54], [x - 47, 54]], c, 0.27);
    });
    uiStripes(cv, 40, 15);
    num(158, 39, 'M8 / F93', 25, UI.white);
    line(238, 13, 238, 41, UI.blue, 1, 0.55);
    if (s.data && s.data.demo) num(305, 37, 'DEMO', 19, UI.cyan);
    num(1408, 40, 'M JUDGE', 35, UI.white);
    uiStripes(cv, 1526, 15);
    line(0, 54, W, 54, UI.cyan, 1, 0.42);
    const tab = W / 6;
    ['תקלות', 'גילוי', 'יומן', 'שעונים', 'לאנץ׳', 'דריפט'].forEach((t, i) => {
        if (i) line(i * tab, 65, i * tab, 88, UI.blue, 1, 0.52);
        he((i + 0.5) * tab, 85, t, 24, i === 4 ? UI.white : UI.dim);
    });
    line(0, 98, W, 98, UI.cyan, 1, 0.45);
    line(1090, 97, 1309, 97, UI.cyan, 4);

    // state from live timing: running > done (a last time) > ready > idle
    const running = F(l.running0100) ? '0-100' : F(l.running100200) ? '100-200' : null;
    const hasLast = F(l.last && l.last.t0100) || F(l.last && l.last.t100200);
    const speed = s.data && F(s.data.speed) ? s.data.speed : null;
    const state = running ? 'running' : hasLast ? 'done'
        : l.armed ? 'ready' : speed === null ? 'offline' : 'idle';
    const states = { offline: 'אין נתונים', ready: 'מוכן למדידה',
        idle: 'ממתין למדידה', running: 'מדידה פעילה',
        done: 'המדידה הושלמה', invalid: 'מדידה לא תקפה' };
    const stateCol = state === 'done' || state === 'ready' ? green
        : state === 'running' ? UI.cyan : dim2;

    // centre perspective strip + timing gate (ZIP geometry)
    let i;
    for (i = -10; i <= 10; i++) line(800 + i * 7, 246, 800 + i * 28, 422, '#1177BB', 1, 0.20);
    for (i = 0; i < 10; i++) line(530, 246 + i * i * 2.1, 1070, 246 + i * i * 2.1, '#1673B6', 1, 0.22);
    [-1, 1].forEach((sign) => {
        const c = sign < 0 ? UI.cyan : pink;
        for (let j = 0; j < 3; j++)
            line(800 + sign * (82 + 14 * j), 242, 800 + sign * (222 + 22 * j), 420,
                c, j === 0 ? 3 : 1.4, j === 0 ? 0.96 : 0.38);
        for (let k = 0; k < 7; k++) {
            const y = 238 + k * k * 3.8;
            line(800 + sign * (167 + k * 8), y, 800 + sign * 253, y - 4, c, 1.6, 0.23 + 0.055 * k);
        }
        line(800 + sign * 294, 120, 800 + sign * 294, 497, c, 1, 0.45);
    });
    if (!drawRearImage(cv, 632, 192, 336, 224)) drawCarImage(cv, 632, 192, 336, 224);
    // 0.24.0 drag-strip start lights, vertical tree left of the car (clear of
    // every number): ready/idle = red-red, running/done = green,
    // offline = all dim. Synced to the measurement state only.
    {
        const redOn = state === 'ready' || state === 'idle';
        const greenOn = state === 'running' || state === 'done';
        cv.roundRect(524, 118, 52, 168, 26, '#04070df2');
        cv.strokeRoundRect(524, 118, 52, 168, 26, 1.6, alpha(UI.cyan, 0.45));
        [[150, '#FF2E4D', redOn], [202, '#FF2E4D', redOn],
            [254, '#2DFF7A', greenOn]].forEach((lamp) => {
            const y = lamp[0], c = lamp[1], on = lamp[2];
            cv.circle(550, y, 17, '#101826');
            if (on) {
                cv.circle(550, y, 21, alpha(c, 0.20));
                cv.circle(550, y, 15, c);
                cv.circle(546, y - 5, 5, alpha('#ffffff', 0.75));
            } else {
                cv.circle(550, y, 15, alpha(c, 0.14));
            }
        });
    }
    num(814, 178, speed === null ? '–' : String(Math.round(speed)), 86, UI.white, 'right');
    he(870, 170, 'קמ״ש', 23, dim2);
    line(567, 443, 1033, 443, UI.blue, 1, 0.36);
    he(800, 487, states[state], 26, stateCol);
    for (i = 0; i < 3; i++) {
        const offset = 178 + 17 * i;
        [800 - offset, 800 + offset].forEach((x) => {
            poly([[x - 7, 483], [x, 467], [x + 10, 467], [x + 3, 483]], stateCol, 1 - i * 0.31);
        });
    }
    // average-power estimate kept, small under the status line
    if (l.lastPowerHp)
        he(800, 514, 'הספק ממוצע משוער ' + fmtThousands(l.lastPowerHp) + ' כ״ס', 17, UI.gold);

    const centis = (v) => F(v) && v > 0 && v < 1000 ? Math.round((v + 1e-10) * 100) : null;
    const panel = (x, c, range, run, last, prior, active) => {
        const now = centis(active ? run : last), best = centis(prior);
        let diff = now === null || best === null ? null : now - best;
        if (active || state === 'ready' || state === 'idle' || state === 'offline') diff = null;
        // while 100-200 runs, the finished 0-100 keeps its diff (ZIP rule);
        // a segment not started yet shows dash
        const shown = state === 'offline' || state === 'ready' || state === 'idle'
            ? null : now;
        num(x - 33, 161, range, 52, UI.white);
        he(x + 97, 158, 'קמ״ש', 23, c);
        line(x - 178, 181, x + 178, 181, c, 1.4, 0.46);
        line(x - 66, 181, x + 66, 181, c, 3);
        const t = shown === null ? '–.––' : (shown / 100).toFixed(2);
        num(x - 3, 311, t, t.length < 5 ? 156 : t.length === 5 ? 134 : 109, c);
        he(x, 350, active ? 'שניות • במדידה' : 'שניות', 23, dim2);
        line(x - 198, 375, x + 198, 375, UI.blue, 1, 0.4);
        he(x + 118, 419, 'שיא קודם', 23, UI.white);
        num(x - 123, 423, best === null ? '–' : (best / 100).toFixed(2), 40, UI.white);
        const caption = diff === null ? 'הפרש מהשיא' : diff < 0 ? 'שיא חדש'
            : diff === 0 ? 'שווה לשיא' : 'הפרש מהשיא';
        const ink = diff === null ? dim2 : diff <= 0 ? green : UI.gold;
        he(x + 104, 478, caption, 22, ink);
        num(x - 123, 482, diff === null ? '–'
            : (diff > 0 ? '+' : diff < 0 ? '−' : '') + (Math.abs(diff) / 100).toFixed(2), 40, ink);
    };
    const prev = l.prevBest || l.best || {};
    panel(253, UI.cyan, '100–200', l.running100200, l.last && l.last.t100200,
        prev.t100200, running === '100-200');
    panel(1347, pink, '0–100', l.running0100, l.last && l.last.t0100,
        prev.t0100, running === '0-100');
}

/* V8 misfire sub-page inside Gauges (0.8.0, unified from the deleted
 * deleted Warmup screen): tap the מיספיירים button on the gauges screen to open,
 * חזרה לשעונים to return. 8 cylinder cells in two bank rows (בנק 1 =
 * צילינדרים 1-4 top, בנק 2 = 5-8 bottom, cylinder 1 at the right), total
 * big. Green 0, gold 1-9, red >=10, missing = --. Counts are this driving
 * cycle, service 06, primary DME only - the footnote says so (twin-DME
 * bank 2 may stay --). */
function gaugesRects() {
    return {
        // 0.11.1: two sub-page buttons side by side in the bottom row,
        // left of the shrunken rpm panel (RTL: rpm at the right edge,
        // then מיספיירים, then לייב דאטה)
        misfires: { x: 814, y: 430, w: 312, h: 76 },
        live: { x: 474, y: 430, w: 312, h: 76 },
        // 0.24.0 selectable gauge slots (tap cycles the signal)
        slots: [
            { x: 408, y: 100, w: 384, h: 122 },   // top-left
            { x: 808, y: 100, w: 384, h: 122 },   // top-right
            { x: 12, y: 100, w: 372, h: 204 },    // left arc
            { x: 12, y: 306, w: 372, h: 158 },    // left lower
            { x: 1216, y: 100, w: 372, h: 204 },  // right arc
            { x: 1216, y: 306, w: 372, h: 158 },  // right lower
        ],
        back: { x: 48, y: 140, w: 340, h: 64 },
    };
}
function misfireCell(cv, x, y, w, h, cell) {
    const col = cell.level === 'hot' ? C.red : cell.level === 'warn' ? C.gold
        : cell.level === 'ok' ? C.green : C.faint;
    panel(cv, x, y, w, h, col);
    label(cv, 'צילינדר ' + cell.cyl, x + w - 16, y + 30, 22, C.cyanSoft, 'right');
    neonText(cv, cell.count === null ? '--' : String(cell.count),
        x + w / 2, y + h - 14, 56, col, col, { align: 'center', font: 'num' });
}

function drawMisfirePage(cv, s) {
    const m = s.misfires || { cells: [], total: null, known: 0, partial: false, level: 'missing' };
    const cells = m.cells && m.cells.length === 8 ? m.cells
        : [1, 2, 3, 4, 5, 6, 7, 8].map((cyl) => ({ cyl, count: null, level: 'missing' }));
    const accent = m.level === 'hot' ? C.red : m.level === 'warn' ? C.gold : C.purple;
    panel(cv, 48, 138, 1504, 332, accent);
    label(cv, 'מיספיירים V8', 1504, 186, 34, C.cyanSoft, 'right');
    label(cv, 'מחזור נהיגה זה', 1504, 218, 22, C.dim, 'right');
    // back button top-left, obvious tap target
    const back = gaugesRects().back;
    panel(cv, back.x, back.y, back.w, back.h, C.green);
    neonText(cv, 'חזרה לשעונים', back.x + back.w / 2, back.y + 43, 30,
        '#ffffff', C.green, { align: 'center', font: 'bold' });
    // total big, left of the title block
    label(cv, 'סה״כ', 760, 172, 22, C.dim, 'center');
    neonText(cv, m.total === null || m.total === undefined ? '--' : String(m.total),
        760, 232, 72, accent === C.purple ? C.text : accent, accent,
        { align: 'center', font: 'num' });
    // two bank rows, RTL: cylinder 1 top-right, cylinder 8 bottom-left
    [0, 1].forEach((bank) => {
        const y = bank === 0 ? 248 : 352;
        label(cv, bank === 0 ? 'בנק 1' : 'בנק 2', 1504, y + 4, 20, C.faint, 'right');
        for (let i = 0; i < 4; i++) {
            const cell = cells[bank * 4 + i];
            misfireCell(cv, 96 + (3 - i) * 356, y + 10, 336, 84, cell);
        }
    });
    label(cv, m.partial ? 'חלקי · מחשב ראשי בלבד - טרם אומת'
        : 'מחשב ראשי בלבד - טרם אומת', 800, 462, 20, C.faint, 'center');
    footer(cv, s, 'מיספיירים מתוך השעונים. -- = אין אות מהרכב.', true);
}

/* Track gauges (0.5.1 layout, 0.5.2 label fix): three big temperatures on top (engine oil,
 * coolant, gearbox oil), charge air/boost/fuel rail/lambda in the middle,
 * rpm/gear/oil pressure/knock at the bottom. No speed/torque/G here (user
 * choice). Level colours from logic.js: ok = white value, warn = gold,
 * hot = red, missing = -- dim. */
const LEVEL_COL = { ok: null, warn: null, hot: null, missing: null }; // filled below (C in scope)
LEVEL_COL.ok = '#ffffff'; LEVEL_COL.warn = C.gold; LEVEL_COL.hot = C.red; LEVEL_COL.missing = C.faint;

function gaugeBar(cv, x, y, w, frac, accent) {
    const bh = 14;
    cv.roundRect(x, y, w, bh, 7, '#12233dcc');
    cv.strokeRoundRect(x, y, w, bh, 7, 2, alpha(C.cyan, 0.4));
    if (frac !== null && frac !== undefined && frac > 0) {
        const fw = Math.max(bh, w * Math.min(1, frac)), fx = x + w - fw;
        cv.rampRect(fx, y, fw, bh, 7, [accent, C.pink, C.purple, C.cyan], x, w);
    }
}

/* One track cell: Hebrew label top-right, big value, unit, optional bar.
 * Value colour = warning level; panel accent follows the level too. */
function trackCell(cv, x, y, w, h, title, value, unit, level, frac, accent, valueSize, labelSize) {
    const col = LEVEL_COL[level] || C.text;
    const hasBar = frac !== null && frac !== undefined;
    // right-edge cells get extra padding so the palm silhouette (drawn over
    // the edges) never covers the label/value (0.5.2 charge-air fix)
    const padR = x + w >= 1540 ? 52 : 20;
    panel(cv, x, y, w, h, level === 'hot' ? C.red : level === 'warn' ? C.gold : accent);
    // label on its own row above the value; value size capped to the space
    // below the label so the two can never overlap
    label(cv, title, x + w - padR, y + (labelSize ? labelSize + 6 : 24), labelSize || 20, C.cyanSoft, 'right');
    const txt = value === '--' ? '--' : value + (unit ? ' ' + unit : '');
    const vSize = Math.min(valueSize || 44, hasBar ? h - 54 : h - 50);
    neonText(cv, txt, x + w - padR, y + h - (hasBar ? 28 : 18),
        vSize, col, level === 'hot' ? C.red : accent,
        { align: 'right', font: 'bold' });
    if (hasBar) gaugeBar(cv, x + 20, y + h - 20, w - 20 - padR, frac, accent);
}

function mixHex(a, b, t) {
    const pa = [1, 3, 5].map((i) => parseInt(a.substr(i, 2), 16));
    const pb = [1, 3, 5].map((i) => parseInt(b.substr(i, 2), 16));
    return '#' + pa.map((v, i) => {
        const n = Math.round(v + (pb[i] - v) * Math.max(0, Math.min(1, t)));
        return (n < 16 ? '0' : '') + n.toString(16);
    }).join('');
}
function arcGauge(cv, cx, cy, r, frac, accent) {
    // 0.16.0: layered 3D neon arc like the reference render - dark groove
    // track with top highlight + drop shadow, fine outer ticks, gradient
    // value arc (deep blue -> cyan -> white-hot tip) with glow layers and
    // a glowing end cap. Same geometry/values as before.
    const A0 = Math.PI, A1 = Math.PI * 2;
    // soft halo behind the whole dial
    [26, 18, 11].forEach((w, i) =>
        cv.polyline(arcPts(cx, cy, r, A0, A1, 56), w, alpha(accent, 0.045 + i * 0.035)));
    // groove: shadow below, dark channel, lit top edge
    cv.polyline(arcPts(cx, cy + 4, r, A0, A1, 56), 15, alpha('#000000', 0.55));
    cv.polyline(arcPts(cx, cy, r, A0, A1, 56), 14, '#0a1626');
    cv.polyline(arcPts(cx, cy, r - 6, A0, A1, 56), 2, alpha(C.cyanSoft, 0.20));
    cv.polyline(arcPts(cx, cy, r + 6, A0, A1, 56), 1.5, alpha(C.cyanSoft, 0.12));
    // fine ticks outside the groove, majors longer/brighter
    for (let i = 0; i <= 40; i++) {
        const a = A0 + i / 40 * Math.PI, major = i % 5 === 0;
        const r0 = r + 11, r1 = r + (major ? 22 : 16);
        cv.line(cx + r0 * Math.cos(a), cy + r0 * Math.sin(a),
            cx + r1 * Math.cos(a), cy + r1 * Math.sin(a), major ? 2.5 : 1.5,
            alpha(C.cyanSoft, major ? 0.85 : 0.38));
    }
    if (frac !== null && frac !== undefined && frac > 0) {
        const f = Math.min(1, frac), segs = 36;
        const seg = (w, colFn, rr) => {
            for (let i = 0; i < segs; i++) {
                const t0 = i / segs * f, t1 = (i + 1) / segs * f;
                cv.polyline(arcPts(cx, cy, rr || r, A0 + t0 * Math.PI, A0 + t1 * Math.PI, 3),
                    w, colFn(i / segs));
            }
        };
        seg(20, (t) => alpha(mixHex(C.mDark, accent, t), 0.16));          // outer glow
        seg(12, (t) => alpha(mixHex(C.blue, accent, t), 0.38));           // mid glow
        seg(7, (t) => mixHex(C.blue, mixHex(accent, '#ffffff', 0.55), t)); // gradient core
        seg(2, () => alpha('#ffffff', 0.75), r - 2.5);                     // top highlight
        // glowing end cap at the value tip
        const ea = A0 + f * Math.PI, ex = cx + r * Math.cos(ea), ey = cy + r * Math.sin(ea);
        cv.circle(ex, ey, 13, alpha(accent, 0.18));
        cv.circle(ex, ey, 8, alpha(accent, 0.38));
        cv.circle(ex, ey, 4.5, '#ffffff');
    }
    // start cap
    cv.circle(cx - r, cy, 5, alpha(C.cyanSoft, 0.55));
}
function coolantIcon(cv, x, y, col) {
    // thermometer over waves, like the reference coolant glyph
    cv.polyline([[x, y - 20], [x, y + 8]], 7, alpha(col, 0.35));
    cv.polyline([[x, y - 20], [x, y + 8]], 3.5, col);
    cv.circle(x, y + 13, 8, alpha(col, 0.35)); cv.circle(x, y + 13, 4.5, col);
    [0, 1].forEach((row) => {
        const pts = [];
        for (let i = 0; i <= 16; i++) pts.push([x - 22 + i * 2.75, y + 25 + row * 8 + Math.sin(i / 16 * Math.PI * 2) * 3]);
        cv.polyline(pts, 2.5, alpha(col, row ? 0.55 : 0.95));
    });
}
function oilIcon(cv, x, y, col) {
    // oil-can glyph with a drip, like the reference engine-oil icon
    const body = [[x - 19, y + 15], [x - 19, y - 3], [x - 6, y - 11], [x + 11, y - 11], [x + 19, y - 3], [x + 19, y + 15]];
    cv.polyline(body.concat([body[0]]), 5, alpha(col, 0.30));
    cv.polyline(body.concat([body[0]]), 2.5, col);
    cv.line(x + 11, y - 11, x + 27, y - 21, 3.5, col);        // spout
    cv.circle(x + 31, y - 14, 4, col);                        // drip
    cv.line(x - 19, y + 5, x + 19, y + 5, 2.5, alpha(col, 0.7)); // oil level
}
function waveform(cv, x, y, w, accent, seed) {
    // little cyan bar waveform under the side values (reference)
    const n = 42;
    for (let i = 0; i < n; i++) {
        const t = i / n;
        const h = 4 + 15 * Math.abs(Math.sin(t * 9 + seed) * Math.sin(t * 3.1 + seed * 2));
        cv.fillRect(x + i * (w / n), y - h, w / n - 3, h, alpha(mixHex(C.pink, accent, t), 0.28 + 0.4 * Math.abs(Math.sin(t * 9 + seed))));
    }
}
function bigValue(cv, value, unit, cx, y, size, col, accent) {
    // condensed extra-bold italic digits like the reference render
    // (kit/runtime/fonts/numit.json), clean white, soft shadow only;
    // cx is the digit centre, unit sits right after the digits
    const txt = value;
    cv.text(txt, cx + 2, y + 3, size, alpha('#000000', 0.65), { align: 'center', font: 'numit' });
    cv.text(txt, cx, y, size, col, { align: 'center', font: 'numit' });
    if (unit) {
        const tw = cv.textWidth ? cv.textWidth(txt, size, { font: 'numit' }) : size * 1.4;
        const ux = cx + tw / 2 + 8, us = Math.round(size * 0.33);
        cv.text(unit, ux + 1, y + 2, us, alpha('#000000', 0.6), { align: 'left', font: 'numit' });
        cv.text(unit, ux, y, us, accent, { align: 'left', font: 'numit' });
    }
}

function ellipseArc(cv, cx, cy, rx, ry, frac, accent) {
    // reference-style gauge arc: thin glowing cyan value arc on a faint
    // track, small ticks outside, white end dot (static arc inpainted out)
    const A0 = Math.PI, A1 = Math.PI * 2;
    const pts = (a0, a1, n, sx, sy) => ellipsePts(cx, cy, rx * (sx || 1), ry * (sy || 1), a0, a1, n);
    for (let i = 0; i <= 50; i++) {
        const a = A0 + i / 50 * Math.PI, major = i % 5 === 0;
        cv.line(cx + (rx + 8) * Math.cos(a), cy + (ry + 6) * Math.sin(a),
            cx + (rx + (major ? 17 : 13)) * Math.cos(a),
            cy + (ry + (major ? 13 : 10)) * Math.sin(a), major ? 2 : 1.2,
            alpha(C.cyanSoft, major ? 0.75 : 0.32));
    }
    cv.polyline(pts(A0, A1, 56), 7, alpha('#123a56', 0.85));
    cv.polyline(pts(A0, A1, 56), 3, alpha('#1d5a80', 0.55));
    if (frac !== null && frac !== undefined && frac > 0) {
        const f = Math.min(1, frac), segs = 40;
        const seg = (w, colFn) => {
            for (let i = 0; i < segs; i++) {
                const t0 = i / segs * f, t1 = (i + 1) / segs * f;
                cv.polyline(pts(A0 + t0 * Math.PI, A0 + t1 * Math.PI, 3), w, colFn(i / segs));
            }
        };
        seg(15, (t) => alpha(mixHex(C.mDark, accent, t), 0.14));
        seg(9, (t) => alpha(mixHex(C.blue, accent, t), 0.32));
        seg(5, (t) => mixHex('#0a7fd4', mixHex(accent, '#ffffff', 0.45), t));
        const ea = A0 + f * Math.PI;
        const ex = cx + rx * Math.cos(ea), ey = cy + ry * Math.sin(ea);
        cv.circle(ex, ey, 10, alpha(accent, 0.22));
        cv.circle(ex, ey, 5.5, alpha(accent, 0.5));
        cv.circle(ex, ey, 3.2, '#ffffff');
    }
    cv.circle(cx - rx, cy, 4, alpha(C.cyanSoft, 0.8));
}

/* Gauges screen (0.20.0): owner M-Judge-UI.zip spec, drawn vector-clean on
 * 1600x520 - bg #02060B, turquoise #09DEFF, oil yellow #FFC12C, Barlow
 * Condensed Bold Italic numbers (kit/runtime/fonts/barlow.json; temps
 * 100px, gauge numbers 76px), Noto Sans Hebrew Bold labels, transparent
 * M8 ring image 696x232 at x=452 y=194. Live values only; missing = dash,
 * arcs/history only from real values (rolling history kept here). */
const UI = { bg: '#02060B', head: '#050E1A', white: '#F7FAFF', cyan: '#09DEFF',
    blue: '#83CBFF', gold: '#FFC12C', dim: '#CDD8E5' };
const gaugeHist = { oil: [], cooler: [], t: 0 };
function uiHe(cv, x, y, t, size, col, align) {
    cv.text(visual(t), x, y, size, col || UI.white, { align: align || 'center', font: 'bold' });
}
function uiNum(cv, x, y, t, size, col, align) {
    cv.text(t, x, y, size, col || UI.white, { align: align || 'center', font: 'barlow' });
}
function uiValue(cv, x, y, v, digits, unit, size, unitSize, unitCol, level) {
    const missing = v === null || v === undefined || !isFinite(v);
    const txt = missing ? '–' : Number(v).toFixed(digits);
    const col = missing ? '#6f819c' : level === 'hot' ? C.red : level === 'warn' ? UI.gold : UI.white;
    const a = cv.textWidth ? cv.textWidth(txt, size, { font: 'barlow' }) : size;
    const b = cv.textWidth ? cv.textWidth(unit, unitSize, { font: 'barlow' }) : unitSize;
    const gap = 12, end = x + (a - b - gap) / 2;
    uiNum(cv, end, y, txt, size, col, 'right');
    uiNum(cv, end + gap, y - 3, unit, unitSize, missing ? '#6f819c' : unitCol, 'left');
}
function uiStripes(cv, x, y) {
    ['#0db9fd', '#1d4bc1', '#fa1d3b'].forEach((c, i) => {
        const u = x + i * 17;
        cv.fill([[u, y], [u + 14, y], [u + 1, y + 24], [u - 13, y + 24]], c);
    });
}

/* Shared owner-spec chrome/cards (0.25.0 diary + discovery): same header,
 * tabs, palette and type as gauges/drift/launch/faults. activeFromLeft is
 * the index in the left-to-right tab list (faults 0 ... drift 5). */
function uiChrome(cv, s, activeFromLeft) {
    cv.fillRect(0, 0, W, H, UI.bg);
    cv.fillRect(0, 0, W, 54, UI.head);
    ['#0562c2', '#1b3caa', '#b31b53'].forEach((c, i) => {
        const x = 715 + i * 75;
        cv.fill([[x, 0], [x + 63, 0], [x + 16, 54], [x - 47, 54]], alpha(c, 0.27));
    });
    // faint floor grid, clean reference depth without clutter
    for (let i = -10; i <= 10; i++)
        cv.line(800 + i * 34, 470, 800 + i * 62, H, 1, alpha('#116BBF', 0.10));
    uiStripes(cv, 40, 15);
    uiNum(cv, 158, 39, 'M8 / F93', 25, UI.white);
    cv.line(238, 13, 238, 41, 1, alpha(UI.blue, 0.55));
    if (s.data && s.data.demo) uiNum(cv, 305, 37, 'DEMO', 19, UI.cyan);
    uiNum(cv, 1408, 40, 'M JUDGE', 35, UI.white);
    uiStripes(cv, 1526, 15);
    cv.line(0, 54, W, 54, 1, alpha(UI.cyan, 0.42));
    const tab = W / 6;
    ['תקלות', 'גילוי', 'יומן', 'שעונים', 'לאנץ׳', 'דריפט'].forEach((t, i) => {
        if (i) cv.line(i * tab, 65, i * tab, 88, 1, alpha(UI.blue, 0.52));
        uiHe(cv, (i + 0.5) * tab, 85, t, 24, i === activeFromLeft ? UI.white : UI.dim);
    });
    cv.line(0, 98, W, 98, 1, alpha(UI.cyan, 0.45));
    cv.line(activeFromLeft * tab + 28, 97, (activeFromLeft + 1) * tab - 28, 97, 4, UI.cyan);
    cv.line(activeFromLeft * tab + 28, 93, (activeFromLeft + 1) * tab - 28, 93, 4, alpha(UI.cyan, 0.25));
}
function uiCard(cv, x, y, w, h, accent) {
    cv.roundRect(x + 3, y + 5, w, h, 14, alpha('#000000', 0.45));
    cv.roundRect(x, y, w, h, 14, '#07111D');
    cv.roundRect(x + 1, y + 1, w - 2, Math.min(34, h - 2), 13, alpha('#12304A', 0.35));
    cv.strokeRoundRect(x, y, w, h, 14, 5, alpha(accent, 0.10));
    cv.strokeRoundRect(x, y, w, h, 14, 1.6, alpha(accent, 0.55));
    cv.fillRect(x + 18, y, w - 36, 3, accent);
}
function uiTrophy(cv, cx, cy, r, col) {
    cv.circle(cx, cy, r + 7, alpha(col, 0.13));
    cv.circle(cx, cy, r + 7, alpha(col, 0.05));
    cv.strokeRoundRect(cx - r - 7, cy - r - 7, (r + 7) * 2, (r + 7) * 2, r + 7, 1.5, alpha(col, 0.45));
    const w = r * 0.95, top = cy - r * 0.72;
    cv.fill([[cx - w / 2, top], [cx + w / 2, top], [cx + w * 0.34, cy + r * 0.18],
        [cx - w * 0.34, cy + r * 0.18]], col);
    cv.polyline([[cx - w / 2, top + 3], [cx - w * 0.78, top + r * 0.28],
        [cx - w * 0.36, cy + r * 0.05]], 4, col);
    cv.polyline([[cx + w / 2, top + 3], [cx + w * 0.78, top + r * 0.28],
        [cx + w * 0.36, cy + r * 0.05]], 4, col);
    cv.fillRect(cx - 3, cy + r * 0.16, 6, r * 0.34, col);
    cv.fillRect(cx - w * 0.34, cy + r * 0.52, w * 0.68, 5, col);
    star(cv, cx, cy - r * 0.28, r * 0.30, '#07111D');
}
function uiStars(cv, cx, cy, r, filled) {
    for (let i = 0; i < 5; i++) {
        const x = cx + (2 - i) * r * 2.35;
        if (i < filled) {
            star(cv, x, cy, r * 1.30, alpha(UI.gold, 0.22));
            star(cv, x, cy, r, UI.gold);
            star(cv, x, cy - r * 0.12, r * 0.52, '#FFF3C4');
        } else star(cv, x, cy, r, '#1B2C42');
    }
}

function uiSide(cv, x, title, v, digits, unit, frac, caption, v2, digits2, unit2, history, lv, lv2) {
    uiHe(cv, x, 128, title, 24);
    const pt = (r, t) => [x - r * Math.cos(Math.PI * t), 286 - r * Math.sin(Math.PI * t)];
    const arc = (t, col, w) => {
        const n = Math.max(2, Math.ceil(120 * t)), pts = [];
        for (let k = 0; k <= n; k++) pts.push(pt(128, k / n * t));
        cv.polyline(pts, w, col);
    };
    arc(1, '#143650', 7);
    if (v !== null && v !== undefined && isFinite(v) && frac !== null && frac !== undefined && isFinite(frac)) {
        const f = Math.min(1, Math.max(0, frac));
        arc(f, alpha(UI.cyan, 0.25), 13);
        arc(f, UI.cyan, 7);
        const e = pt(128, f);
        cv.circle(e[0], e[1], 9, alpha(UI.cyan, 0.35));
        cv.circle(e[0], e[1], 4, '#ffffff');
    }
    for (let j = 0; j <= 48; j++) {
        const a = pt(136, j / 48), b = pt(j % 4 ? 141 : 148, j / 48);
        cv.line(a[0], a[1], b[0], b[1], j % 4 ? 1 : 2, j % 4 ? '#2882A3' : '#9EE8FF');
    }
    uiValue(cv, x, 277, v, digits, unit, 76, 32, UI.cyan, lv);
    cv.line(x - 167, 303, x + 167, 303, 1, alpha(UI.blue, 0.72));
    uiHe(cv, x, 343, caption, 26);
    uiValue(cv, x, 411, v2, digits2, unit2, 81, 34, UI.cyan, lv2);
    cv.line(x - 151, 476, x + 151, 476, 1, alpha(UI.cyan, 0.38));
    if (history && history.length) {
        history.slice(-50).reverse().forEach((h, k) => {
            if (isFinite(h)) {
                const hh = 2 + 36 * Math.min(1, Math.max(0, h));
                cv.fillRect(x + 145 - 6 * k, 474 - hh, 4, hh, UI.cyan);
            }
        });
    }
}
function drawGauges(cv, s) {
    if (s.gaugesSub === 'misfires' || s.misfirePage) { drawMisfirePage(cv, s); return; }
    if (s.gaugesSub === 'live' || s.livePage) { drawLive(cv, s); return; }
    const g = s.gauges || {}, lv = g.levels || {};
    // rolling real history for the side waveforms (500ms samples)
    const now = Date.now();
    if (now - gaugeHist.t > 500) {
        gaugeHist.t = now;
        if (isFinite(g.oilPressureBar)) { gaugeHist.oil.push(g.oilPressureBar / 6); if (gaugeHist.oil.length > 50) gaugeHist.oil.shift(); }
        if (isFinite(g.chargeAir)) { gaugeHist.cooler.push(g.chargeAir / 80); if (gaugeHist.cooler.length > 50) gaugeHist.cooler.shift(); }
    }
    cv.fillRect(0, 0, W, H, UI.bg);
    cv.fillRect(0, 0, W, 54, UI.head);
    ['#0562c2', '#1b3caa', '#b31b53'].forEach((c, i) => {
        const x = 715 + i * 75;
        cv.fill([[x, 0], [x + 63, 0], [x + 16, 54], [x - 47, 54]], alpha(c, 0.27));
    });
    uiStripes(cv, 40, 15);
    uiNum(cv, 158, 39, 'M8 / F93', 25, UI.white);
    cv.line(238, 13, 238, 41, 1, alpha(UI.blue, 0.55));
    if (s.data && s.data.demo) uiNum(cv, 305, 37, 'DEMO', 19, UI.cyan);
    uiNum(cv, 1408, 40, 'M JUDGE', 35, UI.white);
    uiStripes(cv, 1526, 15);
    cv.line(0, 54, W, 54, 1, alpha(UI.cyan, 0.42));
    const tabs = ['תקלות', 'גילוי', 'יומן', 'שעונים', 'לאנץ׳', 'דריפט'], tab = W / 6;
    tabs.forEach((t, i) => {
        if (i) cv.line(i * tab, 65, i * tab, 88, 1, alpha(UI.blue, 0.52));
        uiHe(cv, (i + 0.5) * tab, 85, t, 24, i === 3 ? UI.white : UI.dim);
    });
    cv.line(0, 98, W, 98, 1, alpha(UI.cyan, 0.45));
    cv.line(824, 97, 1043, 97, 4, UI.cyan);
    [392, 1208].forEach((x) => cv.line(x, 111, x, 507, 1, alpha(UI.cyan, 0.47)));
    for (let i = -10; i <= 10; i++) cv.line(800 + i * 20, 239, 800 + i * 40, 427, 1, alpha('#116BBF', 0.15));
    for (let i = 0; i < 10; i++) cv.line(412, 241 + i * i * 2.2, 1188, 241 + i * i * 2.2, 1, alpha('#147ACA', 0.14));
    if (!drawRingImage(cv, 452, 194, 696, 232)) drawCarImage(cv, 452, 194, 696, 232);
    cv.line(800, 112, 800, 202, 1.5, alpha(UI.cyan, 0.66));
    // 0.24.0 selectable signals per gauge slot (tap cycles, saved)
    const slots = normalizeGaugeSlots(s.settings && s.settings.gaugeSlots)
        .map((key) => {
            const m = gaugeSignal(key), v = g[key];
            return { m, v, lv: lv[key],
                frac: isFinite(v) ? Math.max(0, Math.min(1, (v - m.lo) / (m.hi - m.lo))) : null };
        });
    uiHe(cv, 640, 126, slots[0].m.label, 25);
    uiHe(cv, 973, 126, slots[1].m.label, 25);
    uiValue(cv, 632, 207, slots[0].v, slots[0].m.digits, slots[0].m.unit, 100, 43, UI.cyan, slots[0].lv);
    uiValue(cv, 974, 207, slots[1].v, slots[1].m.digits, slots[1].m.unit, 100, 43, UI.gold, slots[1].lv);
    const icon = (x, y, pts, c, w) => {
        for (let j = 1; j < pts.length; j++)
            cv.line(x + pts[j - 1][0], y + pts[j - 1][1], x + pts[j][0], y + pts[j][1], w || 2.6, c);
    };
    icon(524, 106, [[0, 16], [0, 2], [3, 0], [6, 2], [6, 16], [10, 21], [8, 26], [3, 28], [-2, 26], [-4, 21], [0, 16]], UI.cyan);
    for (let i = 0; i < 3; i++) cv.line(533, 111 + 5 * i, 539, 111 + 5 * i, 2, UI.cyan);
    icon(504, 138, [[0, 1], [7, -2], [15, 1], [23, -2], [31, 1], [39, -2], [46, 1]], UI.cyan);
    icon(840, 110, [[0, 6], [6, 1], [13, 5], [13, 10], [30, 10], [45, 5], [50, 9], [45, 8], [32, 22], [11, 22], [11, 13], [0, 6]], UI.gold);
    cv.line(861, 111, 861, 120, 3, UI.gold);
    cv.line(854, 111, 868, 111, 3, UI.gold);
    cv.fill([[888, 123], [884, 130], [886, 133], [890, 133], [892, 130]], UI.gold);
    uiSide(cv, 196, slots[2].m.label, slots[2].v, slots[2].m.digits, slots[2].m.unit,
        slots[2].frac,
        slots[3].m.label, slots[3].v, slots[3].m.digits, slots[3].m.unit,
        slots[3].m.key === 'oilPressureBar' ? (g.oilHistory || gaugeHist.oil) : null,
        slots[2].lv, slots[3].lv);
    uiSide(cv, 1404, slots[4].m.label, slots[4].v, slots[4].m.digits, slots[4].m.unit,
        slots[4].frac,
        slots[5].m.label, slots[5].v, slots[5].m.digits, slots[5].m.unit,
        slots[5].m.key === 'chargeAir' ? (g.coolerHistory || gaugeHist.cooler) : null,
        slots[4].lv, slots[5].lv);
    uiHe(cv, 800, 514, 'לחץ על שעון להחלפת נתון', 14, '#5f7d99');
    [{ id: 'live', label: 'לייב דאטה', x: 474, col: UI.cyan },
     { id: 'misfires', label: 'מיספיירים', x: 814, col: UI.blue }].forEach((b, i) => {
        cv.roundRect(b.x, 430, 312, 76, 10, '#03162A');
        cv.strokeRoundRect(b.x, 430, 312, 76, 10, 3, b.col);
        icon(b.x + 27, 468, [[6, -9], [-3, 0], [6, 9]], b.col, 4);
        uiHe(cv, b.x + (i ? 169 : 149), 464, b.label, 25);
        uiHe(cv, b.x + 150, 491, 'לחץ לפתיחה', 19, b.col);
        if (i) {
            uiNum(cv, b.x + 85, 464, 'V8', 29, UI.white);
            icon(b.x + 254, 455, [[0, 6], [6, 6], [11, 1], [26, 1], [31, 6], [37, 6], [37, 25], [31, 25], [26, 30], [11, 30], [6, 25], [0, 25], [0, 6]], b.col);
            cv.line(b.x + 272, 450, b.x + 272, 456, 2, b.col);
            cv.line(b.x + 265, 450, b.x + 279, 450, 2, b.col);
            cv.line(b.x + 249, 464, b.x + 249, 476, 2, b.col);
        } else {
            icon(b.x + 247, 468, [[0, 0], [11, 0], [18, -17], [26, 15], [33, -5], [37, 0], [46, 0]], b.col, 3);
        }
    });
}
/* Live Data (0.11.0, sub-page inside Gauges since 0.11.1): full live table of every readable signal, grouped
 * הכל / מנוע / נהיגה / טמפרטורות / דלק ואוויר (filter chips, RTL),
 * 18 rows per page in 3 columns x 6 (first row top-right). Each cell:
 * Hebrew name, big live value + unit (>=28px), session min/max and
 * update age / source (PID xx / אות רכב / מחושב / עד גילוי). Missing
 * values are --, never invented. הקפא freezes the displayed values,
 * איפוס מינ׳/מקס׳ re-seeds min/max; tap rects exported for main.js. */
const LIVE_GROUP_COL = { engine: C.pink, drive: C.cyan, temps: C.orange, fuel: C.green };
function liveRects() {
    const chips = LIVE_GROUPS.map((g, i) => ({
        key: g[0], name: g[1],
        x: 1552 - (i + 1) * 118 - i * 8, y: 140, w: 118, h: 42,
    }));
    return {
        chips,
        back: { x: 48, y: 140, w: 190, h: 42 },
        freeze: { x: 248, y: 140, w: 120, h: 42 },
        reset: { x: 378, y: 140, w: 180, h: 42 },
        prev: { x: 568, y: 140, w: 64, h: 42 },
        next: { x: 642, y: 140, w: 64, h: 42 },
    };
}
function liveButton(cv, r, text, accent, active) {
    cv.roundRect(r.x, r.y, r.w, r.h, 10, active ? '#0a1830e6' : C.panelSoft);
    cv.strokeRoundRect(r.x, r.y, r.w, r.h, 10, active ? 3 : 2,
        active ? accent : alpha(accent, 0.55));
    if (active) {
        neonText(cv, text, r.x + r.w / 2, r.y + 29, 21, '#ffffff', accent,
            { align: 'center', font: 'bold' });
    } else {
        cv.text(visual(text), r.x + r.w / 2, r.y + 29, 21, C.dim,
            { align: 'center', font: 'bold' });
    }
}
function drawLive(cv, s) {
    const live = s.live || { rows: [], frozen: false };
    const ui = s.liveUi || { group: 'all', page: 0 };
    const group = ui.group || 'all';
    const filtered = liveRowsForGroup(live.rows || [], group);
    const pg = livePage(filtered, ui.page || 0);
    panel(cv, 48, 130, 1504, 342, C.cyan);
    const rects = liveRects();
    rects.chips.forEach((chip) => {
        liveButton(cv, chip, chip.name,
            chip.key === 'all' ? C.pink : LIVE_GROUP_COL[chip.key],
            group === chip.key);
    });
    liveButton(cv, rects.back, 'חזרה לשעונים', C.green, false);
    liveButton(cv, rects.freeze, live.frozen ? 'המשך' : 'הקפא',
        live.frozen ? C.gold : C.cyan, !!live.frozen);
    liveButton(cv, rects.reset, 'איפוס מינ׳/מקס׳', C.purple, false);
    liveButton(cv, rects.prev, 'הקודם', C.cyan, false);
    liveButton(cv, rects.next, 'הבא', C.cyan, false);
    label(cv, 'עמוד ' + (pg.page + 1) + ' / ' + pg.pages, 922, 168, 20, C.dim, 'right');
    // live / frozen status between the controls and the chips
    const statusCol = live.frozen ? C.gold : C.green;
    cv.circle(784, 161, 7, statusCol);
    label(cv, live.frozen ? 'מוקפא' : 'חי', 800, 168, 21, statusCol, 'right');
    if (!pg.rows.length) {
        neonText(cv, 'אין נתונים', W / 2, 340, 52, C.dim, C.purple,
            { align: 'center', font: 'bold' });
    }
    pg.rows.forEach((r, i) => {
        const col = i % 3, row = Math.floor(i / 3);
        const x = 48 + (2 - col) * 505, y = 192 + row * 43, w = 493, h = 41;
        const accent = LIVE_GROUP_COL[r.group] || C.cyan;
        cv.roundRect(x, y, w, h, 9, C.panelSoft);
        cv.strokeRoundRect(x, y, w, h, 9, 1.5, alpha(accent, 0.45));
        cv.fillRect(x + w - 5, y + 6, 4, h - 12, accent);
        label(cv, r.name, x + w - 16, y + 23, 20, C.cyanSoft, 'right');
        const missing = r.value === null || r.value === undefined;
        const valTxt = missing ? '--'
            : r.key === 'gear'
                ? (r.value === 0 ? 'N/P' : r.value < 0 ? 'R' : fmt(r.value, 0))
                : fmt(r.value, r.digits) + (r.unit ? ' ' + r.unit : '');
        neonText(cv, valTxt, x + 16, y + 27, 28,
            missing ? C.faint : '#ffffff', accent, { align: 'left', font: 'bold' });
        label(cv, missing ? 'מינ׳ -- · מקס׳ --'
            : 'מינ׳ ' + fmt(r.min, r.digits) + ' · מקס׳ ' + fmt(r.max, r.digits),
            x + w - 16, y + 38, 14, C.faint, 'right');
        const ageTxt = missing ? r.note
            : r.age === null || r.age === undefined ? r.note
            : r.note + ' · ' + (r.age < 1.5 ? 'עכשיו' : Math.round(r.age) + ' שנ׳');
        const ageCol = missing ? C.faint
            : r.age > 15 ? C.red : r.age > 6 ? C.gold : C.faint;
        cv.text(visual(ageTxt), x + 16, y + 38, 14, ageCol,
            { align: 'left', font: 'label' });
    });
    footer(cv, s, 'לייב דאטה קריאה בלבד. -- = אין אות. שמן גיר/לחץ שמן/נוק עד גילוי.', true);
}

/* App settings (הגדרות, 0.12.0): sub-page inside יומן (tap הגדרות in the
 * diary bottom strip), Hebrew RTL steppers, saved persistently by
 * main.js. Model cycles and loads that model's approximate factory
 * defaults; weight/power/redline step, drive toggles. Derived total
 * mass + hp/tonne in the title row; איפוס לברירת מחדל resets. */
const SETTING_ROWS = [
    ['model', 'דגם', C.pink],
    ['weightKg', 'משקל רכב', C.cyan],
    ['driverFuelKg', 'נהג + דלק', C.green],
    ['powerHp', 'הספק', C.orange],
    ['redline', 'קו אדום', C.red],
    ['drive', 'הנעה', C.purple],
];
function settingsRects() {
    const rows = SETTING_ROWS.map((r, i) => {
        // RTL grid: first card top-right, 2 columns x 3 rows
        const x = 48 + (1 - (i % 2)) * 776, y = 204 + Math.floor(i / 2) * 94;
        return {
            key: r[0], x, y, w: 728, h: 84,
            minus: { x: x + 14, y: y + 14, w: 66, h: 56 },
            plus: { x: x + 728 - 80, y: y + 14, w: 66, h: 56 },
        };
    });
    return {
        rows,
        back: { x: 48, y: 134, w: 300, h: 58 },
        reset: { x: 362, y: 134, w: 300, h: 58 },
        open: { x: 1212, y: 414, w: 340, h: 50 },   // diary bottom strip
    };
}
function settingValueText(key, st) {
    if (key === 'model') return st.model;
    if (key === 'weightKg') return fmtThousands(st.weightKg) + ' ק״ג';
    if (key === 'driverFuelKg') return fmtThousands(st.driverFuelKg) + ' ק״ג';
    if (key === 'powerHp') return fmtThousands(st.powerHp) + ' כ״ס';
    if (key === 'redline') return fmtThousands(st.redline) + ' סל״ד';
    if (key === 'drive') return st.driveHe || (st.drive === 'awd' ? '4WD' : 'אחורית');
    return '--';
}
function stepperButton(cv, r, glyph, accent) {
    cv.roundRect(r.x, r.y, r.w, r.h, 12, '#0A1B2E');
    cv.strokeRoundRect(r.x, r.y, r.w, r.h, 12, 2.5, alpha(accent, 0.8));
    neonText(cv, glyph, r.x + r.w / 2, r.y + 42, 40, '#ffffff', accent,
        { align: 'center', font: 'bold' });
}
function drawSettings(cv, s) {
    const st = s.settings || {};
    const rects = settingsRects();
    uiChrome(cv, s, 2);
    uiHe(cv, 1552, 142, 'הגדרות', 34, UI.white, 'right');
    uiHe(cv, 1552, 170, 'משקל כולל ' + fmtThousands(st.totalMassKg || 0) + ' ק״ג · ' +
        fmtThousands(st.powerPerTonne || 0) + ' כ״ס לטון', 21, UI.gold, 'right');
    const back = rects.back;
    uiCard(cv, back.x, back.y, back.w, back.h, '#49F6B2');
    uiHe(cv, back.x + back.w / 2, back.y + 39, 'חזרה ליומן', 27, UI.white);
    const reset = rects.reset;
    uiCard(cv, reset.x, reset.y, reset.w, reset.h, '#FF617A');
    uiHe(cv, reset.x + reset.w / 2, reset.y + 39, 'איפוס לברירת מחדל', 25, UI.white);
    rects.rows.forEach((r, i) => {
        const accent = [UI.gold, UI.cyan, '#49F6B2', '#FF9E3D', '#FF617A', '#B78CFF'][i];
        uiCard(cv, r.x, r.y, r.w, r.h, accent);
        uiHe(cv, r.x + r.w - 96, r.y + 31, SETTING_ROWS[i][1], 23, UI.dim, 'right');
        const txt = settingValueText(r.key, st);
        const m = txt.match(/^([\d, ]+?)\s+([^\d].*)$/);
        if (m) {
            uiNum(cv, r.x + r.w / 2 + 34, r.y + 68, m[1], 44, UI.white);
            uiHe(cv, r.x + r.w / 2 - 58, r.y + 64, m[2], 21, accent);
        } else uiHe(cv, r.x + r.w / 2, r.y + 66, txt, 36, UI.white);
        stepperButton(cv, r.minus, '-', accent);
        stepperButton(cv, r.plus, '+', accent);
    });
    uiHe(cv, 1552, 510, 'הגדרות נשמרות באפליקציה · שום דבר לא נכתב לרכב', 18, UI.dim, 'right');
}

function drawDiary(cv, s) {
    if (s.diarySub === 'settings' || s.settingsPage) { drawSettings(cv, s); return; }
    const a = (s.diary && s.diary.allTime) || {}, ses = (s.diary && s.diary.session) || {};
    uiChrome(cv, s, 2);
    const pink = '#FF47C8', green = '#49F6B2';
    const hero = [
        { title: 'שיא אישי 0–100', value: fmtTime(a.best0100), unit: 'שניות',
          session: fmtTime(ses.best0100) + ' שנ׳', accent: pink },
        { title: 'שיא אישי 100–200', value: fmtTime(a.best100200), unit: 'שניות',
          session: fmtTime(ses.best100200) + ' שנ׳', accent: UI.cyan },
        { title: 'שיא אישי דריפט', value: fmtThousands(a.bestDriftScore || 0), unit: 'נקודות',
          session: fmtThousands(ses.bestDriftScore || 0) + ' נק׳', accent: UI.gold,
          stars: a.bestDriftStars || 0 },
    ];
    hero.forEach((c, i) => {
        const x = 24 + (2 - i) * 524, y = 116, w = 504, h = 154;
        uiCard(cv, x, y, w, h, c.accent);
        uiTrophy(cv, x + w - 58, y + 58, 27, c.accent);
        uiHe(cv, x + w - 108, y + 42, c.title, 25, UI.white, 'right');
        uiHe(cv, x + w - 108, y + 70, 'כל הזמנים', 18, UI.dim, 'right');
        uiNum(cv, x + 238, y + 132, c.value, c.value.length > 6 ? 62 : 74, c.accent, 'right');
        uiHe(cv, x + 258, y + 124, c.unit, 21, UI.dim, 'left');
        if (c.stars !== undefined) uiStars(cv, x + 410, y + 128, 12, c.stars);
        uiHe(cv, x + 24, y + 40, 'נסיעה ' + c.session, 19, UI.dim, 'left');
    });
    const cells = [
        ['כוכבי דריפט', String(a.bestDriftStars || 0), '/ 5', (ses.bestDriftStars || 0) + ' / 5', UI.gold, a.bestDriftStars || 0],
        ['מהירות מרבית', fmt(a.maxSpeed, 0), 'קמ״ש', fmt(ses.maxSpeed, 0) + ' קמ״ש', UI.cyan],
        ['G לרוחב מרבי', fmt(a.maxGLat, 2), 'g', fmt(ses.maxGLat, 2) + ' g', pink],
        ['G לאורך מרבי', fmt(a.maxGLong, 2), 'g', fmt(ses.maxGLong, 2) + ' g', green],
        ['סל״ד מרבי', fmtThousands(a.maxRpm || 0), 'סל״ד', fmtThousands(ses.maxRpm || 0), '#FF9E3D'],
    ];
    cells.forEach((c, i) => {
        const x = 24 + (4 - i) * 313.6, y = 286, w = 297.6, h = 112;
        uiCard(cv, x, y, w, h, c[4]);
        uiTrophy(cv, x + w - 38, y + 38, 16, c[4]);
        uiHe(cv, x + w - 70, y + 34, c[0], 21, UI.white, 'right');
        uiNum(cv, x + 118, y + 86, c[1], c[1].length > 5 ? 40 : 48, UI.white, 'right');
        uiHe(cv, x + 132, y + 80, c[2], 17, c[4], 'left');
        uiHe(cv, x + 16, y + 102, 'נסיעה ' + c[3], 16, UI.dim, 'left');
        if (c[5] !== undefined) uiStars(cv, x + w - 78, y + 84, 9, c[5]);
    });
    const st = s.settings || {};
    uiCard(cv, 24, 414, 1552, 58, UI.cyan);
    const open = settingsRects().open;
    cv.roundRect(open.x, open.y, open.w, open.h, 12, '#0A1B2E');
    cv.strokeRoundRect(open.x, open.y, open.w, open.h, 12, 2, alpha(UI.gold, 0.85));
    uiHe(cv, open.x + open.w / 2, open.y + 35, 'הגדרות', 27, UI.white);
    uiHe(cv, 1176, 451, (st.model || 'M8') + ' · משקל כולל ' + fmtThousands(st.totalMassKg || 0) +
        ' ק״ג · ' + fmtThousands(st.powerHp || 0) + ' כ״ס · ' +
        fmtThousands(st.powerPerTonne || 0) + ' כ״ס לטון · הנעה ' + (st.driveHe || '--'),
        23, UI.gold, 'right');
    uiHe(cv, 1552, 510, 'שיאי כל הזמנים נשמרים באפליקציה', 18, UI.dim, 'right');
}


/* Signal Discovery (0.25.0 redesign): parked read-only scan, same owner
 * chrome/cards as faults. Left summary (counts + progress + start/stop),
 * right readable result rows: found / partial / missing / pending.
 * Discovery wires nothing and writes nothing to the car. */
const DISC_STATUS = {
    found: ['נמצא', '#49F6B2'], partial: ['חלקי', '#FFC12C'],
    missing: ['לא ענה', '#FF617A'], pending: ['ממתין', '#A7C1D7'],
};
function discoveryRects() {
    return { button: { x: 48, y: 414, w: 292, h: 62 } };
}
function drawDiscovery(cv, s) {
    const d = s.discovery || { phase: 'idle', progress: 0, step: '', rows: [], code: '' };
    const running = d.phase === 'running';
    const rows = d.rows && d.rows.length ? d.rows : [];
    const counts = { found: 0, partial: 0, missing: 0, pending: 0 };
    rows.forEach((r) => { counts[DISC_STATUS[r.status] ? r.status : 'pending']++; });
    const frac = Math.max(0, Math.min(1, d.progress || 0));
    uiChrome(cv, s, 1);

    // left summary card
    uiCard(cv, 24, 116, 340, 388, UI.cyan);
    uiHe(cv, 340, 152, 'סיכום סריקה', 27, UI.white, 'right');
    uiNum(cv, 194, 232, String(rows.length || 12), 86, UI.white);
    uiHe(cv, 194, 262, 'אותות נבדקים', 20, UI.dim);
    [['found', 92], ['partial', 194], ['missing', 296]].forEach((it) => {
        const st = DISC_STATUS[it[0]];
        uiNum(cv, it[1], 330, String(counts[it[0]]), 48, st[1]);
        uiHe(cv, it[1], 358, st[0], 19, st[1]);
    });
    if (counts.pending) uiHe(cv, 194, 390, 'ממתין ' + counts.pending, 19, UI.dim);
    const btn = discoveryRects().button;
    cv.roundRect(btn.x, btn.y, btn.w, btn.h, 12, running ? '#2A0E18' : '#06251F');
    cv.strokeRoundRect(btn.x, btn.y, btn.w, btn.h, 12, 2.5,
        alpha(running ? '#FF617A' : '#49F6B2', 0.9));
    uiHe(cv, btn.x + btn.w / 2, btn.y + 41, running ? 'עצור סריקה' : 'התחל סריקה', 28, UI.white);
    uiHe(cv, 194, 500, 'קריאה בלבד · בחניה', 18, UI.dim);

    // right title / status / progress
    uiHe(cv, 1552, 146, 'גילוי אותות', 32, UI.white, 'right');
    const statusTxt = d.phase === 'refused' ? 'עצור את הרכב כדי לסרוק'
        : d.phase === 'confirm' ? 'אין אות מהירות · לחץ שוב לאישור שהרכב חונה'
        : running ? (d.step || 'סורק…')
        : d.phase === 'done' ? 'הסריקה הסתיימה · צלם ושלח את התוצאות'
        : d.phase === 'stopped' ? 'הסריקה נעצרה'
        : 'מנוע דולק, רכב חונה, ואז התחל סריקה';
    uiHe(cv, 1552, 178, statusTxt, 22,
        d.phase === 'refused' ? '#FF617A' : running ? UI.gold : UI.dim, 'right');
    const bx = 388, bw = 1060, by = 192, bh = 14;
    cv.roundRect(bx, by, bw, bh, 7, '#12233D');
    cv.strokeRoundRect(bx, by, bw, bh, 7, 1.5, alpha(UI.cyan, 0.45));
    if (frac > 0) {
        const fw = Math.max(bh, bw * frac);
        cv.rampRect(bx + bw - fw, by, fw, bh, 7, ['#49F6B2', UI.cyan, '#B78CFF', '#FF47C8'], bx, bw);
    }
    uiNum(cv, 1510, by + 13, Math.round(frac * 100) + '%', 24, UI.cyan, 'right');

    // 12 result rows, two RTL columns of six, dark cards + status pills
    rows.slice(0, 12).forEach((r, i) => {
        const col = i < 6 ? 0 : 1;
        const x = col === 0 ? 972 : 388, y = 220 + (i % 6) * 44, w = 580, h = 38;
        const st = DISC_STATUS[r.status] || DISC_STATUS.pending;
        cv.roundRect(x, y, w, h, 9, '#07111D');
        cv.strokeRoundRect(x, y, w, h, 9, 1.2, alpha(st[1], 0.42));
        cv.fillRect(x + w - 5, y + 7, 4, h - 14, st[1]);
        uiHe(cv, x + w - 18, y + 27, r.name, 20, UI.white, 'right');
        cv.roundRect(x + 282, y + 6, 98, 26, 7, alpha(st[1], 0.16));
        cv.strokeRoundRect(x + 282, y + 6, 98, 26, 7, 1.2, alpha(st[1], 0.65));
        uiHe(cv, x + 331, y + 26, st[0], 18, st[1]);
        if (r.detail) cv.text(r.detail, x + 264, y + 26, 16, UI.dim,
            { align: 'right', font: 'label' });
        else uiHe(cv, x + 264, y + 26, '—', 18, UI.dim, 'right');
    });
    if (!rows.length)
        uiHe(cv, 970, 350, 'לחץ התחל סריקה כדי לבדוק אילו אותות עונים', 26, UI.dim);
    if (d.code) uiNum(cv, 388, 500, d.code, 23, UI.gold, 'left');
    uiHe(cv, 1552, 500, 'לא מחבר אוטומטית · החיבור אחרי שתשלח תוצאות', 18, UI.dim, 'right');
}


/* Fault codes (0.23.0): owner M-Judge-Faults.zip spec on 1600x520, same
 * chrome as gauges/drift/launch: bg #02060B, turquoise #09DEFF, gold
 * #FFC12C, Barlow numbers, Hebrew labels. Read-only DTC table (never
 * clears): scan summary left, results table right (code/unit/ECU/raw/
 * status), 4 rows per page with down/up scroll arrows + page indicator
 * + scrollbar when more faults than fit. Counts by display status. */
function faultsRects() {
    return {
        button: { x: 38, y: 399, w: 337, h: 62 },
        next: { x: 428, y: 458, w: 150, h: 58 },
        prev: { x: 660, y: 458, w: 150, h: 58 },
    };
}
const FAULTS_PER_PAGE = 4;
function drawFaults(cv, s) {
    const f = s.faults || { phase: 'idle', progress: 0, step: '', list: [], total: null, page: 0, units: 0 };
    const list = f.list || [];
    const pages = Math.max(1, Math.ceil(list.length / FAULTS_PER_PAGE));
    const page = Math.max(0, Math.min(f.page || 0, pages - 1));
    const running = f.phase === 'running';
    const done = f.phase === 'done';
    const scanned = f.scanned !== undefined ? f.scanned : (done ? (f.units || 0) : null);
    const totalUnits = f.totalUnits !== undefined ? f.totalUnits : (f.units || null);
    const partial = done && scanned !== null && totalUnits && scanned < totalUnits;
    const dim2 = '#A7C1D7', red = '#FF617A', lime = '#50E6AB';
    const line = (x, y, x2, y2, c, w, a) =>
        cv.line(x, y, x2, y2, w || 1, a === undefined ? c : alpha(c, a));
    const poly = (pts, c, a) => cv.fill(pts, a === undefined ? c : alpha(c, a));
    const he = (x, y, t, z, c) => uiHe(cv, x, y, t, z, c);
    const num = (x, y, t, z, c, align) => uiNum(cv, x, y, t, z, c, align);
    const field = (x, y, t, z, len, c) => {
        let v = (t === null || t === undefined || String(t).trim() === '') ? '–' : String(t);
        if (v.length > len) v = v.slice(0, len - 1) + '…';
        num(x, y, v, z, c || UI.white);
    };

    // header + tabs (faults active, leftmost)
    cv.fillRect(0, 0, W, H, UI.bg);
    cv.fillRect(0, 0, W, 54, UI.head);
    ['#0562c2', '#1b3caa', '#b31b53'].forEach((c, i) => {
        const x = 715 + i * 75;
        poly([[x, 0], [x + 63, 0], [x + 16, 54], [x - 47, 54]], c, 0.27);
    });
    uiStripes(cv, 40, 15);
    num(158, 39, 'M8 / F93', 25, UI.white);
    line(238, 13, 238, 41, UI.blue, 1, 0.55);
    if (s.data && s.data.demo) num(305, 37, 'DEMO', 19, UI.cyan);
    num(1408, 40, 'M JUDGE', 35, UI.white);
    uiStripes(cv, 1526, 15);
    line(0, 54, W, 54, UI.cyan, 1, 0.42);
    const tab = W / 6;
    ['תקלות', 'גילוי', 'יומן', 'שעונים', 'לאנץ׳', 'דריפט'].forEach((t, i) => {
        if (i) line(i * tab, 65, i * tab, 88, UI.blue, 1, 0.52);
        he((i + 0.5) * tab, 85, t, 24, i === 0 ? UI.white : UI.dim);
    });
    line(0, 98, W, 98, UI.cyan, 1, 0.45);
    line(24, 97, 243, 97, UI.cyan, 4);

    // status buckets by display status
    const kind = (r) => r.statusHe === 'פעיל' ? 0 : r.statusHe === 'מאושר' ? 1
        : r.statusHe === 'ממתין' ? 2 : 3;
    const counts = [0, 0, 0, 0];
    list.forEach((r) => { counts[kind(r)]++; });
    const cols = [red, UI.blue, UI.gold, dim2];
    const labels = ['פעיל', 'מאושר', 'ממתין', 'לא ידוע'];

    // left: scan summary card
    cv.roundRect(18, 116, 375, 390, 14, '#081422');
    cv.strokeRoundRect(18, 116, 375, 390, 14, 1, '#19384F');
    he(206, 154, 'סיכום סריקה', 24, UI.white);
    const total = done ? list.length : null;
    num(204, 227, total === null ? '–' : String(total), 84,
        total === 0 ? lime : UI.white);
    he(205, 261, partial ? 'תקלות בסריקה חלקית'
        : f.phase === 'stopped' ? 'אין תוצאות'
        : total === null ? 'ממתין לתוצאות' : 'תקלות שנמצאו', 20, dim2);
    line(44, 280, 367, 280, UI.blue, 1, 0.27);
    for (let k = 0; k < 3; k++) {
        const pos = 205 + (1 - k) * 114;
        num(pos, 331, total === null ? '–' : String(counts[k]), 44, cols[k]);
        he(pos, 360, labels[k], 18, cols[k]);
        if (k < 2) line(pos - 57, 303, pos - 57, 361, UI.blue, 1, 0.23);
    }
    if (counts[3]) { he(226, 386, 'ללא סטטוס מזוהה', 16, dim2); num(131, 386, String(counts[3]), 18, dim2); }
    const rects = faultsRects();
    cv.roundRect(rects.button.x, rects.button.y, rects.button.w, rects.button.h, 9,
        running ? '#122235' : '#05304A');
    cv.strokeRoundRect(rects.button.x, rects.button.y, rects.button.w, rects.button.h, 9, 2,
        running ? dim2 : UI.cyan);
    he(213, 439, running ? 'עצור קריאה' : total === null ? 'קרא תקלות' : 'סרוק שוב', 25,
        running ? dim2 : UI.white);
    [0, 1].forEach((j) => {
        const a = 74 + 28 * j, sign = j ? -1 : 1;
        line(a, 421, a + sign * 8, 421, UI.cyan, 2); line(a, 421, a, 428, UI.cyan, 2);
        line(a, 439, a + sign * 8, 439, UI.cyan, 2); line(a, 439, a, 432, UI.cyan, 2);
    });
    line(73, 430, 103, 430, UI.cyan, 2);
    he(205, 491, 'קריאה בלבד', 18, dim2);
    cv.strokeRoundRect(276, 479, 12, 11, 2, 1.5, dim2);
    cv.strokeRoundRect(278, 472, 8, 7, 2, 1.5, dim2);

    // right: results table
    he(1444, 153, 'תוצאות הסריקה', 30, UI.white);
    let unit = scanned === null || scanned === undefined ? '–' : String(scanned);
    if (totalUnits) unit += ' / ' + totalUnits;
    field(499, 151, unit, 22, 12, UI.cyan);
    he(642, 151, 'יחידות בקרה', 21, dim2);
    const status = f.phase === 'refused' ? 'עצור את הרכב כדי לקרוא'
        : f.phase === 'confirm' ? 'לחץ שוב לאישור חניה'
        : running ? (f.step || 'סורק יחידות')
        : partial ? 'סריקה חלקית'
        : done ? 'סריקה הושלמה'
        : f.phase === 'stopped' ? (f.step || 'הסריקה נכשלה') : 'טרם נסרק';
    const hue = done && !partial ? lime : running ? UI.cyan
        : partial || f.phase === 'stopped' || f.phase === 'refused' ? UI.gold : dim2;
    he(998, 151, status, 21, hue);
    cv.roundRect(1096, 137, 10, 10, 5, hue);
    line(426, 173, 1566, 173, UI.blue, 1, 0.25);
    if (running) {
        const frac = Math.max(0, Math.min(1, f.progress || 0));
        if (frac > 0) line(426, 173, 426 + 1140 * frac, 173, UI.cyan, 4);
    }
    he(1459, 205, 'קוד תקלה', 19, dim2);
    he(1213, 205, 'יחידת בקרה', 19, dim2);
    field(991, 205, 'ECU', 19, 5, dim2);
    he(800, 205, 'קוד גולמי', 19, dim2);
    he(551, 205, 'סטטוס', 19, dim2);
    const unitNames = { DME: 'מנוע', EGS: 'תיבת הילוכים', DSC: 'בקרת יציבות' };
    const pageList = list.slice(page * FAULTS_PER_PAGE, page * FAULTS_PER_PAGE + FAULTS_PER_PAGE);
    if (pageList.length) {
        pageList.forEach((r, i) => {
            const y = 218 + i * 59, idx = kind(r), accent = cols[idx];
            cv.roundRect(426, y, 1140, 54, 6, i % 2 ? '#091320' : '#0B1B2A');
            cv.roundRect(1562, y + 5, 4, 44, 2, accent);
            field(1459, y + 37, r.code, 30, 9, UI.white);
            const unitCode = String(r.name || '').split(' ')[0] || '';
            field(1141, y + 35, unitCode, 24, 6, UI.blue);
            he(1267, y + 34, unitNames[unitCode] || '', 19, UI.white);
            field(991, y + 36, ('0' + (r.ecu || 0).toString(16).toUpperCase()).slice(-2), 24, 6, UI.white);
            field(800, y + 36, r.raw, 24, 10, UI.white);
            cv.roundRect(480, y + 9, 142, 36, 7,
                ['#361923', '#0E2942', '#352913', '#1B2835'][idx]);
            he(551, y + 34, r.statusHe || labels[idx], 20, accent);
        });
    } else {
        he(995, 334, done ? 'לא נמצאו תקלות ביחידות שנסרקו'
            : running ? 'ממתין לסיום הסריקה'
            : f.phase === 'stopped' ? 'לא התקבלו תוצאות סריקה'
            : 'לחץ על קרא תקלות כדי להתחיל', 26, dim2);
    }
    line(426, 459, 1566, 459, UI.blue, 1, 0.25);
    if (pages > 1) {
        // scroll down (next page) / up (prev page) arrows + indicator
        const canNext = page + 1 < pages, canPrev = page > 0;
        const arrow = (cx, cy, down, on) => {
            const c = on ? UI.cyan : dim2, d = down ? 1 : -1;
            line(cx - 14, cy - 8 * d, cx, cy + 8 * d, c, 4);
            line(cx, cy + 8 * d, cx + 14, cy - 8 * d, c, 4);
        };
        arrow(462, 487, true, canNext);
        he(520, 495, 'הבא', 21, canNext ? UI.cyan : dim2);
        field(618, 495, (page + 1) + ' / ' + pages, 20, 12, UI.white);
        arrow(692, 487, false, canPrev);
        he(750, 495, 'הקודם', 21, canPrev ? UI.cyan : dim2);
        // scrollbar on the table's right edge
        const trackY = 218, trackH = 4 * 59 - 5;
        cv.roundRect(1574, trackY, 6, trackH, 3, '#143650');
        const thumbH = Math.max(28, trackH / pages);
        cv.roundRect(1574, trackY + (trackH - thumbH) * (page / (pages - 1)), 6, thumbH, 3, UI.cyan);
    }
    if (s.data && s.data.demo) he(1113, 494, 'נתוני הדגמה בלבד', 19, dim2);
    field(1360, 495, 'ISTA', 20, 5, UI.blue);
    he(1462, 494, 'פירוט מלא ב־', 19, dim2);
}


/* Splash (0.24.0): ~1.6s opening - the three M stripes sweep in, the
 * car fades up and its lights flare on, then main.js lands on Gauges.
 * t = 0..1 progress. Tap / any mode button skips it (main.js). */
function drawSplash(cv, t) {
    const clamp01 = (v) => Math.max(0, Math.min(1, v));
    const ease = (v) => { v = clamp01(v); return 1 - Math.pow(1 - v, 3); };
    cv.fillRect(0, 0, W, H, UI.bg);
    // floor grid + neon ring glow under the car
    for (let i = -10; i <= 10; i++)
        cv.line(800 + i * 22, 330, 800 + i * 46, 505, 1, alpha('#116BBF', 0.16));
    for (let i = 0; i < 8; i++)
        cv.line(380, 336 + i * i * 3.4, 1220, 336 + i * i * 3.4, 1, alpha('#147ACA', 0.15));
    // M stripes sweep in from the left, staggered, above the title
    ['#0db9fd', '#1d4bc1', '#fa1d3b'].forEach((c, i) => {
        const k = ease((t - i * 0.10) / 0.38);
        if (k <= 0) return;
        const x = 478 + i * 62 - (1 - k) * 520, w = 46 * k;
        cv.fill([[x, 96], [x + w, 96], [x + w - 34, 158], [x - 34, 158]], alpha(c, 0.95));
    });
    const titleK = ease((t - 0.18) / 0.4);
    if (titleK > 0) {
        uiNum(cv, 912 + (1 - titleK) * 60, 150, 'M JUDGE', 84,
            alpha(UI.white, titleK));
        cv.line(800 - 330 * titleK, 172, 800 + 330 * titleK, 172, 3,
            alpha(UI.cyan, 0.8 * titleK));
    }
    // car rises/fades in
    const carK = ease((t - 0.25) / 0.45);
    if (carK > 0) {
        const y = 205 + (1 - carK) * 26;
        if (!drawRingImage(cv, 452, y, 696, 232)) drawCarImage(cv, 452, y, 696, 232);
        // headlights flare on near the end: twin white-blue bursts +
        // beams spilling forward (left) from the nose
        const lampK = ease((t - 0.62) / 0.22);
        if (lampK > 0) {
            [[634, y + 108]].forEach((pt) => {
                cv.fill([[pt[0], pt[1] - 7], [pt[0] - 240 * lampK, pt[1] + 26],
                    [pt[0] - 240 * lampK, pt[1] + 66], [pt[0], pt[1] + 9]],
                    alpha('#bfe9ff', 0.13 * lampK));
                cv.circle(pt[0], pt[1], 19 * lampK, alpha('#9fdcff', 0.30 * lampK));
                cv.circle(pt[0], pt[1], 9 * lampK, alpha('#ffffff', 0.9 * lampK));
                cv.circle(pt[0], pt[1], 6 * lampK, '#ffffff');
            });
            // tail-light glow answers at the rear
            cv.circle(982, y + 124, 16 * lampK, alpha('#ff2e4d', 0.35 * lampK));
            cv.circle(982, y + 124, 6 * lampK, alpha('#ff5d78', 0.9 * lampK));
        }
    }
}

const DRAW = [drawDrift, drawLaunch, drawGauges, drawDiary, drawDiscovery, drawFaults];

function draw(cv, state) {
    const ownChrome = state.mode === 0 || state.mode === 1 || state.mode === 3 || state.mode === 4 || state.mode === 5 || (state.mode === 2 && !state.gaugesSub &&
        !state.misfirePage && !state.livePage);
    if (!ownChrome) header(cv, state);
    DRAW[state.mode] ? DRAW[state.mode](cv, state) : DRAW[0](cv, state);
}

module.exports = { draw, drawSplash, tabRects, gaugesRects, liveRects, settingsRects, discoveryRects, faultsRects, FAULTS_PER_PAGE, MODES, W, H };
