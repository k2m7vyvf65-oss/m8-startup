'use strict';
/**
 * view.js - M Power IL S58 screen drawing (1600x520 logical, iDrive 7 page).
 * Pure drawing on a kit Canvas/Recorder: same code renders in the car and
 * in tools/make_preview.js on a PC. Hebrew UI (0.3.0): strings are written
 * in logical order and converted with hebrew.js visual() before drawing,
 * because the kit canvas draws strictly left-to-right. Layout is mirrored
 * RTL: tabs run right-to-left (דריפט first, at the right), labels are
 * right-aligned, bars fill from the right. Hebrew glyphs come
 * from kit/runtime/fonts/hebrew.json (Noto Sans Hebrew Bold, baked by
 * tools/bake_hebrew_font.py); fonts.get() switches to it for any string
 * containing Hebrew. Title stays Latin neon "M POWER IL S58".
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
const { LIVE_GROUPS, liveRowsForGroup, livePage, gaugeSignal, normalizeGaugeSlots, GAUGE_SIGNALS, visibleFaults, faultDetail, clampFaultScroll, faultVisibleRange } = require('./logic');
const W = 1600, H = 520;
/* Embedded car pictures (premultiplied RGBA, zlib+base64 in *image.js).
 * 0.30.0 root cause of the Drift/Gauges freeze+jump in the car: the ring
 * picture was 1044 px wide - over the renderer picture limit (1024 a side,
 * kit/runtime/record.js makePicture) - so every Drift/Gauges frame killed
 * renderd, which fell back to the small offset HMI image with the bottom
 * bar (dead taps). Ring is now 696x232, and NO picture over 1024 is ever
 * handed to the renderer. Loading is also off the tap path: require+inflate
 * of a few hundred KB used to run synchronously inside the first frame
 * after a tab press; now a picture loads in the background (staggered
 * preload from main.js after the splash) and the screen draws its vector
 * skeleton until the picture is ready, then it pops in. */
let makePicture = null;
try { makePicture = require('./kit/record').makePicture; }
catch (e) { try { makePicture = require('../../kit/runtime/record').makePicture; } catch (e2) { /* software only */ } }
const imgStates = {};
function imgState(name) {
    return imgStates[name] || (imgStates[name] = { rgba: null, pic: null, loading: false, failed: false });
}
function preloadImage(name) {
    const st = imgState(name);
    if (st.rgba || st.loading || st.failed) return;
    st.loading = true;
    setTimeout(() => {
        try {
            const img = require('./' + name);
            if (img.width > 1024 || img.height > 1024) { st.failed = true; st.loading = false; return; }
            require('zlib').inflate(Buffer.from(img.data, 'base64'), (err, buf) => {
                st.loading = false;
                if (err || !buf || buf.length < img.width * img.height * 4) { st.failed = true; return; }
                buf.w = img.width; buf.h = img.height;
                st.rgba = buf;
            });
        } catch (e) { st.loading = false; st.failed = true; }
    }, 0);
}
/* Synchronous load for PC preview/tests only (never called in the car). */
function preloadImagesSync() {
    ['carimage', 'ringimage', 'rearimage', 'frontimage', 'petzaelimage', 'splashimage'].forEach((name) => {
        const st = imgState(name);
        if (st.rgba) return;
        try {
            const img = require('./' + name);
            const buf = require('zlib').inflateSync(Buffer.from(img.data, 'base64'));
            buf.w = img.width; buf.h = img.height;
            st.rgba = buf;
        } catch (e) { st.failed = true; }
    });
}
function drawImage(cv, name, x, y, w, h) {
    const st = imgState(name);
    if (!st.rgba) { preloadImage(name); return false; }
    try {
        if (cv.picture && makePicture) {
            if (!st.pic) st.pic = makePicture(st.rgba.w, st.rgba.h, () => st.rgba);
            cv.picture(st.pic, x, y, w, h, 0);
            return true;
        } else if (cv.drawPicture) {
            cv.drawPicture(st.rgba, st.rgba.w, st.rgba.h, x, y, w, h, 1, null);
            return true;
        }
    } catch (e) { /* vector skeleton stays */ }
    return false;
}
function drawCarImage(cv, x, y, w, h) {
    if (!drawImage(cv, 'carimage', x, y, w, h))
        drawDriftCar3D(cv, x + w / 2, y + h / 2, 24, 0, 0, 1.24);
}
const drawRingImage = (cv, x, y, w, h) => drawImage(cv, 'ringimage', x, y, w, h);
const drawRearImage = (cv, x, y, w, h) => drawImage(cv, 'rearimage', x, y, w, h);
const drawFrontImage = (cv, x, y, w, h) => drawImage(cv, 'frontimage', x, y, w, h);
const drawSplashImage = (cv, x, y, w, h) => drawImage(cv, 'splashimage', x, y, w, h);

const MODES = ['דריפט', 'לאנץ׳', 'שעונים', 'דיינו', 'יומן שיאים', 'גילוי', 'סריקת תקלות'];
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

