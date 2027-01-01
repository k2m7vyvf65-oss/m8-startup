'use strict';
/**
 * hebrew.js - logical-order Hebrew -> visual order for the kit's LTR canvas.
 *
 * The kit draws text strictly left-to-right, glyph by glyph, with no bidi
 * algorithm. Hebrew UI strings are written in this app in logical order
 * (the order they are read), and visual() converts them to the order the
 * glyphs must be drawn in, left to right on screen:
 *
 *   visual('דריפט')            -> 'טפירד'          (pure Hebrew reverses)
 *   visual('שיא 3.38 שנ׳')     -> '׳נש 3.38 איש'   (number stays LTR inside)
 *   visual('0–100 קמ״ש')       -> 'ש״מק 0–100'     (number on the right)
 *
 * Simplified segment bidi, enough for UI labels (no nested embeddings):
 *   - classify chars: R = Hebrew block, L = Latin/digits, N = neutral
 *     (spaces, punctuation, °, %, / ...). Digits count as L so numbers,
 *     decimals and ranges (3.38, 0–100, 4/5) stay intact.
 *   - a neutral run between two runs of the same direction takes that
 *     direction; between different directions, or at either end, it takes
 *     the paragraph direction R (the UI is Hebrew-first).
 *   - group into directional runs, reverse the run order, and reverse the
 *     characters inside each R run. L runs keep their internal order.
 * Strings without Hebrew are returned unchanged. Node 8 compatible.
 */
const HEBREW = /[\u0590-\u05ff]/;
const LTR = /[A-Za-z0-9]/;

function hasHebrew(s) { return HEBREW.test(String(s)); }

function visual(str) {
    const s = String(str);
    if (!HEBREW.test(s)) return s;
    const chars = s.split('');
    const cls = chars.map((ch) => (HEBREW.test(ch) ? 'R' : LTR.test(ch) ? 'L' : 'N'));
    // resolve neutrals
    for (let i = 0; i < chars.length;) {
        if (cls[i] !== 'N') { i++; continue; }
        let j = i;
        while (j < chars.length && cls[j] === 'N') j++;
        const before = i > 0 ? cls[i - 1] : null;
        const after = j < chars.length ? cls[j] : null;
        const dir = before && before === after ? before : 'R';
        for (let k = i; k < j; k++) cls[k] = dir;
        i = j;
    }
    // directional runs, reversed order; R runs reversed internally
    const runs = [];
    for (let i = 0; i < chars.length;) {
        let j = i;
        while (j < chars.length && cls[j] === cls[i]) j++;
        const run = chars.slice(i, j);
        if (cls[i] === 'R') run.reverse();
        runs.push(run.join(''));
        i = j;
    }
    runs.reverse();
    return runs.join('');
}

module.exports = { visual, hasHebrew };