const CHASSIS = { M2: 'G87', M3: 'G80', M4: 'G82' };
function modelLabel(s) {
    const m = (s && (s.model || (s.settings && s.settings.model))) || 'M3';
    return m + ' / ' + (CHASSIS[m] || 'S58');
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
    neonText(cv, modelLabel(state), 108, 38, 34, '#ffffff', C.cyan,
        { align: 'left', font: 'bold', spacing: 1 });
    if (d.demo) {
        cv.strokeRoundRect(268, 13, 72, 28, 5, 2, C.cyan);
        cv.text('DEMO', 304, 34, 19, C.cyanSoft, { align: 'center', font: 'bold', spacing: 2 });
    }
    // right: M POWER IL + M stripes
    const stripesW = 54;
    mStripes(cv, W - 22 - stripesW, 12, 30);
    neonText(cv, 'M POWER IL S58', W - 22 - stripesW - 18, 40, 40, '#ffffff', C.cyan,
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
    // 0.29.0: native arc op (12 words) instead of a polyline of ~1 line
    // per 5 px - the polyline arcs were most of the frame's command count
    const arc = (x, y, r, start, end, color, w, a) => {
        cv.arc(x, y, Math.max(0, r - w / 2), r + w / 2,
            start * 180 / Math.PI, end * 180 / Math.PI,
            a === undefined ? color : alpha(color, a));
    };

    // header + tabs (drift active, rightmost)
    cv.fillRect(0, 0, W, H, UI.bg);
    cv.fillRect(0, 0, W, 54, UI.head);
    ['#0562c2', '#1b3caa', '#b31b53'].forEach((c, i) => {
        const x = 715 + i * 75;
        poly([[x, 0], [x + 63, 0], [x + 16, 54], [x - 47, 54]], c, 0.27);
    });
    uiStripes(cv, 40, 15);
    num(158, 39, modelLabel(s), 25, UI.white);
    line(238, 13, 238, 41, UI.blue, 1, 0.55);
    if (s.data && s.data.demo) num(305, 37, 'DEMO', 19, UI.cyan);
    num(1392, 40, 'M POWER IL S58', 35, UI.white);
    uiStripes(cv, 1526, 15);
    line(0, 54, W, 54, UI.cyan, 1, 0.42);
    const tab = W / 7;
    ['סריקת תקלות', 'גילוי', 'יומן שיאים', 'דיינו', 'שעונים', 'לאנץ׳', 'דריפט'].forEach((t, i) => {
        if (i) line(i * tab, 65, i * tab, 88, UI.blue, 1, 0.52);
        he((i + 0.5) * tab, 85, t, 24, i === 6 ? UI.white : UI.dim);
    });
    line(0, 98, W, 98, UI.cyan, 1, 0.45);
    line(1399, 97, 1572, 97, UI.cyan, 4);
    drawDriftSubTabs(cv, 'drift');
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
        const count = front ? 6 : Math.round(8 + smokeK * 12); // 0.29.0 cap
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
    if (!drawRingImage(cv, 420, 215, 760, 253)) drawDriftCar3D(cv, 800, 341, 24, 0, 0, 1.24);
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

/* ---------------- Petzael circuit (sub-tab under Drift) ----------------
 * Like the owner preview petzael-tab-after.png: exact circuit outline
 * from his map photo (petzaelimage.js, names removed, numbers only),
 * lap panel left, drift summary right, הקפה/דריפט/אוטומטי/סמן התחלה
 * buttons BELOW the track so nothing covers it. Position/corners are
 * estimates (no GPS): manual start line, corners counted from lateral
 * G in logic.js PetzaelJudge. */
const PETZAEL_NUMBERS = { 1:[699,387],2:[784,291],3:[888,282],4:[999,368],5:[988,278],
    6:[1033,198],7:[939,185],8:[996,138],9:[930,55],10:[161,130],11:[232,259],
    12:[132,332],13:[173,411],14:[294,331],15:[300,246],16:[385,207],17:[331,315] };
const PETZAEL_BADGES = { 13:[258,362],16:[505,272],17:[452,368],4:[855,402],
    5:[862,330],7:[800,232],8:[820,188] };
function driftSubRects() {
    return {
        drift: { x: 1372, y: 108, w: 214, h: 32 },
        petzael: { x: 1146, y: 108, w: 214, h: 32 },
    };
}
function petzaelRects() {
    // One big התחל/עצור button (left, 588x62 - easy to hit in the car),
    // kind buttons right; map = centre panel, tap moves the start point.
    const y = 448, h = 62;
    return {
        lap: { x: 1040, y, w: 200, h },
        drift: { x: 828, y, w: 200, h },
        auto: { x: 616, y, w: 200, h },
        start: { x: 16, y, w: 588, h },
        mark: { x: 16, y, w: 588, h },
        map: { x: 266, y: 146, w: 974, h: 306 },
        track: { x: 413, y: 150, w: 680, h: 298 },
    };
}
function drawDriftSubTabs(cv, active) {
    const r = driftSubRects();
    [['drift', 'דריפט'], ['petzael', 'מסלול פצאל']].forEach((pair) => {
        const b = r[pair[0]], on = active === pair[0];
        if (on) cv.roundRect(b.x, b.y, b.w, b.h, 10, UI.cyan);
        else cv.strokeRoundRect(b.x, b.y, b.w, b.h, 10, 2, alpha(UI.dim, 0.55));
        uiHe(cv, b.x + b.w / 2, b.y + 24, pair[1], 23, on ? '#02060B' : UI.dim);
    });
}
function fmtLap(v) {
    if (v === null || v === undefined || !isFinite(v)) return '--:--.---';
    const m = Math.floor(v / 60), s = v - m * 60;
    return m + ':' + (s < 10 ? '0' : '') + s.toFixed(3);
}
function drawPetzael(cv, s) {
    const pz = s.petzael || {};
    const pink = '#FF2D78', orange = '#FF8C00', green = '#00E68C';
    const model = s.model === 'M8' ? 'M8 / F93'
        : (s.model || '') + (typeof CHASSIS !== 'undefined' && CHASSIS[s.model] ? ' / ' + CHASSIS[s.model] : '');
    cv.fillRect(0, 0, W, H, UI.bg);
    cv.fillRect(0, 0, W, 54, UI.head);
    uiStripes(cv, 40, 15);
    uiNum(cv, 158, 39, model, 25, UI.white);
    uiHe(cv, 800, 40, 'מסלול פצאל', 34, UI.cyan);
    uiNum(cv, 1392, 40, s.appTitle || 'M POWER IL', 35, UI.white);
    uiStripes(cv, 1526, 15);
    cv.line(0, 54, W, 54, 1, alpha(UI.cyan, 0.42));
    const tab = W / 7;
    ['סריקת תקלות', 'גילוי', 'יומן שיאים', 'דיינו', 'שעונים', 'לאנץ׳', 'דריפט'].forEach((t, i) => {
        if (i) cv.line(i * tab, 65, i * tab, 88, 1, alpha(UI.blue, 0.52));
        uiHe(cv, (i + 0.5) * tab, 85, t, 24, i === 6 ? UI.white : UI.dim);
    });
    cv.line(0, 98, W, 98, 1, alpha(UI.cyan, 0.45));
    cv.line(1399, 97, 1572, 97, 4, UI.cyan);
    drawDriftSubTabs(cv, 'petzael');

    const panelBox = (x, w, col) => {
        cv.roundRect(x, 146, w, 306, 14, '#050C14');
        cv.strokeRoundRect(x, 146, w, 306, 14, 2, col);
    };
    panelBox(16, 234, pink);
    panelBox(266, 974, UI.cyan);
    panelBox(1256, 328, UI.gold);

    // track image: exact outline, uniform scale, inside centre panel
    const ix = 413, iy = 150, iw = 680, ih = 298;
    if (!drawImage(cv, 'petzaelimage', ix, iy, iw, ih)) {
        uiHe(cv, 753, 310, 'מסלול פצאל', 34, UI.dim);
    }
    const T = (px, py) => [ix + (px - 108) / 951 * iw, iy + (py - 32) / 417 * ih];
    const corners = pz.corners || [];
    // movable start point (tap the map); default by turn 1
    const sx = typeof pz.startX === 'number' ? pz.startX : 0.551;
    const sy = typeof pz.startY === 'number' ? pz.startY : 0.849;
    const f = [ix + sx * iw, iy + sy * ih];
    cv.circle(f[0], f[1], 24, alpha(green, pz.action === 'point' && pz.actionAge < 2 ? 0.55 : 0.28));
    cv.arc(f[0], f[1], 23, 25, 0, 360, green);
    for (let r2 = 0; r2 < 3; r2++) for (let c2 = 0; c2 < 4; c2++)
        cv.fillRect(f[0] + c2 * 7, f[1] - 26 + r2 * 7, 7, 7, (r2 + c2) % 2 ? '#000000' : '#ffffff');
    cv.circle(f[0], f[1], 7, green);
    // corner numbers; passed = green ring, drift = pink/orange + badge
    corners.forEach((c) => {
        const p = PETZAEL_NUMBERS[c.n]; if (!p) return;
        const xy = T(p[0], p[1]);
        const col = c.angle > 0 ? (c.angle >= 30 ? pink : orange)
            : c.passed ? green : '#ffffff';
        if (c.passed) cv.circle(xy[0], xy[1], 17, alpha(col, 0.28));
        cv.circle(xy[0], xy[1], 12, '#030A10');
        cv.arc(xy[0], xy[1], 11, 13, 0, 360, col);
        uiNum(cv, xy[0], xy[1] + 6, String(c.n), 16, '#ffffff');
        if (c.angle > 0) {
            const bp = PETZAEL_BADGES[c.n] || [p[0], p[1] - 62];
            const b = T(bp[0], bp[1]);
            cv.line(b[0], b[1], xy[0], xy[1], 2, alpha(col, 0.8));
            cv.circle(xy[0] - 14, xy[1] + 12, 13, alpha('#aab4be', 0.16)); // smoke
            cv.circle(xy[0] + 4, xy[1] + 15, 16, alpha('#aab4be', 0.13));
            cv.roundRect(b[0] - 38, b[1] - 21, 76, 42, 11, '#030A10');
            cv.strokeRoundRect(b[0] - 38, b[1] - 21, 76, 42, 11, 3, col);
            uiNum(cv, b[0], b[1] + 13, c.angle + '°', 34, col);
        }
    });
    // car dot at next corner while running
    if (pz.running && pz.nextCorner >= 1 && pz.nextCorner <= 17) {
        const p = PETZAEL_NUMBERS[pz.nextCorner], xy = T(p[0], p[1]);
        cv.circle(xy[0], xy[1], 20, alpha(UI.cyan, 0.30));
        cv.circle(xy[0], xy[1], 8, UI.cyan);
    }

    // left: lap
    uiHe(cv, 133, 180, 'זמן הקפה', 26, UI.white);
    uiNum(cv, 133, 222, fmtLap(pz.running || pz.completed ? pz.elapsed : pz.lastLap), 42, UI.cyan);
    uiHe(cv, 238, 258, 'מיטב', 23, UI.gold, 'right');
    uiNum(cv, 78, 258, fmtLap(pz.bestLap), 25, green);
    ['א', 'ב', 'ג'].forEach((nm, i) => {
        const y = 300 + i * 42;
        uiHe(cv, 238, y, 'סקטור ' + nm, 23, UI.white, 'right');
        const v = (pz.sectors || [])[i];
        uiNum(cv, 72, y, v === null || v === undefined ? '--:--' : Number(v).toFixed(3),
            25, [green, UI.gold, pink][i]);
    });
    if (pz.actionAge < 2.5 && pz.action === 'point') uiHe(cv, 133, 438, 'נקודת התחלה סומנה', 23, green);
    else if (pz.completed) uiHe(cv, 133, 438, 'הקפה הושלמה', 25, green);
    else if (pz.running) uiHe(cv, 133, 438, 'פנייה הבאה ' + Math.min(17, pz.nextCorner || 1), 23, UI.gold);
    else if (pz.stopped) uiHe(cv, 133, 438, 'עצור · לחץ התחל מחדש', 22, pink);
    else uiHe(cv, 133, 438, 'לחץ התחל', 24, green);

    // right: drift summary / live
    const done = pz.completed;
    uiHe(cv, 1420, 180, done ? 'סיכום דריפט' : 'דריפט חי', 27, UI.gold);
    uiNum(cv, 1420, 228, Math.round(done ? (pz.maxAngle || 0) : (pz.liveAngle || 0)) + '°', 52, pink);
    uiHe(cv, 1420, 256, done ? 'זווית מקס׳' : 'זווית אומדן', 21, UI.dim);
    uiHe(cv, 1420, 292, done ? 'ניקוד סופי' : 'ניקוד', 24, UI.white);
    uiNum(cv, 1420, 334, fmtThousands(pz.score || 0), 46, UI.cyan);
    if (done && pz.newBest) uiHe(cv, 1420, 364, 'שיא חדש', 24, green);
    stars(cv, 1420, 392, 15, done ? Math.min(5, Math.floor((pz.score || 0) / 4000)) : 0);
    uiHe(cv, 1548, 432, 'פניות דריפט', 22, UI.white, 'right');
    uiNum(cv, 1330, 432, String(pz.driftCount || 0), 30, UI.white);
    uiHe(cv, 1548, 448 + 0, '', 1, UI.white, 'right');

    // buttons below the track - never over it. One big התחל/עצור.
    const r = petzaelRects();
    const kind = pz.kind || 'auto';
    [['lap', 'הקפה', UI.cyan], ['drift', 'דריפט', pink], ['auto', 'אוטומטי', UI.gold]]
        .forEach((pair) => {
            const b = r[pair[0]], on = kind === pair[0];
            if (on) cv.roundRect(b.x, b.y, b.w, b.h, 14, pair[2]);
            else cv.strokeRoundRect(b.x, b.y, b.w, b.h, 14, 2, pair[2]);
            uiHe(cv, b.x + b.w / 2, b.y + 41, pair[1], 30, on ? '#02060B' : pair[2]);
        });
    const sb = r.start;
    cv.roundRect(sb.x, sb.y, sb.w, sb.h, 16, pz.running ? pink : green);
    if (pz.actionAge < 1.5 && (pz.action === 'start' || pz.action === 'stop' || pz.action === 'finish'))
        cv.strokeRoundRect(sb.x - 3, sb.y - 3, sb.w + 6, sb.h + 6, 18, 5, '#ffffff');
    uiHe(cv, sb.x + sb.w / 2, sb.y + 44, pz.running ? 'עצור' : 'התחל', 40, '#02060B');
    uiHe(cv, 753, 442, 'לחץ על המפה להזזת נקודת ההתחלה', 20, UI.dim);
    // legend
    [['עבר', green], ['דריפט', pink], ['עשן', '#aab4be']].forEach((pair, i) => {
        const cx = 1548 - i * 104;
        cv.circle(cx, 484, 8, pair[1]);
        uiHe(cv, cx - 14, 492, pair[0], 21, UI.white, 'right');
    });
    uiHe(cv, 1256, 508, 'בלי GPS · אומדן', 16, UI.dim, 'left');
}

function drawLaunch(cv, s) {
    // 0.22.0: owner M-Judge-Launch.zip spec on 1600x520, same chrome as
    // gauges/drift: bg #02060B, turquoise #09DEFF, gold #FFC12C, Barlow
    // numbers, Hebrew labels, transparent black M4 rear 336x224 at x=632 y=192.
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
    num(158, 39, modelLabel(s), 25, UI.white);
    line(238, 13, 238, 41, UI.blue, 1, 0.55);
    if (s.data && s.data.demo) num(305, 37, 'DEMO', 19, UI.cyan);
    num(1392, 40, 'M POWER IL S58', 35, UI.white);
    uiStripes(cv, 1526, 15);
    line(0, 54, W, 54, UI.cyan, 1, 0.42);
    const tab = W / 7;
    ['סריקת תקלות', 'גילוי', 'יומן שיאים', 'דיינו', 'שעונים', 'לאנץ׳', 'דריפט'].forEach((t, i) => {
        if (i) line(i * tab, 65, i * tab, 88, UI.blue, 1, 0.52);
        he((i + 0.5) * tab, 85, t, 24, i === 5 ? UI.white : UI.dim);
    });
    line(0, 98, W, 98, UI.cyan, 1, 0.45);
    line(1170, 97, 1343, 97, UI.cyan, 4);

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
    if (!drawRearImage(cv, 632, 192, 336, 224)) drawDriftCar3D(cv, 800, 304, 24, 0, 0, 1.24);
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
        // 0.26.0: three sub-page buttons in the bottom row (RTL:
        // מיספיירים right, לייב דאטה centre, בחירת מדדים left)
        misfires: { x: 940, y: 430, w: 256, h: 76 },
        live: { x: 672, y: 430, w: 256, h: 76 },
        selection: { x: 404, y: 430, w: 256, h: 76 },
        // selectable gauge slots (tap cycles the signal)
        // y 108: below the tab row (60..106) so slot targets never overlap
        // tab targets (0.27.0); the gauge art itself is unchanged
        slots: [
            { x: 408, y: 108, w: 384, h: 114 },   // top-left
            { x: 808, y: 108, w: 384, h: 114 },   // top-right
            { x: 12, y: 108, w: 372, h: 196 },    // left arc
            { x: 12, y: 306, w: 372, h: 158 },    // left lower
            { x: 1216, y: 108, w: 372, h: 196 },  // right arc
            { x: 1216, y: 306, w: 372, h: 158 },  // right lower
        ],
        back: { x: 24, y: 112, w: 300, h: 48 },
    };
}

/* Shared sub-page chrome helpers (0.26.0 owner screens): title at the
 * right with a dim subtitle, back button at the left. */
function backButton(cv, r, text) {
    cv.roundRect(r.x, r.y, r.w, r.h, 10, '#03162A');
    cv.strokeRoundRect(r.x, r.y, r.w, r.h, 10, 2, UI.cyan);
    cv.polyline([[r.x + 34, r.y + r.h / 2 - 9], [r.x + 22, r.y + r.h / 2],
        [r.x + 34, r.y + r.h / 2 + 9]], 3.5, UI.cyan);
    uiHe(cv, r.x + r.w / 2 + 14, r.y + r.h / 2 + 10, text, 25, UI.white);
}
function subTitle(cv, title, subtitle) {
    uiHe(cv, 1576, 142, title, 34, UI.white, 'right');
    if (subtitle) {
        const tw = cv.textWidth ? cv.textWidth(visual(title), 34, { font: 'bold' }) : 220;
        uiHe(cv, 1576 - tw - 34, 140, subtitle, 20, '#A7C1D7', 'right');
    }
}
/* Display-unit conversion (0.26.0 profile): raw values stay metric in
 * logic; only the drawn number/unit change. */
function convUnit(v, unit, digits, st) {
    st = st || {};
    if (v === null || v === undefined || !isFinite(v)) return { v: v, unit: unit, digits: digits };
    if (unit === '°C' && st.tempUnit === 'f')
        return { v: v * 9 / 5 + 32, unit: '°F', digits: 0 };
    if (unit === 'bar' && st.pressureUnit === 'psi') {
        const psi = v * 14.5038;
        return { v: psi, unit: 'psi', digits: psi >= 100 ? 0 : 1 };
    }
    if (unit === 'קמ״ש' && st.speedUnit === 'mph')
        return { v: v * 0.621371, unit: 'mph', digits: 0 };
    return { v: v, unit: unit, digits: digits };
}

/* Misfires (0.26.0 owner 08-Misfires): 8 cylinder cards in one row,
 * bank 1 right (cyl 1-4), bank 2 left (5-8), total at the bottom.
 * Green 0, gold 1-9, red >=10, missing = dash. Primary DME only -
 * the footnote says so (twin-DME bank 2 may stay --). */
function drawMisfirePage(cv, s) {
    const m = s.misfires || { cells: [], total: null, known: 0, partial: false, level: 'missing' };
    const cells = m.cells && m.cells.length === 6 ? m.cells
        : [1, 2, 3, 4, 5, 6].map((cyl) => ({ cyl, count: null, level: 'missing' }));
    uiChrome(cv, s, 4);
    subTitle(cv, 'מיספיירים', 'ספירה לפי צילינדר · מחזור נהיגה זה');
    backButton(cv, gaugesRects().back, 'חזרה לשעונים');
    const colOf = (cell) => cell.level === 'hot' ? '#FF617A' : cell.level === 'warn' ? UI.gold
        : cell.level === 'ok' ? UI.white : '#6f819c';
    uiHe(cv, 800, 208, 'S58 · 6 צילינדרים', 24, UI.cyan);
    cells.forEach((cell, i) => {
        const x = 1546 - (i + 1) * 238 - i * 12;
        const y = 224, w = 238, h = 196, col = colOf(cell);
        uiCard(cv, x, y, w, h, cell.level === 'missing' ? '#2A4A66' : col);
        uiHe(cv, x + w / 2, y + 38, 'צילינדר ' + cell.cyl, 22, '#CDD8E5');
        uiNum(cv, x + w / 2, y + 138, cell.count === null ? '–' : String(cell.count),
            cell.count !== null && cell.count >= 100 ? 62 : 88, col);
        for (let d = 0; d < 4; d++) {
            const filled = cell.count !== null && d < Math.min(4, cell.count);
            cv.roundRect(x + w - 34 - d * 30, y + h - 30, 20, 6, 3,
                filled ? col : '#22384F');
        }
    });
    cv.line(24, 452, 1576, 452, 1, alpha(UI.cyan, 0.30));
    uiHe(cv, 1576, 492, 'סך הכול במדידה', 26, UI.white, 'right');
    const totalCol = m.level === 'hot' ? '#FF617A' : m.level === 'warn' ? UI.gold : UI.white;
    uiNum(cv, 1330, 494, m.total === null || m.total === undefined ? '–' : String(m.total),
        40, m.total === null || m.total === undefined ? '#6f819c' : totalCol, 'right');
    uiHe(cv, 24, 490, m.partial ? 'חלקי · מחשב מנוע אחד - טרם אומת ברכב'
        : 'מחשב מנוע אחד - טרם אומת ברכב', 19, '#A7C1D7', 'left');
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
    // 0.29.0: native arc ops (degrees clockwise from 12 o'clock: the
    // top semicircle is -90..90) instead of 56-point polylines
    const ring = (rr, w, c, cyOff) =>
        cv.arc(cx, cy + (cyOff || 0), Math.max(0, rr - w / 2), rr + w / 2, -90, 90, c);
    [26, 18, 11].forEach((w, i) => ring(r, w, alpha(accent, 0.045 + i * 0.035)));
    // groove: shadow below, dark channel, lit top edge
    ring(r, 15, alpha('#000000', 0.55), 4);
    ring(r, 14, '#0a1626');
    ring(r - 6, 2, alpha(C.cyanSoft, 0.20));
    ring(r + 6, 1.5, alpha(C.cyanSoft, 0.12));
    // fine ticks outside the groove, majors longer/brighter
    for (let i = 0; i <= 20; i++) {
        const a = A0 + i / 20 * Math.PI, major = i % 5 === 0;
        const r0 = r + 11, r1 = r + (major ? 22 : 16);
        cv.line(cx + r0 * Math.cos(a), cy + r0 * Math.sin(a),
            cx + r1 * Math.cos(a), cy + r1 * Math.sin(a), major ? 2.5 : 1.5,
            alpha(C.cyanSoft, major ? 0.85 : 0.38));
    }
    if (frac !== null && frac !== undefined && frac > 0) {
        const f = Math.min(1, frac);
        const seg = (w, c0, c1, a, rr) => {
            const rad = rr || r;
            cv.arc(cx, cy, Math.max(0, rad - w / 2), rad + w / 2, -90, -90 + 180 * f,
                alpha(c1, a), { ramp: [alpha(c0, a), alpha(c1, a)], rampFrom: -90, rampTo: 90 });
        };
        seg(20, C.mDark, accent, 0.16);                                    // outer glow
        seg(12, C.blue, accent, 0.38);                                     // mid glow
        seg(7, C.blue, mixHex(accent, '#ffffff', 0.55), 1);                // gradient core
        seg(2, '#ffffff', '#ffffff', 0.75, r - 2.5);                       // top highlight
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
    const n = 21;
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
    for (let i = 0; i <= 25; i++) {
        const a = A0 + i / 25 * Math.PI, major = i % 5 === 0;
        cv.line(cx + (rx + 8) * Math.cos(a), cy + (ry + 6) * Math.sin(a),
            cx + (rx + (major ? 17 : 13)) * Math.cos(a),
            cy + (ry + (major ? 13 : 10)) * Math.sin(a), major ? 2 : 1.2,
            alpha(C.cyanSoft, major ? 0.75 : 0.32));
    }
    cv.polyline(pts(A0, A1, 28), 7, alpha('#123a56', 0.85));
    cv.polyline(pts(A0, A1, 28), 3, alpha('#1d5a80', 0.55));
    if (frac !== null && frac !== undefined && frac > 0) {
        const f = Math.min(1, frac), segs = 16;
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
 * the index in the left-to-right tab list (faults 0 ... drift 6). */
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
    uiNum(cv, 158, 39, modelLabel(s), 25, UI.white);
    cv.line(238, 13, 238, 41, 1, alpha(UI.blue, 0.55));
    if (s.data && s.data.demo) uiNum(cv, 305, 37, 'DEMO', 19, UI.cyan);
    uiNum(cv, 1392, 40, 'M POWER IL S58', 35, UI.white);
    uiStripes(cv, 1526, 15);
    cv.line(0, 54, W, 54, 1, alpha(UI.cyan, 0.42));
    const tab = W / 7;
    ['סריקת תקלות', 'גילוי', 'יומן שיאים', 'דיינו', 'שעונים', 'לאנץ׳', 'דריפט'].forEach((t, i) => {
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
    // 0.29.0: native arc op instead of a 120-point polyline per arc
    const arc = (t, col, w) =>
        cv.arc(x, 286, 128 - w / 2, 128 + w / 2, -90, -90 + 180 * t, col);
    arc(1, '#143650', 7);
    if (v !== null && v !== undefined && isFinite(v) && frac !== null && frac !== undefined && isFinite(frac)) {
        const f = Math.min(1, Math.max(0, frac));
        arc(f, alpha(UI.cyan, 0.25), 13);
        arc(f, UI.cyan, 7);
        const e = pt(128, f);
        cv.circle(e[0], e[1], 9, alpha(UI.cyan, 0.35));
        cv.circle(e[0], e[1], 4, '#ffffff');
    }
    for (let j = 0; j <= 24; j++) {
        const a = pt(136, j / 24), b = pt(j % 4 ? 141 : 148, j / 24);
        cv.line(a[0], a[1], b[0], b[1], j % 4 ? 1 : 2, j % 4 ? '#2882A3' : '#9EE8FF');
    }
    uiValue(cv, x, 277, v, digits, unit, 76, 32, UI.cyan, lv);
    cv.line(x - 167, 303, x + 167, 303, 1, alpha(UI.blue, 0.72));
    uiHe(cv, x, 343, caption, 26);
    uiValue(cv, x, 411, v2, digits2, unit2, 81, 34, UI.cyan, lv2);
    cv.line(x - 151, 476, x + 151, 476, 1, alpha(UI.cyan, 0.38));
    if (history && history.length) {
        history.slice(-50).filter((h, k) => k % 2 === 0).reverse().forEach((h, k) => {
            if (isFinite(h)) {
                const hh = 2 + 36 * Math.min(1, Math.max(0, h));
                cv.fillRect(x + 145 - 12 * k, 474 - hh, 8, hh, UI.cyan);
            }
        });
    }
}
function drawGauges(cv, s) {
    if (s.gaugesSub === 'misfires' || s.misfirePage) { drawMisfirePage(cv, s); return; }
    if (s.gaugesSub === 'live' || s.livePage) { drawLive(cv, s); return; }
    if (s.gaugesSub === 'selection') { drawSelection(cv, s); return; }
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
    uiNum(cv, 158, 39, modelLabel(s), 25, UI.white);
    cv.line(238, 13, 238, 41, 1, alpha(UI.blue, 0.55));
    if (s.data && s.data.demo) uiNum(cv, 305, 37, 'DEMO', 19, UI.cyan);
    uiNum(cv, 1392, 40, 'M POWER IL S58', 35, UI.white);
    uiStripes(cv, 1526, 15);
    cv.line(0, 54, W, 54, 1, alpha(UI.cyan, 0.42));
    const tabs = ['סריקת תקלות', 'גילוי', 'יומן שיאים', 'דיינו', 'שעונים', 'לאנץ׳', 'דריפט'], tab = W / 7;
    tabs.forEach((t, i) => {
        if (i) cv.line(i * tab, 65, i * tab, 88, 1, alpha(UI.blue, 0.52));
        uiHe(cv, (i + 0.5) * tab, 85, t, 24, i === 4 ? UI.white : UI.dim);
    });
    cv.line(0, 98, W, 98, 1, alpha(UI.cyan, 0.45));
    cv.line(942, 97, 1115, 97, 4, UI.cyan);
    [392, 1208].forEach((x) => cv.line(x, 111, x, 507, 1, alpha(UI.cyan, 0.47)));
    for (let i = -10; i <= 10; i++) cv.line(800 + i * 20, 239, 800 + i * 40, 427, 1, alpha('#116BBF', 0.15));
    for (let i = 0; i < 10; i++) cv.line(412, 241 + i * i * 2.2, 1188, 241 + i * i * 2.2, 1, alpha('#147ACA', 0.14));
    if (!drawRingImage(cv, 452, 194, 696, 232)) drawDriftCar3D(cv, 800, 310, 24, 0, 0, 1.24);
    cv.line(800, 112, 800, 202, 1.5, alpha(UI.cyan, 0.66));
    // 0.24.0 selectable signals per gauge slot (tap cycles, saved)
    const slots = normalizeGaugeSlots(s.settings && s.settings.gaugeSlots)
        .map((key) => {
            if (!key) return { m: { label: 'ריק', digits: 0, unit: '', lo: 0, hi: 1 },
                v: null, lv: 'missing', frac: null };
            const m = gaugeSignal(key), raw = g[key];
            const cvt = convUnit(raw, m.unit, m.digits, s.settings);
            return { m: { label: m.label, digits: cvt.digits, unit: cvt.unit },
                v: cvt.v, lv: lv[key],
                frac: isFinite(raw) ? Math.max(0, Math.min(1, (raw - m.lo) / (m.hi - m.lo))) : null };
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
    [{ id: 'selection', label: 'בחירת מדדים', x: 404, col: '#49F6B2' },
     { id: 'live', label: 'לייב דאטה', x: 672, col: UI.cyan },
     { id: 'misfires', label: 'מיספיירים', x: 940, col: UI.blue }].forEach((b, i) => {
        cv.roundRect(b.x, 430, 256, 76, 10, '#03162A');
        cv.strokeRoundRect(b.x, 430, 256, 76, 10, 3, b.col);
        icon(b.x + 27, 468, [[6, -9], [-3, 0], [6, 9]], b.col, 4);
        uiHe(cv, b.x + 138, 464, b.label, 24);
        uiHe(cv, b.x + 128, 491, 'לחץ לפתיחה', 18, b.col);
        if (b.id === 'misfires') {
            uiNum(cv, b.x + 218, 464, 'S58', 24, UI.white);
        } else if (b.id === 'live') {
            icon(b.x + 202, 468, [[0, 0], [9, 0], [15, -15], [22, 13], [28, -4], [32, 0], [40, 0]], b.col, 3);
        } else {
            cv.strokeRoundRect(b.x + 206, 450, 30, 30, 6, 2.5, b.col);
            icon(b.x + 212, 466, [[0, 0], [6, 7], [16, -8]], b.col, 3.5);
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
        x: 1552 - (i + 1) * 118 - i * 8, y: 168, w: 118, h: 40,
    }));
    return {
        chips,
        back: { x: 24, y: 112, w: 260, h: 48 },
        freeze: { x: 24, y: 168, w: 110, h: 40 },
        reset: { x: 142, y: 168, w: 176, h: 40 },
        prev: { x: 326, y: 168, w: 70, h: 40 },
        next: { x: 404, y: 168, w: 70, h: 40 },
    };
}
function liveButton(cv, r, text, accent, active) {
    cv.roundRect(r.x, r.y, r.w, r.h, 10, active ? '#0A2A3F' : '#07111D');
    cv.strokeRoundRect(r.x, r.y, r.w, r.h, 10, active ? 2.5 : 1.6,
        active ? accent : alpha(accent, 0.55));
    uiHe(cv, r.x + r.w / 2, r.y + r.h / 2 + 8, text, 20,
        active ? UI.white : '#CDD8E5');
}
/* Live Data (0.26.0 owner 07-Live): dark cards, 3 columns x 5, value +
 * label + mini bar graph from the row's real rolling history (logic
 * LiveData.hist). Groups/freeze/min-max/paging kept from 0.11.0.
 * Missing = dash, never invented. */
function drawLive(cv, s) {
    const live = s.live || { rows: [], frozen: false };
    const ui = s.liveUi || { group: 'all', page: 0 };
    const group = ui.group || 'all';
    const filtered = liveRowsForGroup(live.rows || [], group);
    const pg = livePage(filtered, ui.page || 0);
    const rects = liveRects();
    uiChrome(cv, s, 4);
    subTitle(cv, 'לייב דאטה', 'קריאה בלבד · ' + (live.frozen ? 'מוקפא' : 'חי'));
    backButton(cv, rects.back, 'חזרה לשעונים');
    rects.chips.forEach((chip) => {
        liveButton(cv, chip, chip.name,
            chip.key === 'all' ? UI.gold : LIVE_GROUP_COL[chip.key],
            group === chip.key);
    });
    liveButton(cv, rects.freeze, live.frozen ? 'המשך' : 'הקפא',
        live.frozen ? UI.gold : UI.cyan, !!live.frozen);
    liveButton(cv, rects.reset, 'איפוס מינ׳/מקס׳', '#B78CFF', false);
    liveButton(cv, rects.prev, 'הקודם', UI.cyan, false);
    liveButton(cv, rects.next, 'הבא', UI.cyan, false);
    uiHe(cv, 560, 196, 'עמוד ' + (pg.page + 1) + ' / ' + pg.pages, 20, '#A7C1D7');
    if (!pg.rows.length)
        uiHe(cv, W / 2, 360, 'אין נתונים', 40, '#A7C1D7');
    pg.rows.forEach((r, i) => {
        const col = i % 3, row = Math.floor(i / 3);
        const x = 24 + (2 - col) * 505, y = 216 + row * 56, w = 493, h = 50;
        const missing = r.value === null || r.value === undefined;
        cv.roundRect(x, y, w, h, 10, '#07111D');
        cv.roundRect(x + 1, y + 1, w - 2, 20, 9, alpha('#12304A', 0.35));
        cv.strokeRoundRect(x, y, w, h, 10, 1.2, alpha(UI.cyan, 0.28));
        uiHe(cv, x + w - 16, y + 23, r.name, 21, UI.white, 'right');
        const cvt = convUnit(r.value, r.unit, r.digits, s.settings);
        const valTxt = missing ? '–'
            : r.key === 'gear'
                ? (r.value === 0 ? 'N/P' : r.value < 0 ? 'R' : fmt(r.value, 0))
                : fmt(cvt.v, cvt.digits) + (cvt.unit ? ' ' + cvt.unit : '');
        if (hasHebrew(valTxt)) {
            cv.text(visual(valTxt), x + 16, y + 35, 28,
                missing ? '#6f819c' : UI.white, { align: 'left', font: 'bold' });
        } else {
            uiNum(cv, x + 16, y + 35, valTxt, valTxt.length > 9 ? 26 : 32,
                missing ? '#6f819c' : UI.white, 'left');
        }
        // mini graph: real rolling history, normalised to its own range
        const hist = (r.history || []).filter((v) => isFinite(v));
        const gx = x + 196, gw = 104, gy = y + 40;
        if (hist.length >= 2) {
            let lo = Math.min.apply(null, hist), hi = Math.max.apply(null, hist);
            if (hi - lo < 1e-9) { lo -= 0.5; hi += 0.5; }
            hist.slice(-24).forEach((v, k, arr) => {
                const bh = 3 + 21 * (v - lo) / (hi - lo);
                cv.fillRect(gx + k * (gw / 24), gy - bh, gw / 24 - 1.5, bh,
                    alpha(UI.cyan, 0.45 + 0.55 * (k + 1) / arr.length));
            });
        } else {
            for (let k = 0; k < 12; k++)
                cv.fillRect(gx + k * (gw / 12), gy - 3, gw / 12 - 2, 3, '#22384F');
        }
        const minC = convUnit(r.min, r.unit, r.digits, s.settings);
        const maxC = convUnit(r.max, r.unit, r.digits, s.settings);
        uiHe(cv, x + w - 16, y + 44, missing ? 'מינ׳ – · מקס׳ –'
            : 'מינ׳ ' + fmt(minC.v, minC.digits) + ' · מקס׳ ' + fmt(maxC.v, maxC.digits),
            14, '#7E97B0', 'right');
        const ageTxt = missing ? r.note
            : r.age === null || r.age === undefined ? r.note
            : r.note + ' · ' + (r.age < 1.5 ? 'עכשיו' : Math.round(r.age) + ' שנ׳');
        const ageCol = !missing && r.age > 15 ? '#FF617A'
            : !missing && r.age > 6 ? UI.gold : '#7E97B0';
        cv.text(visual(ageTxt), x + 16, y + 47, 13, ageCol,
            { align: 'left', font: 'label' });
    });
}

/* בחירת מדדים (0.26.0 owner 09-Selection): 12 metrics with checkboxes,
 * selected = the up-to-6 gauge slots. Tap adds (first empty slot) or
 * removes; saved in settings via toggleGaugeSignal (logic.js). */
function selectionRects() {
    return {
        back: { x: 24, y: 112, w: 300, h: 48 },
        cards: GAUGE_SIGNALS.map((g, i) => ({
            key: g.key,
            x: 35 + (3 - (i % 4)) * 386, y: 176 + Math.floor(i / 4) * 90,
            w: 372, h: 76,
        })),
    };
}
function drawSelection(cv, s) {
    const slots = normalizeGaugeSlots(s.settings && s.settings.gaugeSlots);
    const selected = slots.filter((k) => k);
    uiChrome(cv, s, 4);
    subTitle(cv, 'בחירת מדדים', 'תצוגת שעונים');
    backButton(cv, selectionRects().back, 'חזרה לשעונים');
    selectionRects().cards.forEach((r, i) => {
        const on = selected.indexOf(r.key) >= 0;
        cv.roundRect(r.x, r.y, r.w, r.h, 12, on ? '#0A2A3F' : '#07111D');
        cv.strokeRoundRect(r.x, r.y, r.w, r.h, 12, on ? 2.2 : 1.4,
            on ? UI.cyan : alpha(UI.cyan, 0.35));
        const bx = r.x + r.w - 58, by = r.y + 22;
        cv.roundRect(bx, by, 32, 32, 7, on ? UI.cyan : '#07111D');
        cv.strokeRoundRect(bx, by, 32, 32, 7, 2, on ? UI.cyan : '#5F7D99');
        if (on) cv.polyline([[bx + 7, by + 17], [bx + 14, by + 24], [bx + 26, by + 9]],
            4, '#03162A');
        uiHe(cv, r.x + r.w / 2 - 24, r.y + 48, GAUGE_SIGNALS[i].label, 26,
            on ? UI.white : '#CDD8E5');
    });
    uiHe(cv, 1576, 492, 'מדדים שנבחרו', 24, UI.cyan, 'right');
    uiNum(cv, 1330, 494, selected.length + ' / 12', 32, UI.white, 'right');
    uiHe(cv, 24, 490, selected.length >= 6
        ? 'השעונים מלאים · הסר מדד כדי להוסיף אחר'
        : 'לחץ על מדד להוספה או הסרה · עד 6 בשעונים', 19, '#A7C1D7', 'left');
}

/* App settings (הגדרות, 0.12.0): sub-page inside יומן (tap הגדרות in the
 * diary bottom strip), Hebrew RTL steppers, saved persistently by
 * main.js. Model cycles and loads that model's approximate factory
 * defaults; weight/power/redline step, drive toggles. Derived total
 * mass + hp/tonne in the title row; איפוס לברירת מחדל resets. */
const SETTING_ROWS = [
    ['model', 'דגם'], ['drive', 'הנעה'],
    ['speedUnit', 'יחידות מהירות'], ['pressureUnit', 'יחידות לחץ'],
    ['tempUnit', 'יחידות טמפרטורה'], ['language', 'שפת ממשק'],
    ['weightKg', 'משקל רכב'], ['driverFuelKg', 'נהג + דלק'],
    ['powerHp', 'הספק'], ['redline', 'קו אדום'],
];
function settingsRects() {
    const rows = SETTING_ROWS.map((r, i) => {
        // RTL grid: first card top-right, 2 columns x 5 rows
        const x = 48 + (1 - (i % 2)) * 776, y = 158 + Math.floor(i / 2) * 65;
        return {
            key: r[0], x, y, w: 728, h: 58,
            minus: { x: x + 10, y: y + 8, w: 54, h: 42 },
            plus: { x: x + 72, y: y + 8, w: 54, h: 42 },
        };
    });
    return {
        rows,
        back: { x: 24, y: 112, w: 300, h: 48 },
        reset: { x: 336, y: 112, w: 250, h: 48 },
        open: { x: 24, y: 440, w: 340, h: 58 },   // diary bottom strip (left)
    };
}
function settingValueText(key, st) {
    if (key === 'model') return modelLabel({ settings: st });
    if (key === 'weightKg') return fmtThousands(st.weightKg) + ' ק״ג';
    if (key === 'driverFuelKg') return fmtThousands(st.driverFuelKg) + ' ק״ג';
    if (key === 'powerHp') return fmtThousands(st.powerHp) + ' כ״ס';
    if (key === 'redline') return fmtThousands(st.redline) + ' סל״ד';
    if (key === 'drive') return st.driveHe || (st.drive === 'awd' ? '4WD' : 'אחורית');
    if (key === 'speedUnit') return st.speedUnit === 'mph' ? 'mph' : 'km/h';
    if (key === 'pressureUnit') return st.pressureUnit === 'psi' ? 'psi' : 'bar';
    if (key === 'tempUnit') return st.tempUnit === 'f' ? '°F' : '°C';
    if (key === 'language') return 'עברית';
    return '--';
}
function stepperButton(cv, r, glyph, accent) {
    cv.roundRect(r.x, r.y, r.w, r.h, 10, '#0A1B2E');
    cv.strokeRoundRect(r.x, r.y, r.w, r.h, 10, 2, alpha(accent, 0.8));
    uiNum(cv, r.x + r.w / 2, r.y + 33, glyph, 32, UI.white);
}
/* הגדרות יומן / פרופיל רכב (0.26.0 owner 11-Profile): profile cards
 * (model/drive/units/language) plus the existing weight/driver+fuel/
 * power/redline steppers - nothing removed, all saved in the app. */
function drawSettings(cv, s) {
    const st = s.settings || {};
    const rects = settingsRects();
    uiChrome(cv, s, 2);
    subTitle(cv, 'הגדרות יומן שיאים', 'פרופיל רכב');
    backButton(cv, rects.back, 'חזרה ליומן שיאים');
    cv.roundRect(rects.reset.x, rects.reset.y, rects.reset.w, rects.reset.h, 10, '#1A0E16');
    cv.strokeRoundRect(rects.reset.x, rects.reset.y, rects.reset.w, rects.reset.h, 10, 1.8,
        alpha('#FF617A', 0.8));
    uiHe(cv, rects.reset.x + rects.reset.w / 2, rects.reset.y + 33,
        'איפוס לברירת מחדל', 22, UI.white);
    uiHe(cv, 800, 140, 'משקל כולל ' + fmtThousands(st.totalMassKg || 0) + ' ק״ג · ' +
        fmtThousands(st.powerPerTonne || 0) + ' כ״ס לטון', 20, UI.gold);
    rects.rows.forEach((r, i) => {
        const accent = UI.cyan;
        cv.roundRect(r.x, r.y, r.w, r.h, 12, '#07111D');
        cv.roundRect(r.x + 1, r.y + 1, r.w - 2, 22, 11, alpha('#12304A', 0.35));
        cv.strokeRoundRect(r.x, r.y, r.w, r.h, 12, 1.3, alpha(accent, 0.35));
        uiHe(cv, r.x + r.w - 24, r.y + 38, SETTING_ROWS[i][1], 24, UI.white, 'right');
        const txt = settingValueText(r.key, st);
        const m = txt.match(/^([\d, ]+?)\s+([^\d].*)$/);
        if (m) {
            uiNum(cv, r.x + 300, r.y + 42, m[1], 38, accent, 'right');
            uiHe(cv, r.x + 312, r.y + 38, m[2], 20, accent, 'left');
        } else if (/^[\x00-\x7F°]+$/.test(txt)) {
            uiNum(cv, r.x + 250, r.y + 42, txt, 38, accent);
        } else {
            uiHe(cv, r.x + 250, r.y + 40, txt, 30, accent);
        }
        if (r.key !== 'language') {
            stepperButton(cv, r.minus, '-', accent);
            stepperButton(cv, r.plus, '+', accent);
        }
    });
    uiHe(cv, 1576, 508, 'הגדרות נשמרות באפליקציה · שום דבר לא נכתב לרכב', 17, '#A7C1D7', 'right');
}

/* יומן (0.26.0 owner 04-Journal): 8 personal-record cards, 4x2, with
 * the session figure beside each all-time record; profile strip below
 * with the settings button at the left. */

/* Dyno (0.40.0, owner reference photo 2026-12-31): left card live torque
 * (red) OVER live hp (blue), big centre graph hp+torque vs yellow rpm,
 * right card peak power (blue) over peak torque (red), and שמירה /
 * השוואה buttons below the graph. שמירה saves the current run (curve +
 * peaks, persisted) and clears the live curve; השוואה overlays the saved
 * run dashed on the graph. Estimate only - labelled משוער. */
function dynoRects() {
    return {
        save: { x: 352, y: 452, w: 440, h: 54 },
        compare: { x: 808, y: 452, w: 440, h: 54 },
    };
}
function drawDyno(cv, s) {
    uiChrome(cv, s, 3); // דיינו, between שעונים (4) and יומן שיאים (2) from left
    const d = s.dyno || {}, data = s.data || {};
    const all = (s.diary && s.diary.allTime) || {};
    const saved = d.savedRun || all.dynoSavedRun || null;
    const peakHp = Math.max(d.peakHp || 0, all.bestDynoHp || 0);
    const peakHpRpm = (d.peakHp || 0) >= (all.bestDynoHp || 0) ? d.peakHpRpm : all.bestDynoHpRpm;
    const peakTq = Math.max(d.peakTorqueKgm || 0, all.bestDynoTorqueKgm || 0);
    const peakTqRpm = (d.peakTorqueKgm || 0) >= (all.bestDynoTorqueKgm || 0) ? d.peakTorqueRpm : all.bestDynoTorqueRpm;
    const blue = '#1E9BFF', red = '#FF2E3E', yellow = '#FFD21F';
    const card = (x, w, accent) => uiCard(cv, x, 118, w, 322, accent);
    // left: live torque (red) over live hp (blue), speed at the bottom
    card(36, 300, blue);
    uiHe(cv, 186, 148, 'מומנט חי', 29, red);
    uiNum(cv, 186, 214, fmt(d.torqueKgm || 0, 0), 84, red);
    uiHe(cv, 186, 244, 'קג״מ', 27, red);
    cv.line(66, 258, 306, 258, 1.5, alpha(UI.cyan, 0.35));
    uiHe(cv, 186, 284, 'כ״ס חי', 29, blue);
    uiNum(cv, 186, 350, String(Math.round(d.hp || 0)), 84, blue);
    uiHe(cv, 186, 380, 'כ״ס', 27, blue);
    cv.line(66, 394, 306, 394, 1.5, alpha(UI.cyan, 0.35));
    uiNum(cv, 186, 424, fmt(data.speed, 0) + ' km/h', 26, UI.white);
    // centre: big graph, blue hp (left axis) / red torque (right axis)
    card(352, 896, UI.cyan);
    uiHe(cv, 800, 150, 'כ״ס ומומנט מול סל״ד', 30, UI.white);
    const gx = 472, gy = 172, gw = 656, gh = 218;
    const maxHp = Math.max(1000, Math.ceil((peakHp || 0) / 100) * 100);
    const maxTq = Math.max(150, Math.ceil((peakTq || 0) / 15) * 15);
    for (let i = 0; i <= 10; i++) {
        const y = gy + gh - i * gh / 10;
        cv.line(gx, y, gx + gw, y, 1, alpha(UI.blue, i === 0 ? 0.55 : 0.20));
        uiNum(cv, gx - 14, y + 7, String(Math.round(maxHp * i / 10)), 20, blue, 'right');
        uiNum(cv, gx + gw + 14, y + 7, String(Math.round(maxTq * i / 10)), 20, red, 'left');
    }
    cv.line(gx, gy, gx, gy + gh, 1.5, alpha(UI.white, 0.45));
    cv.line(gx + gw, gy, gx + gw, gy + gh, 1.5, alpha(UI.white, 0.45));
    [2000, 3000, 4000, 5000, 6000, 7200].forEach((r) => {
        const x = gx + gw * (r - 2000) / 5200;
        uiNum(cv, x, gy + gh + 30, String(r), 21, yellow);
    });
    uiHe(cv, 800, gy + gh + 30, 'סל״ד', 21, yellow);
    const pts = (curve, key, max) => (curve || [])
        .filter((c) => c.rpm >= 2000 && c.rpm <= 7400)
        .map((c) => [gx + gw * (Math.min(c.rpm, 7200) - 2000) / 5200,
            gy + gh - gh * Math.max(0, Math.min(1, (c[key] || 0) / max))]);
    const dashed = (points, col) => {
        for (let i = 1; i < points.length; i++) {
            const a = points[i - 1], b = points[i];
            const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
            for (let t = 0; t < len; t += 18) {
                const t2 = Math.min(len, t + 10);
                cv.line(a[0] + (b[0] - a[0]) * t / len, a[1] + (b[1] - a[1]) * t / len,
                    a[0] + (b[0] - a[0]) * t2 / len, a[1] + (b[1] - a[1]) * t2 / len,
                    3, alpha(col, 0.75));
            }
        }
    };
    const marker = (curve, key, max, col) => {
        const list = (curve || []).filter((c) => c.rpm >= 2000 && c.rpm <= 7400);
        if (!list.length) return;
        let best = list[0];
        list.forEach((c) => { if ((c[key] || 0) > (best[key] || 0)) best = c; });
        const x = gx + gw * (Math.min(best.rpm, 7200) - 2000) / 5200;
        const y = gy + gh - gh * Math.max(0, Math.min(1, (best[key] || 0) / max));
        cv.circle(x, y, 8, UI.white);
        cv.circle(x, y, 5, col);
    };
    // saved run first (dashed), current run solid over it
    if (d.compareOn && saved && saved.curve && saved.curve.length > 1) {
        dashed(pts(saved.curve, 'torqueKgm', maxTq), red);
        dashed(pts(saved.curve, 'hp', maxHp), blue);
    }
    const curve = (d.curve || []).filter((c) => c.rpm >= 2000 && c.rpm <= 7400);
    if (curve.length > 1) {
        cv.polyline(pts(curve, 'torqueKgm', maxTq), 6, alpha(red, 0.30));
        cv.polyline(pts(curve, 'torqueKgm', maxTq), 4, red);
        cv.polyline(pts(curve, 'hp', maxHp), 6, alpha(blue, 0.30));
        cv.polyline(pts(curve, 'hp', maxHp), 4, blue);
        marker(curve, 'hp', maxHp, blue);
        marker(curve, 'torqueKgm', maxTq, red);
    } else if (!(d.compareOn && saved)) {
        uiHe(cv, 800, 292, 'לחץ פול גז להתחלת מדידה', 28, UI.dim);
    }
    // right: peak power (blue) over peak torque (red), rpm yellow
    card(1264, 300, blue);
    uiHe(cv, 1414, 148, 'שיא הספק', 29, UI.white);
    uiNum(cv, 1414, 218, String(Math.round(peakHp || 0)), 86, blue);
    uiHe(cv, 1414, 248, 'כ״ס', 27, blue);
    uiHe(cv, 1496, 274, 'סל״ד', 22, yellow, 'right');
    uiNum(cv, 1442, 274, fmt(peakHpRpm, 0), 25, yellow, 'right');
    cv.line(1294, 288, 1534, 288, 1.5, alpha(UI.cyan, 0.35));
    uiHe(cv, 1414, 314, 'שיא מומנט', 29, UI.white);
    uiNum(cv, 1414, 382, fmt(peakTq, 0), 80, red);
    uiHe(cv, 1414, 408, 'קג״מ', 26, red);
    uiHe(cv, 1496, 432, 'סל״ד', 21, yellow, 'right');
    uiNum(cv, 1442, 432, fmt(peakTqRpm, 0), 24, yellow, 'right');
    // bottom: שמירה (filled blue) + השוואה (outline, lit when active)
    const rects = dynoRects();
    const save = rects.save, cmp = rects.compare;
    cv.roundRect(save.x, save.y, save.w, save.h, 12, d.canSave ? '#1E9BFF' : '#155E8A');
    // floppy icon
    const fx = save.x + save.w / 2 + 92, fy = save.y + 14;
    cv.strokeRoundRect(fx, fy, 26, 26, 3, 2.5, UI.white);
    cv.fillRect(fx + 5, fy, 13, 9, UI.white);
    cv.fillRect(fx + 5, fy + 16, 16, 10, alpha(UI.white, 0.85));
    uiHe(cv, save.x + save.w / 2 - 18, save.y + 38, 'שמירה', 30, UI.white);
    const cmpOn = !!d.compareOn;
    cv.roundRect(cmp.x, cmp.y, cmp.w, cmp.h, 12, cmpOn ? '#0B3A5C' : '#07111D');
    cv.strokeRoundRect(cmp.x, cmp.y, cmp.w, cmp.h, 12, 2, cmpOn ? UI.cyan : alpha(UI.white, 0.65));
    // bar-chart icon
    const bx = cmp.x + cmp.w / 2 + 92, by = cmp.y + 38;
    [10, 18, 26].forEach((h, i) => cv.fillRect(bx + i * 11, by - h, 7, h, UI.white));
    uiHe(cv, cmp.x + cmp.w / 2 - 18, cmp.y + 38, 'השוואה', 30, UI.white);
    // status pill under the live card: demo / estimate / action feedback
    const ui = s.dynoUi || {};
    const note = ui.message || (data.demo ? 'הדגמה' : 'משוער');
    const noteW = Math.max(92, note.length * 15 + 28);
    cv.strokeRoundRect(36, 462, noteW, 36, 8, 1.5, alpha(UI.white, 0.55));
    uiHe(cv, 36 + noteW / 2, 488, note, 20, UI.white);
    if (saved && !ui.message) {
        uiHe(cv, 1414, 488, cmpOn ? 'ריצה קודמת בגרף' : 'יש ריצה שמורה', 21,
            cmpOn ? UI.cyan : UI.dim);
    }
}

function drawDiary(cv, s) {
    if (s.diarySub === 'settings' || s.settingsPage) { drawSettings(cv, s); return; }
    const a = (s.diary && s.diary.allTime) || {}, ses = (s.diary && s.diary.session) || {};
    const st = s.settings || {};
    uiChrome(cv, s, 2);
    const pink = '#FF47C8';
    uiTrophy(cv, 1546, 128, 17, UI.gold);
    uiHe(cv, 1508, 140, 'שיאים אישיים', 32, UI.white, 'right');
    uiHe(cv, 24, 140, (s.data && s.data.demo ? 'נתוני הדגמה · ' : '') +
        modelLabel({ settings: st }), 20, '#83CBFF', 'left');
    const speedC = convUnit(a.maxSpeed, 'קמ״ש', 0, st);
    const speedSes = convUnit(ses.maxSpeed, 'קמ״ש', 0, st);
    const cards = [
        { title: '0–100 קמ״ש', value: fmtTime(a.best0100), unit: 'שניות',
          prev: fmtTime(ses.best0100), accent: pink },
        { title: '100–200 קמ״ש', value: fmtTime(a.best100200), unit: 'שניות',
          prev: fmtTime(ses.best100200), accent: UI.cyan },
        { title: 'שיא דריפט', value: fmtThousands(a.bestDriftScore || 0), unit: 'נקודות',
          prev: fmtThousands(ses.bestDriftScore || 0), accent: UI.gold },
        { title: 'דירוג דריפט', value: (a.bestDriftStars || 0) + ' / 5', unit: 'כוכבים',
          prev: (ses.bestDriftStars || 0) + ' / 5', accent: UI.gold },
        { title: 'מהירות מרבית', value: fmt(speedC.v, 0), unit: speedC.unit,
          prev: fmt(speedSes.v, 0), accent: UI.cyan },
        { title: 'תאוצה צידית', value: fmt(a.maxGLat, 2), unit: 'g',
          prev: fmt(ses.maxGLat, 2), accent: '#83CBFF' },
        { title: 'תאוצה אורכית', value: fmt(a.maxGLong, 2), unit: 'g',
          prev: fmt(ses.maxGLong, 2), accent: '#83CBFF' },
        { title: 'סל״ד מרבי', value: fmtThousands(a.maxRpm || 0), unit: 'סל״ד',
          prev: fmtThousands(ses.maxRpm || 0), accent: pink },
    ];
    cards.forEach((c, i) => {
        const x = 24 + (3 - (i % 4)) * 393, y = i < 4 ? 154 : 298, w = 381, h = 132;
        uiCard(cv, x, y, w, h, c.accent);
        uiTrophy(cv, x + 40, y + 36, 15, c.accent);
        uiHe(cv, x + w - 20, y + 40, c.title, 25, UI.white, 'right');
        uiNum(cv, x + 150, y + 104, c.value, c.value.length > 6 ? 52 : 62,
            c.accent, 'right');
        uiHe(cv, x + 162, y + 98, c.unit, 19, '#A7C1D7', 'left');
        cv.line(x + w - 104, y + 58, x + w - 104, y + 112, 1, alpha(UI.cyan, 0.35));
        uiHe(cv, x + w - 20, y + 78, 'נסיעה', 17, '#A7C1D7', 'right');
        uiNum(cv, x + w - 20, y + 108, c.prev, 26, UI.white, 'right');
    });
    // profile strip + settings button (left, per owner screen)
    cv.roundRect(24, 440, 1552, 58, 12, '#07111D');
    cv.strokeRoundRect(24, 440, 1552, 58, 12, 1.3, alpha(UI.cyan, 0.35));
    const open = settingsRects().open;
    cv.roundRect(open.x, open.y, open.w, open.h, 12, '#03162A');
    cv.strokeRoundRect(open.x, open.y, open.w, open.h, 12, 2, UI.cyan);
    cv.polyline([[open.x + 34, open.y + 20], [open.x + 22, open.y + 29],
        [open.x + 34, open.y + 38]], 3.5, UI.cyan);
    uiHe(cv, open.x + open.w / 2 + 14, open.y + 38, 'הגדרות', 26, UI.white);
    uiHe(cv, 1556, 477, 'פרופיל רכב', 21, '#A7C1D7', 'right');
    uiNum(cv, 1396, 477, modelLabel({ settings: st }),
        26, UI.white, 'right');
    uiHe(cv, 1150, 477, 'שיא דיינו כ״ס', 21, '#1E9BFF', 'right');
    uiNum(cv, 1010, 477, fmt(a.bestDynoHp || 0, 0) + ' hp', 26, '#1E9BFF', 'right');
    uiHe(cv, 800, 477, 'הנעה', 21, '#A7C1D7', 'right');
    uiHe(cv, 700, 477, st.driveHe || '--', 24, UI.cyan, 'right');
    uiHe(cv, 560, 477, fmtThousands(st.totalMassKg || 0) + ' ק״ג · ' +
        fmtThousands(st.powerHp || 0) + ' כ״ס', 20, UI.gold, 'right');
}

/* Signal Discovery (0.25.0 redesign): parked read-only scan, same owner
 * chrome/cards as faults. Left summary (counts + progress + start/stop),
 * right readable result rows: found / partial / missing / pending.
 * Discovery wires nothing and writes nothing to the car. */
const DISC_STATUS = {
    found: ['נמצא', '#49F6B2'], partial: ['חלקי', '#FFC12C'],
    missing: ['לא זמין', '#FF617A'], pending: ['ממתין', '#A7C1D7'],
};
function discoveryRects() {
    return { button: { x: 640, y: 424, w: 320, h: 56 } };
}
/* גילוי אותות (0.26.0 owner 05/10): front car in a scan frame at the
 * centre, engine/temperature list right, pressures/ignition list left,
 * percent + checked count + progress, rescan button. Same read-only
 * rows/statuses as before; discovery wires and writes nothing. */
function drawDiscovery(cv, s) {
    const d = s.discovery || { phase: 'idle', progress: 0, step: '', rows: [], code: '' };
    const running = d.phase === 'running';
    const rows = d.rows && d.rows.length ? d.rows : [];
    const byKey = {};
    rows.forEach((r) => { byKey[r.key] = r; });
    const checked = rows.filter((r) => r.status && r.status !== 'pending').length;
    const frac = Math.max(0, Math.min(1, d.progress || 0));
    uiChrome(cv, s, 1);
    const done = d.phase === 'done';
    uiHe(cv, 800, 128, done ? 'הסריקה הושלמה' : 'גילוי אותות', 32,
        done ? '#49F6B2' : UI.white);
    const statusTxt = d.phase === 'refused' ? 'עצור את הרכב כדי לסרוק'
        : d.phase === 'confirm' ? 'אין אות מהירות · לחץ שוב לאישור שהרכב חונה'
        : running ? (d.step || 'סורק…')
        : done ? (s.data && s.data.demo ? 'תוצאות הדגמה' : 'צלם ושלח את התוצאות')
        : d.phase === 'stopped' ? (d.step || 'הסריקה נעצרה')
        : 'סריקה בחניה בלבד · מנוע דולק';
    uiHe(cv, 800, 154, statusTxt, 19,
        d.phase === 'refused' ? '#FF617A' : running ? UI.gold : '#A7C1D7');
    // centre car + scan frame corners + moving scan line while running
    drawFrontImage(cv, 647, 162, 306, 215);
    const fx = 618, fy = 158, fw = 364, fh = 224, cl = 34;
    [[fx, fy, 1, 1], [fx + fw, fy, -1, 1], [fx, fy + fh, 1, -1], [fx + fw, fy + fh, -1, -1]]
        .forEach((c) => {
            cv.line(c[0], c[1], c[0] + c[2] * cl, c[1], 3.5, UI.cyan);
            cv.line(c[0], c[1], c[0], c[1] + c[3] * cl, 3.5, UI.cyan);
        });
    if (running) {
        const ly = fy + 16 + (Math.sin(Date.now() / 550) * 0.5 + 0.5) * (fh - 32);
        cv.line(fx + 8, ly, fx + fw - 8, ly, 7, alpha(UI.cyan, 0.22));
        cv.line(fx + 8, ly, fx + fw - 8, ly, 2.5, UI.cyan);
    }
    // side lists (existing 12 targets, split by meaning)
    const nameOf = { units: 'יחידות בקרה', timing: 'קידום הצתה', knock: 'תיקון הצתה' };
    const lists = [
        { title: 'מנוע וטמפרטורות', x: 1090, keys: ['units', 'dme', 'chargeAir', 'gearboxTemp', 'misfire1', 'misfire2'] },
        { title: 'לחצים והצתה', x: 24, keys: ['boost', 'fuelRail', 'lambda', 'timing', 'oilPressure', 'knock'] },
    ];
    lists.forEach((list) => {
        uiHe(cv, list.x + 486, 140, list.title, 26, UI.white, 'right');
        list.keys.forEach((key, i) => {
            const r = byKey[key] || { name: key, status: 'pending', detail: '' };
            const st = DISC_STATUS[r.status] || DISC_STATUS.pending;
            const y = 158 + i * 52;
            cv.line(list.x, y + 46, list.x + 486, y + 46, 1, alpha(UI.cyan, 0.18));
            uiHe(cv, list.x + 486, y + 24, nameOf[key] || r.name, 22, UI.white, 'right');
            if (r.detail) cv.text(r.detail, list.x + 486, y + 42, 14, '#7E97B0',
                { align: 'right', font: 'label' });
            uiHe(cv, list.x + 104, y + 28, st[0], 20, st[1], 'right');
            cv.circle(list.x + 22, y + 22, 6, st[1]);
            cv.circle(list.x + 22, y + 22, 11, alpha(st[1], 0.22));
        });
    });
    // progress + rescan/stop button (centre)
    uiHe(cv, 982, 404, 'אותות שנבדקו', 20, '#A7C1D7', 'right');
    uiNum(cv, 838, 406, checked + ' / ' + (rows.length || 12), 28, UI.white, 'right');
    uiNum(cv, 716, 406, Math.round(frac * 100) + '%', 34, UI.cyan, 'right');
    cv.roundRect(620, 414, 360, 9, 4, '#12233D');
    if (frac > 0) cv.roundRect(620 + 360 - Math.max(9, 360 * frac), 414,
        Math.max(9, 360 * frac), 9, 4, UI.cyan);
    const btn = discoveryRects().button;
    cv.roundRect(btn.x, btn.y, btn.w, btn.h, 12, running ? '#2A0E18' : '#03162A');
    cv.strokeRoundRect(btn.x, btn.y, btn.w, btn.h, 12, 2.5,
        alpha(running ? '#FF617A' : UI.cyan, 0.9));
    cv.polyline([[btn.x + 34, btn.y + 19], [btn.x + 22, btn.y + 28],
        [btn.x + 34, btn.y + 37]], 3.5, running ? '#FF617A' : UI.cyan);
    uiHe(cv, btn.x + btn.w / 2 + 14, btn.y + 38,
        running ? 'עצור סריקה' : done ? 'סריקה מחדש' : 'התחל סריקה', 27, UI.white);
    if (d.code) uiNum(cv, 24, 508, d.code, 20, UI.gold, 'left');
    uiHe(cv, 1576, 508, 'קריאה בלבד · לא מחבר אוטומטית', 17, '#A7C1D7', 'right');
}

/* Fault codes (0.23.0): owner M-Judge-Faults.zip spec on 1600x520, same
 * chrome as gauges/drift/launch: bg #02060B, turquoise #09DEFF, gold
 * #FFC12C, Barlow numbers, Hebrew labels. Read-only DTC table (never
 * clears): scan summary left, results table right (code/unit/ECU/raw/
 * status), 4 rows per page with down/up scroll arrows + page indicator
 * + scrollbar when more faults than fit. Counts by display status. */
/* Continuous finger scroll geometry (owner preview faults-scroll.png):
 * each fault list is a viewport the rows slide through with the finger,
 * cut at the top/bottom mid-scroll (masked, since the software canvas
 * has no clip), with a scrollbar thumb by position. Main list, detail
 * card left list and the new-faults window all scroll the same way. */
const FAULT_SCROLL = {
    main: { x: 426, y: 218, w: 1140, h: 231, pitch: 59, rowH: 54 },
    detail: { x: 24, y: 116, w: 430, h: 310, pitch: 80, rowH: 70 },
    new: { x: 326, y: 192, w: 948, h: 186, pitch: 58, rowH: 52 },
};
function faultsRects() {
    return {
        button: { x: 38, y: 399, w: 337, h: 62 },
        scanStop: { x: 640, y: 432, w: 320, h: 56 },
        list: FAULT_SCROLL.main,
        detailList: FAULT_SCROLL.detail,
        back: { x: 24, y: 446, w: 430, h: 56 },
        // new-faults window: permanent reopen button + popup buttons
        newBtn: { x: 38, y: 466, w: 150, h: 38 },
        newView: { x: 840, y: 390, w: 430, h: 54 },
        newClose: { x: 330, y: 390, w: 260, h: 54 },
        newList: FAULT_SCROLL.new,
    };
}
const FAULTS_PER_PAGE = 4;
/* Effective (clamped) scroll offsets for the three fault lists; a saved
 * page number from before continuous scroll still lands in the right
 * place. main.js drags these, view.js draws from them. */
function faultScrolls(f, list, newList) {
    const g = FAULT_SCROLL, n = (list || []).length, nn = (newList || []).length;
    const sel = Math.max(0, Math.min(f.selected || 0, Math.max(0, n - 1)));
    return {
        main: clampFaultScroll(f.scroll !== null && f.scroll !== undefined
            ? f.scroll : (f.page || 0) * FAULTS_PER_PAGE * g.main.pitch,
            n, g.main.pitch, g.main.rowH, g.main.h),
        detail: clampFaultScroll(f.detailScroll !== null && f.detailScroll !== undefined
            ? f.detailScroll : Math.floor(sel / FAULTS_PER_PAGE) * FAULTS_PER_PAGE * g.detail.pitch,
            n, g.detail.pitch, g.detail.rowH, g.detail.h),
        new: clampFaultScroll(f.newScroll || 0, nn, g.new.pitch, g.new.rowH, g.new.h),
    };
}
function faultScrollbar(cv, x, y, h, scroll, count, geom, col) {
    const content = count * geom.pitch - (geom.pitch - geom.rowH);
    const max = content - geom.h;
    if (max <= 0) return;
    cv.roundRect(x, y, 6, h, 3, '#143650');
    const thumbH = Math.max(28, h * geom.h / content);
    cv.roundRect(x, y + (h - thumbH) * (scroll / max), 6, thumbH, 3, col || UI.cyan);
}
/* סריקת תקלות (0.26.0 owner 12-FaultScan): clean progress screen while
 * the read-only scan runs - percent, bar, units checked X/Y, stop. */
function drawFaultScan(cv, s, f) {
    uiChrome(cv, s, 0);
    const frac = Math.max(0, Math.min(1, f.progress || 0));
    uiHe(cv, 800, 176, 'סריקת יחידות בקרה', 38, UI.white);
    uiNum(cv, 800, 296, Math.round(frac * 100) + '%', 118, UI.cyan);
    cv.roundRect(340, 330, 920, 14, 7, '#12233D');
    if (frac > 0) cv.roundRect(340, 330, Math.max(14, 920 * frac), 14, 7, UI.cyan);
    const scanned = f.scanned === null || f.scanned === undefined ? '–' : f.scanned;
    const total = f.totalUnits ? f.totalUnits : '–';
    uiHe(cv, 800, 392, 'יחידות שנבדקו', 24, '#CDD8E5');
    uiNum(cv, 640, 394, scanned + ' / ' + total, 34, UI.white, 'right');
    if (f.step) uiHe(cv, 800, 424, f.step, 19, '#A7C1D7');
    const btn = faultsRects().scanStop;
    cv.roundRect(btn.x, btn.y, btn.w, btn.h, 12, '#2A0E18');
    cv.strokeRoundRect(btn.x, btn.y, btn.w, btn.h, 12, 2.5, alpha('#FF617A', 0.9));
    uiHe(cv, btn.x + btn.w / 2, btn.y + 38, 'עצור סריקה', 26, UI.white);
}
/* Fault detail (0.33.0, owner preview): tap a fault row -> left list of
 * the page's faults (tap switches), right card with code / unit / status
 * / Hebrew explanation / severity / what to check, back to the list.
 * Text comes from logic.faultDetail (dictionary or honest general text).
 * Read-only, same filtered list as the table. */
function wrapHe(text, maxChars, maxLines) {
    const words = String(text || '').split(' ');
    const lines = [];
    let cur = '';
    words.forEach((w) => {
        if (cur && (cur + ' ' + w).length > maxChars) { lines.push(cur); cur = w; }
        else cur = cur ? cur + ' ' + w : w;
    });
    if (cur) lines.push(cur);
    if (lines.length > maxLines) {
        const cut = lines.slice(0, maxLines);
        cut[maxLines - 1] = cut[maxLines - 1].slice(0, maxChars - 1) + '…';
        return cut;
    }
    return lines;
}
function drawFaultDetail(cv, s, f, list, scroll) {
    uiChrome(cv, s, 0);
    const dim2 = '#A7C1D7', red = '#FF617A', lime = '#50E6AB';
    const cols = [red, UI.blue, UI.gold, dim2];
    const kind = (r) => r.statusHe === 'פעיל' ? 0 : r.statusHe === 'מאושר' ? 1
        : r.statusHe === 'ממתין' ? 2 : 3;
    const rects = faultsRects();
    const geom = FAULT_SCROLL.detail;
    const sel = Math.max(0, Math.min(f.selected || 0, list.length - 1));
    // left: fault cards sliding with the finger, selected outlined cyan;
    // rows cut at the viewport edges are masked (no clip in software)
    const range = faultVisibleRange(scroll, list.length, geom.pitch, geom.rowH, geom.h);
    if (range) for (let i = range.first; i <= range.last; i++) {
        const r = list[i], idx = kind(r), accent = cols[idx];
        const rect = { x: geom.x, y: geom.y + i * geom.pitch - scroll, w: geom.w, h: geom.rowH };
        const on = i === sel;
        cv.roundRect(rect.x, rect.y, rect.w, rect.h, 12, on ? '#0A2233' : '#081422');
        cv.strokeRoundRect(rect.x, rect.y, rect.w, rect.h, 12, on ? 2.5 : 1,
            on ? UI.cyan : '#19384F');
        uiNum(cv, rect.x + 28, rect.y + 40, r.raw || r.code || '–', 36, UI.white, 'left');
        uiNum(cv, rect.x + 28, rect.y + 62, String(r.name || '').split(' ')[0] || '–', 19, dim2, 'left');
        uiHe(cv, rect.x + rect.w - 42, rect.y + 44, r.statusHe || '', 23, accent, 'right');
        cv.circle(rect.x + rect.w - 24, rect.y + 36, 9, accent);
    }
    cv.fillRect(0, 54, 470, geom.y - 54, UI.bg);
    cv.line(0, 54, 470, 54, 1, alpha(UI.cyan, 0.42));
    const tabW = W / 7;
    ['סריקת תקלות', 'גילוי', 'יומן שיאים'].forEach((t, i) => {
        if (i) cv.line(i * tabW, 65, i * tabW, 88, 1, alpha(UI.blue, 0.52));
        uiHe(cv, (i + 0.5) * tabW, 85, t, 24, i === 0 ? UI.white : UI.dim);
    });
    cv.line(0, 98, 470, 98, 1, alpha(UI.cyan, 0.45));
    cv.line(28, 97, tabW - 28, 97, 4, UI.cyan);
    cv.fillRect(0, geom.y + geom.h, 470, rects.back.y - geom.y - geom.h, UI.bg);
    faultScrollbar(cv, 462, geom.y, geom.h, scroll, list.length, geom);
    // back to the list
    const back = rects.back;
    cv.roundRect(back.x, back.y, back.w, back.h, 12, '#05304A');
    cv.strokeRoundRect(back.x, back.y, back.w, back.h, 12, 2, UI.cyan);
    cv.polyline([[back.x + 52, back.y + 18], [back.x + 38, back.y + 28], [back.x + 52, back.y + 38]],
        3.5, UI.cyan);
    uiHe(cv, back.x + back.w / 2 + 16, back.y + 37, 'חזרה לרשימה', 26, UI.white);
    // right: detail card
    const d = faultDetail(list[sel]);
    const idx = kind(list[sel]), accent = cols[idx];
    const card = { x: 478, y: 116, w: 1098, h: 390 };
    cv.roundRect(card.x, card.y, card.w, card.h, 16, '#07111D');
    cv.strokeRoundRect(card.x, card.y, card.w, card.h, 16, 1.6, alpha(UI.cyan, 0.55));
    cv.fillRect(card.x + 18, card.y, card.w - 36, 3, UI.cyan);
    uiHe(cv, card.x + 38, card.y + 40, 'קוד תקלה', 21, dim2, 'left');
    uiNum(cv, card.x + 38, card.y + 96, d.displayCode || d.raw, 58, UI.gold, 'left');
    uiNum(cv, card.x + 38, card.y + 128, 'ECU ' + d.ecu, 21, dim2, 'left'); // BMW code only, no generic P-code (owner)
    uiHe(cv, card.x + card.w - 40, card.y + 56, 'פירוט תקלה', 36, UI.cyan, 'right');
    const pill = { x: card.x + card.w - 240, y: card.y + 76, w: 200, h: 44 };
    cv.roundRect(pill.x, pill.y, pill.w, pill.h, 22,
        ['#361923', '#0E2942', '#352913', '#1B2835'][idx]);
    cv.strokeRoundRect(pill.x, pill.y, pill.w, pill.h, 22, 1.5, accent);
    uiHe(cv, pill.x + pill.w / 2, pill.y + 31, d.statusHe, 24, accent);
    const unitLine = 'מחשב ' + d.unitCode + (d.unitHe ? ' · ' + d.unitHe : '');
    uiHe(cv, card.x + card.w - 40, card.y + 156, unitLine, 28, UI.white, 'right');
    cv.line(card.x + 40, card.y + 176, card.x + card.w - 40, card.y + 176, 1, alpha(UI.blue, 0.3));
    uiHe(cv, card.x + card.w - 40, card.y + 210, d.title || 'הסבר', 27, UI.cyan, 'right');
    wrapHe(d.explanation, 56, 2).forEach((ln, i) =>
        uiHe(cv, card.x + card.w - 40, card.y + 246 + i * 36, ln, 27, UI.white, 'right'));
    uiHe(cv, card.x + card.w - 40, card.y + 332, 'חומרה: ' + d.severity, 25, UI.gold, 'right');
    wrapHe('מה לבדוק: ' + d.check, 66, 1).forEach((ln) =>
        uiHe(cv, card.x + card.w - 40, card.y + 370, ln, 25, lime, 'right'));
}
function drawFaults(cv, s) {
    const f = s.faults || { phase: 'idle', progress: 0, step: '', list: [], total: null, page: 0, units: 0 };
    if (f.phase === 'running') { drawFaultScan(cv, s, f); return; }
    // 0.28.0: only active/confirmed/pending are shown (stored/no-status hidden)
    const list = visibleFaults(f.list || []);
    // 0.33.0: a tapped row opens its Hebrew detail card (back returns)
    const scrolls = faultScrolls(f, list, visibleFaults(f.newList || []));
    if (f.selected !== null && f.selected !== undefined && list.length) {
        drawFaultDetail(cv, s, f, list, scrolls.detail);
        if (f.newOpen && f.newList && f.newList.length) drawNewFaults(cv, f);
        return;
    }
    const scroll = scrolls.main;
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
    num(158, 39, modelLabel(s), 25, UI.white);
    line(238, 13, 238, 41, UI.blue, 1, 0.55);
    if (s.data && s.data.demo) num(305, 37, 'DEMO', 19, UI.cyan);
    num(1392, 40, 'M POWER IL S58', 35, UI.white);
    uiStripes(cv, 1526, 15);
    line(0, 54, W, 54, UI.cyan, 1, 0.42);
    const tab = W / 7;
    ['סריקת תקלות', 'גילוי', 'יומן שיאים', 'דיינו', 'שעונים', 'לאנץ׳', 'דריפט'].forEach((t, i) => {
        if (i) line(i * tab, 65, i * tab, 88, UI.blue, 1, 0.52);
        he((i + 0.5) * tab, 85, t, 24, i === 0 ? UI.white : UI.dim);
    });
    line(0, 98, W, 98, UI.cyan, 1, 0.45);
    line(24, 97, 205, 97, UI.cyan, 4);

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
    // permanent "חדשות" button: reopens the last new-faults window
    const newCount = (f.newList || []).length;
    cv.roundRect(rects.newBtn.x, rects.newBtn.y, rects.newBtn.w, rects.newBtn.h, 9,
        newCount ? '#352913' : '#0B1B2A');
    cv.strokeRoundRect(rects.newBtn.x, rects.newBtn.y, rects.newBtn.w, rects.newBtn.h, 9, 2,
        newCount ? UI.gold : dim2);
    he(rects.newBtn.x + rects.newBtn.w / 2, rects.newBtn.y + 27,
        newCount ? 'חדשות: ' + newCount : 'חדשות', 21, newCount ? UI.gold : dim2);
    he(305, 491, 'קריאה בלבד', 18, dim2);
    cv.strokeRoundRect(368, 479, 12, 11, 2, 1.5, dim2);
    cv.strokeRoundRect(370, 472, 8, 7, 2, 1.5, dim2);

    // right: results table
    he(1444, 153, 'תוצאות הסריקה', 30, UI.white);
    let unit = scanned === null || scanned === undefined ? '–' : String(scanned);
    if (totalUnits) unit += ' / ' + totalUnits;
    field(499, 151, unit, 22, 12, UI.cyan);
    he(642, 151, 'יחידות בקרה', 21, dim2);
    // 0.27.0: f.message is the clear Hebrew status from main.js (no link /
    // asleep / moving / no units / no answer / partial) - show it as-is
    const status = f.message ? f.message
        : f.phase === 'refused' ? 'עצור את הרכב כדי לקרוא'
        : f.phase === 'confirm' ? 'לחץ שוב לאישור חניה'
        : running ? (f.step || 'סורק יחידות')
        : partial ? 'סריקה חלקית'
        : done ? 'סריקה הושלמה'
        : f.phase === 'stopped' ? (f.step || 'הסריקה נכשלה') : 'טרם נסרק';
    const hue = done && !partial ? lime : running ? UI.cyan
        : partial || f.phase === 'stopped' || f.phase === 'refused' || f.phase === 'confirm' ? UI.gold : dim2;
    he(998, 151, status, status.length > 34 ? 17 : 21, hue);
    cv.roundRect(1096, 137, 10, 10, 5, hue);
    line(426, 173, 1566, 173, UI.blue, 1, 0.25);
    if (running) {
        const frac = Math.max(0, Math.min(1, f.progress || 0));
        if (frac > 0) line(426, 173, 426 + 1140 * frac, 173, UI.cyan, 4);
    }
    he(1459, 205, 'קוד תקלה', 19, dim2);
    he(1213, 205, 'יחידת בקרה', 19, dim2);
    field(991, 205, 'ECU', 19, 5, dim2);
    he(800, 205, 'פירוט', 19, dim2);
    he(551, 205, 'סטטוס', 19, dim2);
    const unitNames = { DME: 'מנוע', EGS: 'תיבת הילוכים', DSC: 'בקרת יציבות' };
    const geom = FAULT_SCROLL.main;
    const range = faultVisibleRange(scroll, list.length, geom.pitch, geom.rowH, geom.h);
    if (range) {
        for (let i = range.first; i <= range.last; i++) {
            const r = list[i], y = geom.y + i * geom.pitch - scroll;
            const idx = kind(r), accent = cols[idx];
            cv.roundRect(426, y, 1140, 54, 6, i % 2 ? '#091320' : '#0B1B2A');
            cv.roundRect(1562, y + 5, 4, 44, 2, accent);
            field(1459, y + 37, r.raw || r.code, 30, 9, UI.white);
            const unitCode = String(r.name || '').split(' ')[0] || '';
            field(1141, y + 35, unitCode, 24, 6, UI.blue);
            he(1267, y + 34, unitNames[unitCode] || '', 19, UI.white);
            field(991, y + 36, ('0' + (r.ecu || 0).toString(16).toUpperCase()).slice(-2), 24, 6, UI.white);
            he(800, y + 36, (faultDetail(r).title || '').slice(0, 34), 20, dim2);
            cv.roundRect(480, y + 9, 142, 36, 7,
                ['#361923', '#0E2942', '#352913', '#1B2835'][idx]);
            he(551, y + 34, r.statusHe || labels[idx], 20, accent);
            // chevron - the whole row opens the detail card
            cv.polyline([[456, y + 18], [444, y + 27], [456, y + 36]], 3, UI.cyan);
        }
        // mask the cut rows above/below the viewport, redraw the labels
        cv.fillRect(426, 160, 1174, geom.y - 160, UI.bg);
        line(426, 173, 1566, 173, UI.blue, 1, 0.25);
        he(1459, 205, 'קוד תקלה', 19, dim2);
        he(1213, 205, 'יחידת בקרה', 19, dim2);
        field(991, 205, 'ECU', 19, 5, dim2);
        he(800, 205, 'פירוט', 19, dim2);
        he(551, 205, 'סטטוס', 19, dim2);
        cv.fillRect(426, geom.y + geom.h, 1174, H - geom.y - geom.h, UI.bg);
    } else {
        he(995, 334, done ? 'אין תקלות פעילות, מאושרות או ממתינות'
            : running ? 'ממתין לסיום הסריקה'
            : f.message ? f.message
            : f.phase === 'stopped' ? 'לא התקבלו תוצאות סריקה · נסה שוב'
            : 'הקריאה מתחילה בכניסה למסך', 24, dim2);
    }
    line(426, 459, 1566, 459, UI.blue, 1, 0.25);
    faultScrollbar(cv, 1574, geom.y, geom.h, scroll, list.length, geom);
    if (s.data && s.data.demo) he(850, 494, 'נתוני הדגמה בלבד', 19, dim2);
    if (range) {
        he(1280, 494, 'גלול באצבע — הרשימה זזה איתך · לחץ על תקלה לפירוט', 20, UI.cyan);
        he(545, 494, 'מוצגות', 20, dim2);
        field(462, 495, (range.first + 1) + '-' + (range.last + 1) + ' / ' + list.length,
            20, 12, UI.white);
    }
    if (f.newOpen && f.newList && f.newList.length) drawNewFaults(cv, f);
}

/* New-faults popup (owner preview faults-new.png): pops up by itself
 * after a scan over the faults screen, only the faults added since the
 * previous saved scan - count, code, short Hebrew detail, status.
 * צפה בתקלות / סגור at the bottom; the permanent חדשות button on the
 * faults screen reopens it. Read-only, old faults stay in the list. */
function drawNewFaults(cv, f) {
    const dim2 = '#A7C1D7', red = '#FF617A';
    const list = visibleFaults(f.newList || []);
    if (!list.length) return;
    const kind = (r) => r.statusHe === 'פעיל' ? 0 : r.statusHe === 'מאושר' ? 1
        : r.statusHe === 'ממתין' ? 2 : 3;
    const cols = [red, UI.blue, UI.gold, dim2];
    cv.fillRect(0, 0, W, H, alpha('#000000', 0.55));
    const card = { x: 290, y: 70, w: 1020, h: 384 };
    cv.roundRect(card.x, card.y, card.w, card.h, 18, '#07111D');
    cv.strokeRoundRect(card.x, card.y, card.w, card.h, 18, 2, UI.cyan);
    cv.fillRect(card.x + 18, card.y, card.w - 36, 3, UI.gold);
    // warning triangle + title (right, RTL)
    cv.polyline([[card.x + card.w - 52, card.y + 34], [card.x + card.w - 78, card.y + 78],
        [card.x + card.w - 26, card.y + 78], [card.x + card.w - 52, card.y + 34]], 3, UI.gold);
    uiNum(cv, card.x + card.w - 52, card.y + 72, '!', 30, UI.gold);
    uiHe(cv, card.x + card.w - 96, card.y + 62, 'תקלות חדשות', 42, UI.white, 'right');
    uiHe(cv, card.x + card.w - 96, card.y + 94, 'נמצאו מאז הסריקה הקודמת', 21, dim2, 'right');
    // count (left)
    uiNum(cv, card.x + 110, card.y + 78, String(list.length), 72, UI.gold);
    uiHe(cv, card.x + 110, card.y + 106, 'חדשות', 21, UI.gold);
    cv.line(card.x + 190, card.y + 34, card.x + 190, card.y + 106, 1, alpha(UI.blue, 0.4));
    // rows slide with the finger like the main list (cut row at the
    // bottom shows there is more); masked above/below the viewport
    const geom = FAULT_SCROLL.new;
    const scroll = faultScrolls(f, [], list).new;
    const range = faultVisibleRange(scroll, list.length, geom.pitch, geom.rowH, geom.h);
    if (range) for (let i = range.first; i <= range.last; i++) {
        const r = list[i], y = geom.y + i * geom.pitch - scroll;
        const idx = kind(r), accent = cols[idx];
        cv.roundRect(card.x + 36, y, card.w - 72, 52, 8, '#0B1B2A');
        cv.roundRect(card.x + card.w - 42, y + 6, 4, 40, 2, accent);
        uiNum(cv, card.x + card.w - 70, y + 37, r.raw || r.code || '–', 30, UI.white, 'right');
        const det = faultDetail(r);
        uiHe(cv, card.x + card.w - 230, y + 35,
            (det.title && det.title !== 'הסבר' ? det.title
                : String(det.explanation || '').split('.')[0]).slice(0, 42),
            21, '#CDD8E5', 'right');
        cv.roundRect(card.x + 56, y + 9, 130, 34, 7,
            ['#361923', '#0E2942', '#352913', '#1B2835'][idx]);
        uiHe(cv, card.x + 121, y + 33, r.statusHe || '', 20, accent);
    }
    cv.fillRect(card.x + 30, card.y + 100, card.w - 60, geom.y - card.y - 100, '#07111D');
    uiHe(cv, card.x + card.w - 96, card.y + 94, 'נמצאו מאז הסריקה הקודמת', 21, dim2, 'right');
    uiHe(cv, card.x + 110, card.y + 106, 'חדשות', 21, UI.gold);
    cv.line(card.x + 190, card.y + 34, card.x + 190, card.y + 106, 1, alpha(UI.blue, 0.4));
    cv.fillRect(card.x + 30, geom.y + geom.h, card.w - 60,
        390 - geom.y - geom.h, '#07111D');
    faultScrollbar(cv, card.x + card.w - 24, geom.y, geom.h, scroll, list.length, geom, UI.gold);
    const rects = faultsRects();
    cv.roundRect(rects.newView.x, rects.newView.y, rects.newView.w, rects.newView.h, 12, UI.cyan);
    cv.polyline([[rects.newView.x + 52, rects.newView.y + 16],
        [rects.newView.x + 36, rects.newView.y + 27],
        [rects.newView.x + 52, rects.newView.y + 38]], 4, '#04222E');
    uiHe(cv, rects.newView.x + rects.newView.w / 2 + 20, rects.newView.y + 37,
        'צפה בתקלות', 27, '#04222E');
    cv.roundRect(rects.newClose.x, rects.newClose.y, rects.newClose.w, rects.newClose.h, 12, '#0B1B2A');
    cv.strokeRoundRect(rects.newClose.x, rects.newClose.y, rects.newClose.w, rects.newClose.h, 12, 2, dim2);
    uiHe(cv, rects.newClose.x + rects.newClose.w / 2, rects.newClose.y + 37, 'סגור', 26, UI.white);
}


/* Splash (0.26.0 owner 00-Start): big front M8 at the right, M stripes
 * + M POWER IL at the left, model line, tap-to-open. ~1.6 s in main.js,
 * tap / mode button skips. t = 0..1, opts = { model, demo }. */
function drawSplash(cv, t, opts) {
    const o = typeof opts === 'string' ? { model: opts } : (opts || {});
    // 0.27.0 full screen: fullH = H + cv.extra (main.js reads extra every
    // frame, splash included, so the placement never jumps); the backdrop
    // fills to the screen's bottom, the content stays where it was.
    const fullH = o.fullH > H ? o.fullH : H;
    const clamp01 = (v) => Math.max(0, Math.min(1, v));
    const ease = (v) => { v = clamp01(v); return 1 - Math.pow(1 - v, 3); };
    cv.fillRect(0, 0, W, fullH, UI.bg);
    // diagonal M bands behind the car + floor grid
    ['#0562c2', '#1b3caa', '#b31b53'].forEach((c, i) => {
        const x = 760 + i * 150;
        cv.fill([[x, 0], [x + 110, 0], [x - 190, fullH], [x - 300, fullH]], alpha(c, 0.16));
    });
    for (let i = 0; i <= 24; i++)
        cv.line(i * (W / 24), 448, 800 + (i * (W / 24) - 800) * 1.6, fullH, 1, alpha('#116BBF', 0.13));
    for (let i = 0; i < 5; i++)
        cv.line(0, 440 + i * i * 4.4, W, 440 + i * i * 4.4, 1, alpha('#147ACA', 0.13));
    // 1.0.3 owner splash logo: black M4 front, yellow DRL (splashimage.js,
    // cropped from the owner's photo) slides in from the right
    const carK = ease(t / 0.5);
    const carW = 720, carH = 417, carX = 840 + (1 - carK) * 200, carY = 58 + (1 - carK) * 12;
    drawSplashImage(cv, carX, carY, carW, carH);
    // headlight flare near the end
    const lampK = ease((t - 0.55) / 0.25);
    if (lampK > 0) {
        [0.23, 0.77].forEach((fx) => {
            const lx = carX + carW * fx, ly = carY + carH * 0.47;
            cv.line(lx - 150 * lampK, ly, lx + 150 * lampK, ly, 3, alpha('#ffd34d', 0.55 * lampK));
            cv.circle(lx, ly, 26 * lampK, alpha('#ffd34d', 0.28 * lampK));
            cv.circle(lx, ly, 11 * lampK, alpha('#ffffff', 0.9 * lampK));
        });
    }
    // M stripes sweep in, staggered
    ['#0db9fd', '#1d4bc1', '#fa1d3b'].forEach((c, i) => {
        const k = ease((t - i * 0.09) / 0.4);
        if (k <= 0) return;
        const x = 110 + i * 62 - (1 - k) * 320;
        cv.fill([[x + 34, 150], [x + 80, 150], [x + 46, 214], [x, 214]], alpha(c, 0.95 * k));
    });
    const titleK = ease((t - 0.15) / 0.4);
    if (titleK > 0) {
        uiNum(cv, 335 + (1 - titleK) * 50, 212, 'M POWER IL S58', 88,
            alpha(UI.white, titleK), 'left');
        cv.line(110, 242, 110 + 620 * titleK, 242, 2.5, alpha(UI.cyan, 0.8 * titleK));
        const sub = 'M4/M3/M2 · S58';
        cv.text(sub, 420, 288, 30, alpha('#A7C1D7', titleK),
            { align: 'center', font: 'barlow', spacing: 3 });
    }
    // 0.43.0: NO pressable target on the splash. The 0.41.0 full-screen
    // target made a tap go black in the car (its press effect repaints
    // the whole screen over the frame). Tap exit is onTouch in main.js;
    // the timer exit needs no target at all.
    const promptK = ease((t - 0.45) / 0.3);
    if (promptK > 0) {
        cv.polyline([[282, 448], [268, 460], [282, 472]], 3.5, alpha(UI.cyan, promptK));
        uiHe(cv, 430, 470, 'לחץ על המסך לפתיחה', 25, alpha('#CDD8E5', promptK));
        if (o.demo) uiNum(cv, 110, 470, 'DEMO', 22, alpha(UI.cyan, promptK), 'left');
    }
}

const DRAW = [drawDrift, drawLaunch, drawGauges, drawDyno, drawDiary, drawDiscovery, drawFaults];

function draw(cv, state) {
    // 0.27.0 full screen (app.json "bar": false): state.fullH = H + cv.extra
    // from main.js, read every frame so display.js keeps one stable oy.
    // Fill the strip below the 520 px page with the screens' own bottom
    // colour first; every screen then draws its 1600x520 content unchanged
    // on top - nothing moves or rescales between frames.
    const fullH = state.fullH > H ? state.fullH : H;
    if (fullH > H) cv.gradientRect(0, H, W, fullH - H, [[0, UI.bg], [1, '#01030A']]);
    // every screen draws its own owner-spec chrome (0.26.0)
    if (state.mode === 0 && state.driftSub === 'petzael') drawPetzael(cv, state);
    else DRAW[state.mode] ? DRAW[state.mode](cv, state) : DRAW[0](cv, state);
    registerTargets(cv, state);
}

/* 0.27.0: EVERY drawn tab/button/gauge is a page target at its exact
 * drawn rect, so touch and the iDrive controller press what is seen -
 * no dead areas, no invisible bottom-bar buttons (main.js hideButton).
 * The rects are the same *Rects() the screens draw from and main.js
 * onTap checks, and the actions are main.js's one actions table.
 * Registration order = controller focus order: tabs first, then the
 * screen's own controls top-to-bottom. Only controls actually drawn on
 * the current screen are registered (e.g. no language stepper, faults
 * paging only when there is more than one page, scan-stop only while
 * the scan screen is up). */
function registerTargets(cv, state) {
    const a = state.actions;
    if (!cv.target || !a) return;
    const t = (r, run, key) => { if (r) cv.target(r.x, r.y, r.w, r.h, run, key, 10); };
    tabRects().forEach((r, i) => t(r, () => a.mode(i), 'mode-' + i));
    const mode = state.mode, sub = state.gaugesSub;
    if (mode === 0) {
        const sr = driftSubRects();
        t(sr.drift, () => a.driftSub(null), 'drift-sub-drift');
        t(sr.petzael, () => a.driftSub('petzael'), 'drift-sub-petzael');
        if (state.driftSub === 'petzael') {
            const pr = petzaelRects();
            t(pr.lap, () => a.petzaelKind('lap'), 'petzael-lap');
            t(pr.drift, () => a.petzaelKind('drift'), 'petzael-drift');
            t(pr.auto, () => a.petzaelKind('auto'), 'petzael-auto');
            t(pr.start, () => a.petzaelToggle(), 'petzael-start');
            // NO map target: a target would swallow the tap and its
            // coordinates; map taps fall through to main.js onTap, which
            // moves the start point to exactly where the finger landed.
        }
    }
    if (mode === 2 && !sub) {
        const gr = gaugesRects();
        gr.slots.forEach((r, i) => t(r, () => a.slot(i), 'slot-' + i));
        t(gr.selection, () => a.gaugesSub('selection'), 'gauges-selection');
        t(gr.live, () => a.gaugesSub('live'), 'gauges-live');
        t(gr.misfires, () => a.gaugesSub('misfires'), 'gauges-misfires');
    } else if (mode === 2 && sub === 'misfires') {
        t(gaugesRects().back, () => a.gaugesSub(null), 'misfires-back');
    } else if (mode === 2 && sub === 'selection') {
        const sr = selectionRects();
        t(sr.back, () => a.gaugesSub(null), 'selection-back');
        sr.cards.forEach((r) => t(r, () => a.selectionToggle(r.key), 'selection-' + r.key));
    } else if (mode === 2 && sub === 'live') {
        const lr = liveRects();
        t(lr.back, () => a.gaugesSub(null), 'live-back');
        lr.chips.forEach((r) => t(r, () => a.liveGroup(r.key), 'live-group-' + r.key));
        t(lr.freeze, () => a.liveFreeze(), 'live-freeze');
        t(lr.reset, () => a.liveReset(), 'live-reset');
        t(lr.prev, () => a.livePrev(), 'live-prev');
        t(lr.next, () => a.liveNext(), 'live-next');
    } else if (mode === 3) {
        const dr = dynoRects();
        t(dr.save, () => a.dynoSave(), 'dyno-save');
        t(dr.compare, () => a.dynoCompare(), 'dyno-compare');
    } else if (mode === 4 && state.diarySub !== 'settings' && !state.settingsPage) {
        t(settingsRects().open, () => a.diarySettings(), 'diary-settings');
    } else if (mode === 4) {
        const sr = settingsRects();
        t(sr.back, () => a.diaryBack(), 'settings-back');
        t(sr.reset, () => a.settingsReset(), 'settings-reset');
        sr.rows.forEach((r) => {
            if (r.key === 'language') return;   // no stepper drawn there
            t(r.minus, () => a.adjust(r.key, -1), 'settings-' + r.key + '-minus');
            t(r.plus, () => a.adjust(r.key, 1), 'settings-' + r.key + '-plus');
        });
    } else if (mode === 5) {
        t(discoveryRects().button, () => a.discovery(), 'discovery-scan');
    } else if (mode === 6) {
        const fr = faultsRects();
        const f = state.faults || {};
        if (f.newOpen && f.newList && f.newList.length) {
            // each new fault row is a target opening its detail card
            // (clipped drawn rect, like the main/detail lists; a finger
            // drag still scrolls via main.js onTouch, which suppresses
            // the tap, so only a short press lands here)
            const nlist = visibleFaults(f.newList);
            const geom = FAULT_SCROLL.new;
            const scroll = faultScrolls(f, [], nlist).new;
            const range = faultVisibleRange(scroll, nlist.length, geom.pitch, geom.rowH, geom.h);
            if (range) for (let i = range.first; i <= range.last; i++) {
                const y = geom.y + i * geom.pitch - scroll;
                const top = Math.max(geom.y, y), bottom = Math.min(geom.y + geom.h, y + geom.rowH);
                if (bottom - top >= 12)
                    t({ x: geom.x, y: top, w: geom.w, h: bottom - top },
                        () => a.faultsNewSelect(i), 'faults-new-row-' + i);
            }
            t(fr.newView, () => a.faultsNewView(), 'faults-new-view');
            t(fr.newClose, () => a.faultsNewClose(), 'faults-new-close');
        } else if (f.phase === 'running') {
            t(fr.scanStop, () => a.faults(), 'faults-stop');
        } else if (f.selected !== null && f.selected !== undefined &&
                visibleFaults(f.list || []).length) {
            // detail card: left list (continuous scroll) switches fault
            const list = visibleFaults(f.list || []);
            const geom = FAULT_SCROLL.detail;
            const scroll = faultScrolls(f, list, []).detail;
            const range = faultVisibleRange(scroll, list.length, geom.pitch, geom.rowH, geom.h);
            if (range) for (let i = range.first; i <= range.last; i++) {
                const y = geom.y + i * geom.pitch - scroll;
                const top = Math.max(geom.y, y), bottom = Math.min(geom.y + geom.h, y + geom.rowH);
                if (bottom - top >= 12)
                    t({ x: geom.x, y: top, w: geom.w, h: bottom - top },
                        () => a.faultsSelect(i), 'faults-detail-' + i);
            }
            t(fr.back, () => a.faultsBack(), 'faults-back');
        } else {
            t(fr.button, () => a.faults(), 'faults-read');
            t(fr.newBtn, () => a.faultsNewOpen(), 'faults-new');
            const list = visibleFaults(f.list || []);
            const geom = FAULT_SCROLL.main;
            const scroll = faultScrolls(f, list, []).main;
            const range = faultVisibleRange(scroll, list.length, geom.pitch, geom.rowH, geom.h);
            if (range) for (let i = range.first; i <= range.last; i++) {
                const y = geom.y + i * geom.pitch - scroll;
                const top = Math.max(geom.y, y), bottom = Math.min(geom.y + geom.h, y + geom.rowH);
                if (bottom - top >= 12)
                    t({ x: geom.x, y: top, w: geom.w, h: bottom - top },
                        () => a.faultsSelect(i), 'faults-row-' + i);
            }
        }
    }
}

module.exports = { draw, drawSplash, preloadImage, preloadImagesSync, tabRects, gaugesRects, liveRects, selectionRects, settingsRects, discoveryRects, faultsRects, dynoRects, driftSubRects, petzaelRects, FAULTS_PER_PAGE, FAULT_SCROLL, faultScrolls, MODES, W, H };
