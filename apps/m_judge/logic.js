'use strict';
/**
 * logic.js - M Power IL core logic, pure and testable (no kit, no car).
 *
 * Seven modes for any BMW M car on iDrive 7:
 *   Drift Judge   - GTA-style drift screen, layout almost identical to
 *                   the owner's reference photos: pseudo-3D coupe on a
 *                   perspective ellipse, rotated by an ESTIMATED drift
 *                   angle (lateral G + speed), points x multiplier,
 *                   bonuses, held-steady, slide summary card. No steering/yaw
 *                   signal is verified, so counter-steer shows --.
 *   Launch Judge  - automatic 0-100 and 100-200 km/h timing from the speed
 *                   signal, crossings interpolated between samples.
 *   Track Gauges  - rpm/gear, oil/coolant/charge-air/gearbox temperatures,
 *                   boost, oil/fuel-rail pressure, lambda, knock correction,
 *                   plus a V8 misfire sub-page (tap מיספיירים inside Gauges;
 *                   per-cylinder counts, this driving cycle, via read-only
 *                   OBD service 06; see below).
 *   Live Data     - full live table of every readable signal (vehicle
 *                   signals + read-only OBD PIDs), grouped/filterable,
 *                   session min/max, freeze; missing = -- (see below).
 *   M Diary       - session + all-time records, persisted by main.js.
 *   Discovery     - parked, read-only diagnostic signal scan (bounded,
 *                   reports only, wires nothing; see below).
 *   Faults        - read-only fault-code reading per unit (19 02 /
 *                   OBD 03+07 only, NEVER clears; see below).
 *
 * feed(data, tMs) with data = kit Car data() shape:
 *   { rpm, speed (km/h), gLong, gLat (g), coolant, oil (deg C), gear,
 *     torque (Nm, may be missing), demo }
 * Any field may be missing; nothing here throws on bad input.
 */

const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/* Models offered in Settings. Redlines are approximate factory values and
 * are used for display/demo revs only - never written to the car. */
const MODELS = {
    'M2': 7200, 'M3': 7200, 'M4': 7200, 'M5': 7200, 'M8': 7200,
    'X3 M': 7200, 'X4 M': 7200, 'X5 M': 7200, 'X6 M': 7200, 'Other M': 7000,
};
const MODEL_NAMES = Object.keys(MODELS);

/* ---------------- app settings (הגדרות, 0.12.0) ----------------
 * In-app settings page (inside יומן): model, car weight, driver+fuel
 * weight, power, redline, drive. Persisted by main.js to
 * <dataDir>/m_judge_settings.json; the in-app value wins over the
 * app.json HMI settings, which only seed the first run. Defaults below
 * are APPROXIMATE factory figures (kerb weight, stock PS, redline) for
 * the current generations - every value is user-adjustable in the app
 * (e.g. a Stage 2 M8 at 740 hp), nothing is written to the car.
 * Changing the model loads that model's defaults (weight/power/redline/
 * drive); driver+fuel is kept. Derived: total mass and hp per tonne,
 * shown in settings + diary; total mass feeds the launch power estimate. */
const MODEL_SPECS = {
    //            redline  weightKg  powerHp  drive
    'M2':      { redline: 7200, weightKg: 1775, powerHp: 460, drive: 'rwd' },
    'M3':      { redline: 7200, weightKg: 1855, powerHp: 510, drive: 'awd' },
    'M4':      { redline: 7200, weightKg: 1825, powerHp: 510, drive: 'awd' },
    'M5':      { redline: 7200, weightKg: 1930, powerHp: 625, drive: 'awd' },
    'M8':      { redline: 7200, weightKg: 1980, powerHp: 625, drive: 'awd' },
    'X3 M':    { redline: 7200, weightKg: 1970, powerHp: 510, drive: 'awd' },
    'X4 M':    { redline: 7200, weightKg: 1990, powerHp: 510, drive: 'awd' },
    'X5 M':    { redline: 7200, weightKg: 2350, powerHp: 625, drive: 'awd' },
    'X6 M':    { redline: 7200, weightKg: 2370, powerHp: 625, drive: 'awd' },
    'Other M': { redline: 7000, weightKg: 1800, powerHp: 500, drive: 'awd' },
};
/* Numeric setting bounds + tap step. */
const SETTING_LIMITS = {
    weightKg:     { min: 1200, max: 2800, step: 10 },
    driverFuelKg: { min: 0,    max: 300,  step: 5 },
    powerHp:      { min: 300,  max: 1200, step: 5 },
    redline:      { min: 5000, max: 9000, step: 100 },
};
const DRIVES = ['awd', 'rwd'];
/* Selectable gauge signals (0.24.0): tap a gauge to cycle its signal.
 * Slots: [top-left, top-right, left arc, left lower, right arc, right
 * lower] - defaults are the reference layout. Persisted in settings. */
const GAUGE_SIGNALS = [
    { key: 'oil', label: 'שמן מנוע', digits: 0, unit: '°C', lo: 50, hi: 150 },
    { key: 'coolant', label: 'נוזל קירור', digits: 0, unit: '°C', lo: 50, hi: 130 },
    { key: 'boostBar', label: 'גדישה', digits: 2, unit: 'bar', lo: 0, hi: 2.2 },
    { key: 'gearboxTemp', label: 'שמן גיר', digits: 0, unit: '°C', lo: 50, hi: 140 },
    { key: 'oilPressureBar', label: 'לחץ שמן', digits: 1, unit: 'bar', lo: 0, hi: 6 },
    { key: 'chargeAir', label: 'טמפרטורת קולר', digits: 0, unit: '°C', lo: 0, hi: 80 },
    { key: 'rpm', label: 'סל״ד', digits: 0, unit: '', lo: 0, hi: 8000 },
    { key: 'fuelRailBar', label: 'לחץ דלק', digits: 0, unit: 'bar', lo: 0, hi: 250 },
    { key: 'lambda', label: 'למבדה', digits: 2, unit: '', lo: 0.7, hi: 1.1 },
    { key: 'torque', label: 'מומנט', digits: 0, unit: 'Nm', lo: 0, hi: 1000 },
    { key: 'speed', label: 'מהירות', digits: 0, unit: 'קמ״ש', lo: 0, hi: 300 },
    { key: 'voltage', label: 'מתח מחשב', digits: 1, unit: 'V', lo: 10, hi: 16 },
];
const DEFAULT_GAUGE_SLOTS = ['coolant', 'oil', 'boostBar', 'oilPressureBar', 'gearboxTemp', 'chargeAir'];
function gaugeSignal(key) {
    for (let i = 0; i < GAUGE_SIGNALS.length; i++)
        if (GAUGE_SIGNALS[i].key === key) return GAUGE_SIGNALS[i];
    return GAUGE_SIGNALS[0];
}
function normalizeGaugeSlots(saved) {
    // null = empty slot (removed on the בחירת מדדים page, 0.26.0);
    // unknown keys fall back to that slot's default signal.
    const arr = Array.isArray(saved) ? saved : [];
    return DEFAULT_GAUGE_SLOTS.map((dflt, i) =>
        arr[i] === null ? null
            : GAUGE_SIGNALS.some((g) => g.key === arr[i]) ? arr[i] : dflt);
}
/** Tap on gauge slot i: cycle to the next signal. New settings object. */
function cycleGaugeSlot(settings, slot) {
    const cur = normalizeSettings(settings);
    const i = Math.max(0, Math.min(5, slot | 0));
    const keys = GAUGE_SIGNALS.map((g) => g.key);
    cur.gaugeSlots[i] = keys[(keys.indexOf(cur.gaugeSlots[i]) + 1) % keys.length];
    return cur;
}

/** בחירת מדדים (0.26.0): tap a metric to add/remove it from the gauges.
 * Selected = the (up to 6) gauge slots; removing leaves an empty slot,
 * adding fills the first empty slot, adding when full is a no-op.
 * New settings object; unknown key = unchanged. */
function toggleGaugeSignal(settings, key) {
    const cur = normalizeSettings(settings);
    if (!GAUGE_SIGNALS.some((g) => g.key === key)) return cur;
    if (cur.gaugeSlots.indexOf(key) >= 0) {
        cur.gaugeSlots = cur.gaugeSlots.map((k) => (k === key ? null : k));
    } else {
        const empty = cur.gaugeSlots.indexOf(null);
        if (empty >= 0) cur.gaugeSlots[empty] = key;
    }
    return cur;
}

function defaultSettings(model) {
    const name = MODEL_SPECS[model] ? model : 'M8';
    const spec = MODEL_SPECS[name];
    return {
        model: name, weightKg: spec.weightKg, driverFuelKg: 100,
        powerHp: spec.powerHp, redline: spec.redline, drive: spec.drive,
        gaugeSlots: DEFAULT_GAUGE_SLOTS.slice(),
        // profile units (0.26.0, owner 11-Profile): display conversion in
        // view.js for gauges/live/journal; language is Hebrew-only for now
        speedUnit: 'kmh', pressureUnit: 'bar', tempUnit: 'c', language: 'he',
    };
}

/** Merge saved/seed values over model defaults, clamped; never throws. */
function normalizeSettings(saved, fallbackModel) {
    const s = (saved && typeof saved === 'object') ? saved : {};
    const out = defaultSettings(MODEL_SPECS[s.model] ? s.model : fallbackModel);
    Object.keys(SETTING_LIMITS).forEach((key) => {
        const v = num(s[key]), lim = SETTING_LIMITS[key];
        if (v !== null) out[key] = clamp(Math.round(v / lim.step) * lim.step, lim.min, lim.max);
    });
    if (DRIVES.indexOf(s.drive) >= 0) out.drive = s.drive;
    if (s.speedUnit === 'kmh' || s.speedUnit === 'mph') out.speedUnit = s.speedUnit;
    if (s.pressureUnit === 'bar' || s.pressureUnit === 'psi') out.pressureUnit = s.pressureUnit;
    if (s.tempUnit === 'c' || s.tempUnit === 'f') out.tempUnit = s.tempUnit;
    out.language = 'he';
    out.gaugeSlots = normalizeGaugeSlots(s.gaugeSlots);
    return out;
}

/** One tap on a settings stepper. Returns a NEW settings object.
 *  key: model | weightKg | driverFuelKg | powerHp | redline | drive.
 *  dir: +1 / -1. Model cycles through MODEL_NAMES and loads that model's
 *  defaults (driver+fuel kept); drive toggles; numbers clamp at bounds. */
function adjustSetting(settings, key, dir) {
    const cur = normalizeSettings(settings);
    const d = dir < 0 ? -1 : 1;
    if (key === 'model') {
        const i = MODEL_NAMES.indexOf(cur.model);
        const next = MODEL_NAMES[(i + d + MODEL_NAMES.length) % MODEL_NAMES.length];
        const out = defaultSettings(next);
        out.driverFuelKg = cur.driverFuelKg;
        out.gaugeSlots = cur.gaugeSlots;
        out.speedUnit = cur.speedUnit;
        out.pressureUnit = cur.pressureUnit;
        out.tempUnit = cur.tempUnit;
        return out;
    }
    if (key === 'drive') {
        cur.drive = cur.drive === 'awd' ? 'rwd' : 'awd';
        return cur;
    }
    if (key === 'speedUnit') { cur.speedUnit = cur.speedUnit === 'kmh' ? 'mph' : 'kmh'; return cur; }
    if (key === 'pressureUnit') { cur.pressureUnit = cur.pressureUnit === 'bar' ? 'psi' : 'bar'; return cur; }
    if (key === 'tempUnit') { cur.tempUnit = cur.tempUnit === 'c' ? 'f' : 'c'; return cur; }
    if (key === 'language') return cur;   // Hebrew only for now
    const lim = SETTING_LIMITS[key];
    if (lim) cur[key] = clamp(cur[key] + d * lim.step, lim.min, lim.max);
    return cur;
}

/** Settings + derived total mass / power-to-weight, for display. */
function settingsState(settings) {
    const s = normalizeSettings(settings);
    const totalMassKg = s.weightKg + s.driverFuelKg;
    return Object.assign({}, s, {
        totalMassKg,
        powerPerTonne: Math.round(s.powerHp / (totalMassKg / 1000)),
        driveHe: s.drive === 'awd' ? '4WD' : 'אחורית',
    });
}

/* ---------------- Drift Judge ---------------- */

/**
 * Drift screen (0.10.0, layout almost identical to the owner's two
 * reference photos, more GTA / Vice City neon, pseudo-3D): open layout,
 * no boxed panels - angle column left, speed column right, centre
 * perspective-ellipse dial with a rear-three-quarter coupe and smoke
 * trails, points + multiplier + bonuses on top. After a slide ends a
 * summary card (stars, points, max angle, duration, distance) shows
 * for ~6 s. Slide distance integrates speed while sliding.
 *
 * HONESTY: there is still no verified steering-angle, yaw-rate or
 * slip-angle signal from the car, so every angle here is an ESTIMATE
 * from lateral G + speed, labelled אומדן on screen:
 *   angle = asin(clamp(|gLat| / 1.02, 0, 1)) in degrees, scaled by
 *           clamp(0.85 + speedKmh/300, 0.85, 1.15), clamped to 0..60.
 *           (0.60 g at 46 km/h -> ~36 deg, like the reference photo;
 *           0.35 g, the slide threshold, -> ~19 deg.)
 *   sign  = sign of gLat (positive = nose left on screen; the car's
 *           gLat sign convention is unverified, so direction may flip).
 *   yaw   = gLat * 9.81 / (speedKmh/3.6) rad/s -> deg/s (kinematic
 *           turn rate of the velocity vector), guarded below 10 km/h.
 *   rear tyre slip ~= angle, front ~= 6% of angle (capped 5 deg).
 * Counter-steer has NO signal: it shows -- (עד אות הגה), never invented.
 * Bonuses instead: זווית גדולה +750 once per slide at angle >= 35 deg
 * sustained ~1 s; החלקה ארוכה +900 once per slide at duration >= 4 s.
 * Points rate = angleDeg * speedKmh * 0.25 * multiplier per second while
 * sliding; multiplier x1..x5 = 1 + floor(duration/2), +1 more at
 * angle >= 40 deg, capped 5, resets when the slide ends. Session total
 * accumulates across slides; the slide score (incl. bonuses) is what
 * the diary records as best drift (record fields unchanged).
 * Held steady = angle stability: 1 - stddev(angle)/12 clamped 0..1,
 * from EMA mean/variance while sliding; best kept for the session.
 * Slide start/end thresholds unchanged: speed >= 25 km/h and smoothed
 * |gLat| >= 0.35, grace 0.9 s. A fast grippy corner can still score:
 * this remains a G-based estimate, not a measured drift.
 */
const STAR_AT = [1000, 3000, 6000, 10000, 16000]; // slide score for 1..5 stars
const starsFor = (score) => STAR_AT.filter((s) => score >= s).length;
const DRIFT_BONUSES = { bigAngle: 750, longSlide: 900 };

/** Signed estimated drift angle in degrees (see formula above). */
function estimateDriftAngle(gLat, speedKmh) {
    const g = num(gLat), v = num(speedKmh);
    if (g === null || v === null || v < 10) return 0;
    const base = Math.asin(clamp(Math.abs(g) / 1.02, 0, 1)) * 180 / Math.PI;
    const scaled = base * clamp(0.85 + v / 300, 0.85, 1.15);
    return (g < 0 ? -1 : 1) * clamp(scaled, 0, 60);
}

/** Kinematic yaw/turn rate estimate in deg/s, null below 10 km/h. */
function estimateYawRate(gLat, speedKmh) {
    const g = num(gLat), v = num(speedKmh);
    if (g === null || v === null || v < 10) return null;
    return g * 9.81 / (v / 3.6) * 180 / Math.PI;
}

class DriftJudge {
    constructor() {
        this.score = 0; this.active = false; this.duration = 0;
        this.peakG = 0; this.smoothG = 0; this.idle = 0;
        this.sessionBest = 0; this.lastRun = null; this.lastT = null;
        // 0.9.0 drift-screen state
        this.smoothGLat = 0; this.angle = 0; this.peakAngle = 0;
        this.yawRate = null; this.speed = 0; this.multiplier = 1;
        this.sessionTotal = 0; this.bonuses = [];   // {key,label,points,t}
        this.bigAngleT = 0; this.bigAngleDone = false; this.longDone = false;
        this.angleMean = 0; this.angleVar = 0; this.heldSteady = 0; this.heldBest = 0;
        // 0.10.0: slide distance, peak direction, angle history, summary card
        this.distance = 0; this.peakSigned = 0;
        this.summary = null; this.summaryT = null;
        this.angleHistory = []; this.gHistory = []; this.lastHistT = null;
    }
    _award(key, label, points, t) {
        this.score += points; this.sessionTotal += points;
        this.bonuses.push({ key, label, points, t });
        if (this.bonuses.length > 2) this.bonuses.shift();
    }
    /** End the current run (grace expired, car stopped, test). Returns the run or null. */
    finish(t) {
        if (!this.active) return null;
        this.active = false; this.multiplier = 1;
        const run = {
            score: Math.round(this.score), stars: starsFor(this.score),
            duration: this.duration, peakG: this.peakG, peakAngle: this.peakAngle,
            distance: this.distance, maxAngle: this.peakAngle,
            direction: this.peakAngle < 3 ? null
                : (this.peakSigned > 0 ? 'left' : 'right'),
        };
        this.lastRun = run;
        // summary card state (photo 2): shown ~6 s after the slide ends;
        // a new record means beating the previous session best
        run.newRecord = this.sessionBest > 0 && run.score > this.sessionBest;
        if (run.score > this.sessionBest) this.sessionBest = run.score;
        if (run.score > 0) {
            this.summary = run;
            this.summaryT = (t === undefined || t === null) ? this.lastT : t;
        }
        return run;
    }
    feed(d, t) {
        const dt = this.lastT === null ? 0 : clamp((t - this.lastT) / 1000, 0, 0.5);
        this.lastT = t;
        const gLat = num(d && d.gLat) || 0;
        const g = Math.abs(gLat);
        const speed = num(d && d.speed) || 0;
        this.speed = speed;
        // exponential smoothing: one spike must not start (or feed) a run
        const k = dt > 0 ? 1 - Math.exp(-dt * 5) : 0;
        this.smoothG += (g - this.smoothG) * k;
        this.smoothGLat += (gLat - this.smoothGLat) * k;
        // estimated angle/yaw from the smoothed signal, lightly smoothed again
        const rawAngle = estimateDriftAngle(this.smoothGLat, speed);
        const ka = dt > 0 ? 1 - Math.exp(-dt * 6) : 0;
        this.angle += (rawAngle - this.angle) * (this.active || rawAngle !== 0 ? ka : 1);
        if (speed < 10) this.angle = 0;
        this.yawRate = estimateYawRate(this.smoothGLat, speed);
        // angle history for the small bar graph (sample ~7x/s, keep ~6 s)
        if (this.lastHistT === null || t - this.lastHistT >= 140) {
            this.lastHistT = t;
            this.angleHistory.push(this.angle);
            if (this.angleHistory.length > 42) this.angleHistory.shift();
            this.gHistory.push(this.smoothGLat);
            if (this.gHistory.length > 42) this.gHistory.shift();
        }
        const sliding = speed >= 25 && this.smoothG >= 0.35;
        let finished = null;
        if (sliding) {
            if (!this.active) {
                this.active = true; this.score = 0; this.duration = 0; this.peakG = 0;
                this.peakAngle = 0; this.peakSigned = 0; this.distance = 0;
                this.summary = null; this.summaryT = null;
                this.bigAngleT = 0;
                this.bigAngleDone = false; this.longDone = false;
                this.angleMean = Math.abs(this.angle); this.angleVar = 0; this.heldSteady = 0;
            }
            this.idle = 0;
            this.duration += dt;
            this.distance += speed / 3.6 * dt;   // metres, while sliding
            if (this.smoothG > this.peakG) this.peakG = this.smoothG;
            const ang = Math.abs(this.angle);
            if (ang > this.peakAngle) { this.peakAngle = ang; this.peakSigned = this.angle; }
            // held steady: EMA variance of the angle while sliding
            const diff = ang - this.angleMean;
            this.angleMean += diff * Math.min(1, dt * 2);
            this.angleVar += (diff * diff - this.angleVar) * Math.min(1, dt * 2);
            this.heldSteady = clamp(1 - Math.sqrt(Math.max(0, this.angleVar)) / 12, 0, 1);
            if (this.duration > 1 && this.heldSteady > this.heldBest) this.heldBest = this.heldSteady;
            // multiplier: grows with sustained slide, faster at big angle
            this.multiplier = Math.min(5,
                1 + Math.floor(this.duration / 2) + (ang >= 40 ? 1 : 0));
            const gained = ang * speed * 0.25 * this.multiplier * dt;
            this.score += gained; this.sessionTotal += gained;
            // bonuses, once per slide each
            if (ang >= 35) {
                this.bigAngleT += dt;
                if (!this.bigAngleDone && this.bigAngleT >= 1) {
                    this.bigAngleDone = true;
                    this._award('bigAngle', 'זווית גדולה', DRIFT_BONUSES.bigAngle, t);
                }
            } else this.bigAngleT = 0;
            if (!this.longDone && this.duration >= 4) {
                this.longDone = true;
                this._award('longSlide', 'החלקה ארוכה', DRIFT_BONUSES.longSlide, t);
            }
        } else if (this.active) {
            // grace: a short straightening mid-slide does not end the run;
            // points pause (no decay - arcade total stays honest)
            this.idle += dt;
            if (this.idle > 0.9 || speed < 10) finished = this.finish(t);
        }
        return finished;
    }
    snapshot() {
        const ang = Math.abs(this.angle);
        return {
            score: Math.round(this.score), stars: starsFor(this.score),
            active: this.active, duration: this.duration, peakG: this.peakG,
            smoothG: this.smoothG, sessionBest: this.sessionBest, lastRun: this.lastRun,
            // 0.9.0 drift screen (all estimates, see header comment)
            angleDeg: ang, angleSigned: this.angle,
            direction: ang < 3 ? null : (this.angle > 0 ? 'left' : 'right'),
            yawRate: this.yawRate, sideG: this.smoothGLat, speed: this.speed,
            multiplier: this.active ? this.multiplier : 1,
            sessionTotal: Math.round(this.sessionTotal),
            bonuses: this.bonuses.map((b) => ({
                key: b.key, label: b.label, points: b.points,
                age: this.lastT === null ? 0 : Math.max(0, (this.lastT - b.t) / 1000),
            })),
            heldSteady: this.active ? this.heldSteady : 0, heldBest: this.heldBest,
            frontSlip: clamp(ang * 0.06, 0, 5), rearSlip: ang,
            counterDeg: null, peakAngle: this.peakAngle,
            // 0.10.0: distance, angle history, summary card (null after ~6 s
            // or while a new slide is running)
            distance: this.distance,
            angleHistory: this.angleHistory.slice(),
            gHistory: this.gHistory.slice(),
            summary: (!this.active && this.summary && this.summaryT !== null
                && this.lastT !== null && this.lastT - this.summaryT < 6000)
                ? Object.assign({}, this.summary,
                    { age: Math.max(0, (this.lastT - this.summaryT) / 1000) })
                : null,
        };
    }
}


/* ---------------- Petzael circuit (sub-tab under Drift) ----------------
 * No GPS signal is verified in the car, so position is an ESTIMATE:
 * the driver marks the start line by hand (סמן התחלה; pressing it again
 * after a full lap finishes the lap), corners are counted in order
 * 1..17 from lateral-G cornering events, and a corner is marked drift
 * when the estimated drift angle there was big. Sectors split at the
 * corner-6 and corner-12 detections. Kind: הקפה / דריפט / אוטומטי
 * (auto = drift once a real slide is seen, lap otherwise). */
class PetzaelJudge {
    constructor() {
        this.kind = 'auto'; this.running = false; this.completed = false;
        this.startT = null; this.lastT = null; this.elapsed = 0;
        this.lastLap = null; this.bestLap = null; this.newBest = false;
        this.sectors = [null, null, null]; this.sectorMark = 0;
        this.corners = []; this.nextCorner = 1;
        this.inCorner = false; this.cornerPeak = 0; this.cornerDrift = false;
        this.maxSpeed = 0; this.distance = 0; this.score0 = 0;
        this.driftTotal = 0; this.multiplier = 1; this.liveAngle = 0;
        this.sawDrift = false; this.completedLap = null;
        this.stopped = false; this.action = null; this.actionT = null;
        this.startX = 0.551; this.startY = 0.849; // start flag, tap map to move
        this.resetCorners();
    }
    resetCorners() {
        this.corners = [];
        for (let i = 0; i < 17; i++) this.corners.push({ n: i + 1, passed: false, angle: 0 });
        this.nextCorner = 1;
    }
    setKind(kind) {
        if (kind === 'lap' || kind === 'drift' || kind === 'auto') this.kind = kind;
        return this.kind;
    }
    effectiveKind() {
        if (this.kind !== 'auto') return this.kind;
        return this.sawDrift ? 'drift' : 'lap';
    }
    /* One התחל/עצור button. Idle -> start fresh (timer + corners reset).
     * Running -> stop: a full lap (>=10 corners, >=20 s) finishes and can
     * set the best; an early stop just freezes the timer, clearly stopped.
     * Pressing התחל again always starts a clean new run. */
    toggleStart(now) {
        const t = now || Date.now();
        this.actionT = t;
        if (this.running) {
            this.running = false;
            if (this.elapsed >= 20 && this.nextCorner > 10) {
                this.completed = true; this.stopped = false;
                this.lastLap = this.elapsed;
                this.sectors[2] = this.elapsed - this.sectorMark;
                this.newBest = this.bestLap === null || this.lastLap < this.bestLap;
                if (this.newBest) this.bestLap = this.lastLap;
                this.completedLap = this.lastLap;
                this.action = 'finish';
                return 'finish';
            }
            this.completed = false; this.stopped = true;
            this.action = 'stop';
            return 'stop';
        }
        this.running = true; this.completed = false; this.stopped = false;
        this.newBest = false;
        this.startT = t; this.elapsed = 0; this.distance = 0; this.maxSpeed = 0;
        this.sectors = [null, null, null]; this.sectorMark = 0;
        this.inCorner = false; this.cornerPeak = 0; this.cornerDrift = false;
        this.sawDrift = false; this.score0 = this.driftTotal;
        this.resetCorners();
        this.action = 'start';
        return 'start';
    }
    markStart(now) { return this.toggleStart(now); }
    /* Tap on the map moves the start point (normalised 0..1 over the
     * track image). It does not start/stop the timer. */
    setStartPoint(x, y) {
        if (!isFinite(x) || !isFinite(y)) return null;
        this.startX = clamp(x, 0.02, 0.98);
        this.startY = clamp(y, 0.02, 0.98);
        this.action = 'point'; this.actionT = Date.now();
        return { x: this.startX, y: this.startY };
    }
    reset(now) {
        this.running = false; this.completed = false; this.stopped = false;
        this.elapsed = 0; this.sectors = [null, null, null]; this.sectorMark = 0;
        this.inCorner = false; this.cornerPeak = 0; this.cornerDrift = false;
        this.sawDrift = false; this.score0 = this.driftTotal; this.distance = 0;
        this.resetCorners();
        this.action = 'reset'; this.actionT = now || Date.now();
        return 'reset';
    }
    feed(d, t, drift) {
        const dt = this.lastT === null ? 0 : clamp((t - this.lastT) / 1000, 0, 0.5);
        this.lastT = t;
        if (drift) {
            if (isFinite(drift.sessionTotal)) this.driftTotal = drift.sessionTotal;
            if (isFinite(drift.multiplier)) this.multiplier = drift.multiplier;
            this.liveAngle = Math.abs(drift.angleDeg || 0);
        }
        if (!this.running) return;
        this.elapsed = Math.max(0, (t - this.startT) / 1000);
        const speed = num(d && d.speed) || 0;
        const g = Math.abs(num(d && d.gLat) || 0);
        if (speed > this.maxSpeed) this.maxSpeed = speed;
        this.distance += speed / 3.6 * dt;
        if (this.liveAngle >= 15 && speed >= 25) this.sawDrift = true;
        // corner event: sustained lateral G at speed, ends when it drops
        if (!this.inCorner && speed >= 25 && g >= 0.28 && this.nextCorner <= 17) {
            this.inCorner = true; this.cornerPeak = this.liveAngle;
            this.cornerDrift = this.liveAngle >= 15;
        } else if (this.inCorner) {
            if (this.liveAngle > this.cornerPeak) this.cornerPeak = this.liveAngle;
            if (this.liveAngle >= 15) this.cornerDrift = true;
            if (g < 0.16 || speed < 15) {
                this.inCorner = false;
                const c = this.corners[this.nextCorner - 1];
                if (c) {
                    c.passed = true;
                    c.angle = this.cornerDrift ? Math.round(this.cornerPeak) : 0;
                }
                if (this.nextCorner === 6 || this.nextCorner === 12) {
                    const idx = this.nextCorner === 6 ? 0 : 1;
                    this.sectors[idx] = this.elapsed - this.sectorMark;
                    this.sectorMark = this.elapsed;
                }
                this.nextCorner = Math.min(18, this.nextCorner + 1);
                this.cornerPeak = 0; this.cornerDrift = false;
            }
        }
    }
    snapshot(now) {
        if (this.running && now) this.elapsed = Math.max(this.elapsed, (now - this.startT) / 1000);
        const driftCorners = this.corners.filter((c) => c.angle > 0);
        return {
            kind: this.kind, effectiveKind: this.effectiveKind(),
            running: this.running, completed: this.completed,
            elapsed: this.elapsed, lastLap: this.lastLap, bestLap: this.bestLap,
            newBest: this.newBest, sectors: this.sectors.slice(),
            corners: this.corners.map((c) => ({ n: c.n, passed: c.passed, angle: c.angle })),
            nextCorner: this.nextCorner, maxSpeed: this.maxSpeed,
            distance: this.distance, liveAngle: this.liveAngle,
            score: Math.max(0, Math.round(this.driftTotal - this.score0)),
            multiplier: this.multiplier,
            driftCount: driftCorners.length, stopped: this.stopped,
            startX: this.startX, startY: this.startY, action: this.action,
            actionAge: this.actionT === null || !now ? 99 : (now - this.actionT) / 1000,
            maxAngle: driftCorners.reduce((m, c) => Math.max(m, c.angle), 0),
        };
    }
}

/* ---------------- Launch Judge ---------------- */

/** Interpolated time (ms) at which speed crossed `target` between two samples. */
function crossingTime(prev, cur, target) {
    if (!prev || prev.speed === cur.speed) return cur.t;
    const f = clamp((target - prev.speed) / (cur.speed - prev.speed), 0, 1);
    return prev.t + f * (cur.t - prev.t);
}

class LaunchJudge {
    constructor() {
        this.prev = null;
        this.armed = false;        // standstill seen, 0-100 can start
        this.run0 = null;          // { t0, peak } timing 0-100
        this.run100 = null;        // { t0 } timing 100-200
        this.last = { t0100: null, t100200: null };
        this.best = { t0100: null, t100200: null };
        // best BEFORE the last finished run (0.22.0 launch screen: שיא קודם
        // + הפרש); seeded from diary all-time by Judge, kept until next run
        this.prevBest = { t0100: null, t100200: null };
        // Average engine-power estimate from settings total mass over a
        // finished segment: kinetic-energy gain / time + aero/rolling
        // losses, grossed up for drivetrain loss. Both segments count and
        // the HIGHER estimate wins: a slow/partial 0-100 (traffic, gentle
        // start - car report 2027-01-01: 0-100 8.14 s showed 125 hp on a
        // ~790 hp car whose 100-200 was 5.76 s) must not overwrite the
        // 100-200 estimate, which is far less traction/launch limited.
        // Still an average over the segment, below peak - labelled אומדן
        // on screen, never a dyno claim.
        this.massKg = null;
        this.lastPowerHp = null;
        this.powerHpByKind = { t0100: null, t100200: null };
    }
    setMass(kg) { const v = num(kg); this.massKg = v !== null && v > 0 ? v : null; }
    _powerEstimate(v1Kmh, v2Kmh, seconds) {
        if (!this.massKg || !(seconds > 0)) return null;
        const v1 = v1Kmh / 3.6, v2 = v2Kmh / 3.6;  // m/s
        const keW = 0.5 * this.massKg * (v2 * v2 - v1 * v1) / seconds;
        // losses averaged over the segment (constant-accel approx, same
        // coefficients as the dyno estimate): rolling + aero
        const rollW = this.massKg * 9.81 * 0.012 * (v1 + v2) / 2;
        const aeroW = 0.42 * (Math.pow(v2, 4) - Math.pow(v1, 4)) / (4 * (v2 - v1));
        // wheel -> engine: ~12% drivetrain loss
        return Math.round((keW + rollW + aeroW) / 0.88 / 735.5);  // W -> hp
    }
    _recordPower(kind, v1Kmh, v2Kmh, seconds) {
        const hp = this._powerEstimate(v1Kmh, v2Kmh, seconds);
        if (hp === null) return;
        this.powerHpByKind[kind] = hp;
        const vals = [this.powerHpByKind.t0100, this.powerHpByKind.t100200]
            .filter((x) => x !== null);
        this.lastPowerHp = vals.length ? Math.max.apply(null, vals) : null;
    }
    _record(kind, seconds) {
        this.prevBest[kind] = this.best[kind];
        this.last[kind] = seconds;
        if (this.best[kind] === null || seconds < this.best[kind]) this.best[kind] = seconds;
        return { kind, seconds };
    }
    /** Returns an array of finished measurements [{kind, seconds}]. */
    feed(d, t) {
        const speed = num(d && d.speed);
        const events = [];
        if (speed === null) return events;
        const cur = { speed, t };
        const prev = this.prev;

        if (speed <= 2) { this.armed = true; this.run0 = null; }
        // start 0-100: crossing 2 km/h upward after a standstill
        if (this.armed && !this.run0 && prev && prev.speed < 2 && speed >= 2) {
            this.run0 = { t0: crossingTime(prev, cur, 2), peak: speed };
            this.armed = false;
        }
        if (this.run0) {
            this.run0.peak = Math.max(this.run0.peak, speed);
            const elapsed = (t - this.run0.t0) / 1000;
            if (prev && prev.speed < 100 && speed >= 100) {
                const secs = (crossingTime(prev, cur, 100) - this.run0.t0) / 1000;
                events.push(this._record('t0100', secs));
                this._recordPower('t0100', 0, 100, secs);
                this.run0 = null;
            } else if (elapsed > 15 || speed < this.run0.peak - 15 || (elapsed > 2.5 && speed < 10)) {
                this.run0 = null; // aborted / creeping away, not a launch
            }
        }
        // 100-200: any upward crossing of 100 (launch or rolling)
        if (!this.run100 && prev && prev.speed < 100 && speed >= 100) {
            this.run100 = { t0: crossingTime(prev, cur, 100) };
        }
        if (this.run100) {
            const elapsed = (t - this.run100.t0) / 1000;
            if (prev && prev.speed < 200 && speed >= 200) {
                const secs100 = (crossingTime(prev, cur, 200) - this.run100.t0) / 1000;
                events.push(this._record('t100200', secs100));
                this._recordPower('t100200', 100, 200, secs100);
                this.run100 = null;
            } else if (elapsed > 25 || speed < 90) {
                this.run100 = null;
            }
        }
        this.prev = cur;
        return events;
    }
    snapshot(now) {
        return {
            armed: this.armed,
            running0100: this.run0 ? Math.max(0, (now - this.run0.t0) / 1000) : null,
            running100200: this.run100 ? Math.max(0, (now - this.run100.t0) / 1000) : null,
            last: Object.assign({}, this.last), best: Object.assign({}, this.best),
            prevBest: Object.assign({}, this.prevBest),
            massKg: this.massKg, lastPowerHp: this.lastPowerHp,
        };
    }
}

/* ---------------- V8 misfires (Gauges sub-page) ---------------- */

/**
 * Per-cylinder misfire counts for this driving cycle, read via OBD
 * service 06 on-board monitoring (kit ReadOnlyDiag + DidReader.monitor):
 * monitor ids 0xA2..0xA9 = cylinders 1..8 (kit/runtime/dids.js documents
 * 0xA2 = cylinder 1; readonly-diag.js notes M Vitals/Live Data read the
 * engine unit's own misfire counts this way). Each reply record is
 * { tid, unit, value, min, max }.
 *
 * TID semantics: the kit does not document which TID carries the count.
 * SAE J1979 service 06 commonly reports the misfire count under TID
 * 0x0B, so that record is preferred when present; otherwise the first
 * record is taken. The value is treated as a raw count (no unit scaling
 * applied - UaSID scaling for a count is 1 in the standard tables).
 * NONE of this is verified on the user's M8: an unanswered monitor, an
 * empty reply or an implausible value leaves that cylinder at --.
 * Twin-DME note: the S63 has two DMEs (0x12/0x13) and only the primary
 * 0x12 is asked, so it may only report bank 1 (cylinders 1-4); bank 2
 * cells then stay --. The UI says so; data is never labelled all-8
 * verified.
 */
const MISFIRE_MIDS = [0xA2, 0xA3, 0xA4, 0xA5, 0xA6, 0xA7, 0xA8, 0xA9]; // cyl 1..8
/* S63 enhanced-DID misfire counters (public S63 PID table): cyl 1..8 =
 * 4B23 4B40 4B34 4B25 4B31 4B33 4B35 4B32, unsigned 16-bit count.
 * Car check 2026-12-31 (0.31.0): bank 2 answered in full, bank 1 only
 * partially. 0.32.0: EVERY cylinder tries BOTH DMEs, own bank first
 * (cyl 1-4: 0x12 then 0x13; cyl 5-8: 0x13 then 0x12, the order that
 * answered), with a longer 2 s timeout - a slow first answer on the
 * primary DME no longer leaves the cell at --. */
const MISFIRE_DIDS = ['4B23','4B40','4B34','4B25','4B31','4B33','4B35','4B32'].map((did,i)=>{
  const own = i < 4 ? 0x12 : 0x13, other = i < 4 ? 0x13 : 0x12;
  return [own, other].map((ecu)=>({ecu,did,bytes:2,factor:1,offset:0,min:0,max:10000,timeoutMs:2000}));
});
/* Poll order interleaves the banks (1,5,2,6,3,7,4,8) so a slow or
 * silent DME cannot starve one whole bank of fresh counts. */
const MISFIRE_ORDER = [0, 4, 1, 5, 2, 6, 3, 7];
const MISFIRE_TID = 0x0B;      // preferred record: misfire count (unverified)
const MISFIRE_MAX = 10000;     // plausibility cap for one cycle's count

/** Misfire count from one monitor's records06 reply, or null. */
function misfireCountFromRecords(records) {
    if (!Array.isArray(records) || !records.length) return null;
    const rec = records.filter((r) => r && r.tid === MISFIRE_TID)[0] || records[0];
    const v = num(rec && rec.value);
    if (v === null || v < 0 || v > MISFIRE_MAX) return null;
    return Math.round(v);
}

/** Cell colour level: 0 green, 1-9 gold (watch), >=10 red, missing dim. */
function misfireLevel(count) {
    const v = num(count);
    if (v === null) return 'missing';
    if (v >= 10) return 'hot';
    if (v > 0) return 'warn';
    return 'ok';
}

/**
 * Misfire screen state from an array of 8 counts (null = no answer).
 * total is the sum of the cylinders that answered (null when none did);
 * partial flags that some cylinders are missing, so a bank-1-only total
 * is never presented as a whole-engine total.
 */
function misfireState(counts) {
    const cells = [];
    for (let i = 0; i < 8; i++) {
        const v = num(counts && counts[i]);
        const count = v === null || v < 0 || v > MISFIRE_MAX ? null : Math.round(v);
        cells.push({ cyl: i + 1, bank: i < 4 ? 1 : 2, count, level: misfireLevel(count) });
    }
    const known = cells.filter((c) => c.count !== null);
    return {
        cells,
        total: known.length ? known.reduce((a, c) => a + c.count, 0) : null,
        known: known.length,
        partial: known.length > 0 && known.length < 8,
        level: known.length ? misfireLevel(Math.max.apply(null, known.map((c) => c.count))) : 'missing',
    };
}

/** Plausible demo counts: mostly 0, one cylinder with a small count. */
const demoMisfires = () => [0, 0, 3, 0, 0, 0, 1, 0];

/* ---------------- Track Gauges ---------------- */

/**
 * OBD-II PID candidates (service 01, DME 0x12) for the values the vehicle
 * signals do not publish, read via kit ReadOnlyDiag + DidReader. Scaling
 * is the SAE J1979 standard scaling; DidReader min/max reject implausible
 * answers. NONE of these is verified on the user's M8 yet - an unanswered
 * or implausible PID simply leaves the gauge at --.
 * Gearbox oil temp (EGS 0x18), oil pressure and knock correction have no
 * standard OBD PID and no DID known to the kit, so they have NO candidate
 * here: the gauges are wired and show -- until a DID is discovered and
 * verified on the car. Timing advance (PID 0E) is deliberately NOT shown
 * as knock - it is a different value.
 */
const TRACK_PIDS = {
    // intake/charge air temperature, deg C: A - 40. Sensor position
    // (pre/post intercooler) is car-dependent and unverified on the M8.
    chargeAir: [{ ecu: 0x12, obd: '0F', bytes: 1, factor: 1, offset: -40, min: -30, max: 130 }],
    // manifold absolute pressure, kPa absolute: A
    mapKpa: [{ ecu: 0x12, obd: '0B', bytes: 1, factor: 1, offset: 0, min: 10, max: 255 }],
    // barometric pressure, kPa: A (fallback 101 when unanswered)
    baroKpa: [{ ecu: 0x12, obd: '33', bytes: 1, factor: 1, offset: 0, min: 70, max: 110 }],
    // fuel rail pressure, bar: 10 * (256A + B) kPa = 0.1 * raw bar
    fuelRailBar: [{ ecu: 0x12, obd: '23', bytes: 2, factor: 0.1, offset: 0, min: 0, max: 350 }],
    // wideband lambda ratio: (2/65536) * (256A + B); 24/34 measured,
    // 44 commanded equivalence ratio as last resort
    lambda: [
        { ecu: 0x12, obd: '24', bytes: 2, factor: 2 / 65536, offset: 0, min: 0.5, max: 1.6 },
        { ecu: 0x12, obd: '34', bytes: 2, factor: 2 / 65536, offset: 0, min: 0.5, max: 1.6 },
        { ecu: 0x12, obd: '44', bytes: 2, factor: 2 / 65536, offset: 0, min: 0.5, max: 1.6 },
    ],
    voltage: [{ ecu: 0x12, obd: '42', bytes: 2, factor: 0.001, offset: 0, min: 6, max: 18 }],
    gearboxTemp: [
        // EGS ZF 8HP: DA12 bits 0-15, raw-48 C. Answered on the car
        // 2026-12-31 (35 C on Gauges) but a second discovery scan said
        // unavailable: 2 s timeout + wake/retry in main.js (0.32.0).
        { ecu: 0x18, did: 'DA12', bytes: 2, factor: 1, offset: -48, min: -20, max: 160, timeoutMs: 2000 },
        // S63 DME transmission temperature: unsigned char, 0.75*raw-48 C
        { ecu: 0x12, did: '4650', bytes: 1, factor: 0.75, offset: -48, min: -20, max: 160, timeoutMs: 2000 },
        { ecu: 0x13, did: '4650', bytes: 1, factor: 0.75, offset: -48, min: -20, max: 160, timeoutMs: 2000 },
    ],
    oilPressureBar: [
        // S63 DME 4436: actual oil pressure, absolute hPa, u16 -> gauge bar
        { ecu: 0x12, did: '4436', bytes: 2, factor: 0.001, offset: -1, min: -0.2, max: 10, timeoutMs: 1200 },
        { ecu: 0x13, did: '4436', bytes: 2, factor: 0.001, offset: -1, min: -0.2, max: 10, timeoutMs: 1200 },
        // other BMW engines: 42B9 raw mbar gauge pressure
        { ecu: 0x12, did: '42B9', bytes: 2, factor: 0.001, offset: 0, min: 0, max: 10, timeoutMs: 1200 },
    ],
    knockDeg: [],       // knock correction: no standard PID / known DID yet
};

/* PID scaling helpers (pure, unit-tested; raw bytes -> display units). */
const pidIat = (a) => (num(a) === null ? null : a - 40);
const pidBoostBar = (mapKpa, baroKpa) => {
    const m = num(mapKpa); if (m === null) return null;
    const b = num(baroKpa);
    return (m - (b === null ? 101 : b)) / 100;
};
const pidRailBar = (raw16) => (num(raw16) === null ? null : raw16 * 0.1);
const pidLambda = (raw16) => (num(raw16) === null ? null : raw16 * 2 / 65536);

/**
 * Track warning thresholds. level: 'ok' | 'warn' | 'hot' | 'missing'.
 * Temperatures: oil warn >120 hot >135 (M oil lives ~100-120 on track);
 * coolant >105/>115; charge air >45 (power loss starts) >60;
 * gearbox >110/>125. Boost warn >1.9 bar gauge, hot >2.2 (Stage 2 S63
 * runs roughly 1.5-1.7; above that is overboost territory).
 * Oil pressure is judged against rpm: low pressure only matters revving.
 * Fuel rail: dropping under load is the danger (<120 warn, <80 hot bar).
 * Lambda: lean under load (rpm/torque/boost high) >0.92 hot, >0.88 warn;
 * very rich <0.75 warn. Knock correction: 0 good, <=-3 deg hot.
 */
function trackLevel(kind, v, ctx) {
    v = num(v); ctx = ctx || {};
    if (v === null) return 'missing';
    const rpm = num(ctx.rpm) || 0, torque = num(ctx.torque) || 0, boost = num(ctx.boostBar) || 0;
    const underLoad = rpm > 3500 || torque > 400 || boost > 0.8;
    switch (kind) {
        case 'oil': return v > 135 ? 'hot' : v > 120 ? 'warn' : 'ok';
        case 'coolant': return v > 115 ? 'hot' : v > 105 ? 'warn' : 'ok';
        case 'chargeAir': return v > 60 ? 'hot' : v > 45 ? 'warn' : 'ok';
        case 'gearboxTemp': return v > 125 ? 'hot' : v > 110 ? 'warn' : 'ok';
        case 'boostBar': return v > 2.2 ? 'hot' : v > 1.9 ? 'warn' : 'ok';
        case 'oilPressureBar':
            if (rpm > 2500 && v < 2.5) return 'hot';
            if (rpm > 2500 && v < 3.5) return 'warn';
            return 'ok';
        case 'fuelRailBar':
            if (underLoad && v < 80) return 'hot';
            if (underLoad && v < 120) return 'warn';
            return 'ok';
        case 'lambda':
            if (underLoad && v > 0.92) return 'hot';
            if ((underLoad && v > 0.88) || v < 0.75) return 'warn';
            return 'ok';
        case 'knockDeg': return v <= -3 ? 'hot' : v < -0.5 ? 'warn' : 'ok';
        default: return 'ok';
    }
}

/** Plausible demo diagnostics, derived from rpm, only for demo mode. */
function demoTrackData(d) {
    const rpm = num(d && d.rpm) || 850;
    const load = clamp((rpm - 850) / 5800, 0, 1);
    return {
        chargeAir: Math.round(30 + load * 14),
        gearboxTemp: Math.round(84 + load * 14),
        boostBar: Math.round(load * 155) / 100,
        oilPressureBar: Math.round((1.6 + load * 3.4) * 10) / 10,
        fuelRailBar: Math.round(120 + load * 90),
        lambda: load > 0.35 ? 0.84 : 1.0,
        knockDeg: 0, voltage: 14.2,
    };
}

/** Track gauges screen state. diag = diagnostics values (may be missing).
 *  settings (optional, 0.12.0): in-app settings; its redline wins over
 *  the model table for the rpm bar / shift indication. */
function gaugeState(d, model, diag, settings) {
    d = d || {}; diag = diag || {};
    const redline = (settings && num(settings.redline)) || MODELS[model] || 7200;
    const rpm = num(d.rpm);
    const frac = (v, lo, hi) => (v === null ? null : clamp((v - lo) / (hi - lo), 0, 1));
    const g = {
        rpm, redline, rpmFrac: frac(rpm, 0, redline + 800),
        speed: num(d.speed), torque: num(d.torque),
        gear: (d.gear === undefined ? null : d.gear),
        oil: num(d.oil), coolant: num(d.coolant),
        chargeAir: num(diag.chargeAir), gearboxTemp: num(diag.gearboxTemp),
        boostBar: num(diag.boostBar), oilPressureBar: num(diag.oilPressureBar),
        voltage: num(diag.voltage),
        fuelRailBar: num(diag.fuelRailBar), lambda: num(diag.lambda),
        knockDeg: num(diag.knockDeg),
    };
    const ctx = { rpm, torque: num(d.torque), boostBar: g.boostBar };
    g.levels = {};
    ['oil', 'coolant', 'chargeAir', 'gearboxTemp', 'boostBar',
        'oilPressureBar', 'fuelRailBar', 'lambda', 'knockDeg'].forEach((k) => {
        g.levels[k] = trackLevel(k, g[k], ctx);
    });
    g.oilFrac = frac(g.oil, 50, 150);
    g.coolantFrac = frac(g.coolant, 50, 130);
    g.chargeAirFrac = frac(g.chargeAir, 0, 80);
    g.gearboxFrac = frac(g.gearboxTemp, 50, 140);
    return g;
}


/* ---------------- Dyno estimate (0.35.0) ----------------
 * Live estimated power from longitudinal acceleration + settings mass:
 * wheel power = m*a*v + rolling/aero losses, converted to hp. Torque
 * (kgm) is derived from that power at current rpm, so the blue hp and
 * red torque curves stay consistent. This is an estimate, not a dyno:
 * slope, wind, gear shifts and signal smoothing all move it. Only hard
 * acceleration counts; peaks/curve bins are kept for the session and
 * all-time peaks go to Diary. */
class DynoJudge {
    constructor() {
        this.massKg = null; this.prev = null; this.accel = 0;
        this.hp = 0; this.torqueKgm = 0; this.active = false;
        this.peakHp = 0; this.peakHpRpm = 0;
        this.peakTorqueKgm = 0; this.peakTorqueRpm = 0;
        this.curve = {}; // rpm bin (200) -> {rpm,hp,torqueKgm}
        this.savedRun = null; // last run saved with שמירה (persisted via Diary)
        this.compareOn = false; // השוואה: overlay savedRun dashed on the graph
    }
    setMass(kg) { const v = num(kg); this.massKg = v !== null && v > 0 ? v : null; }
    feed(d, t) {
        const speed = num(d && d.speed), rpm = num(d && d.rpm);
        if (speed === null || !this.massKg) { this.active = false; this.hp = 0; this.torqueKgm = 0; return null; }
        let a = null;
        if (this.prev && t > this.prev.t && t - this.prev.t <= 1000) {
            a = ((speed - this.prev.speed) / 3.6) / ((t - this.prev.t) / 1000);
        }
        const gLong = num(d && d.gLong);
        if (gLong !== null && Math.abs(gLong) < 2) {
            const ga = gLong * 9.81;
            a = a === null ? ga : a * 0.55 + ga * 0.45;
        }
        this.prev = { speed, t };
        if (a === null || !isFinite(a)) { this.active = false; return null; }
        a = clamp(a, -8, 8);
        this.accel += (a - this.accel) * 0.35;
        const v = speed / 3.6;
        const lossesW = this.massKg * 9.81 * 0.012 * v + 0.42 * v * v * v;
        let hp = (this.massKg * this.accel * v + lossesW) / 735.5;
        hp = clamp(hp, 0, 1400);
        this.active = speed >= 30 && this.accel >= 1.2 && rpm !== null && rpm >= 2500;
        if (!this.active) { this.hp *= 0.7; if (this.hp < 1) this.hp = 0; this.torqueKgm = 0; return null; }
        this.hp += (hp - this.hp) * 0.45;
        this.torqueKgm = rpm > 0 ? clamp((this.hp * 735.5 / 1000) * 9549 / rpm / 9.80665, 0, 220) : 0;
        const bin = Math.round(rpm / 200) * 200;
        const old = this.curve[bin];
        if (!old || this.hp > old.hp) this.curve[bin] = { rpm: bin, hp: this.hp, torqueKgm: this.torqueKgm };
        let changed = false;
        if (this.hp > this.peakHp) { this.peakHp = this.hp; this.peakHpRpm = rpm; changed = true; }
        if (this.torqueKgm > this.peakTorqueKgm) { this.peakTorqueKgm = this.torqueKgm; this.peakTorqueRpm = rpm; changed = true; }
        return changed ? { hp: this.peakHp, hpRpm: this.peakHpRpm,
            torqueKgm: this.peakTorqueKgm, torqueRpm: this.peakTorqueRpm } : null;
    }
    curveList() {
        return Object.keys(this.curve).map((k) => this.curve[k]).sort((a, b) => a.rpm - b.rpm);
    }
    /* שמירה (0.40.0): snapshot the current run (curve + peaks) as the saved
     * run, then clear the live curve/peaks so the next pull draws a fresh
     * solid curve over the saved dashed one. Returns the run, or null when
     * there is not enough of a pull to save. */
    saveRun(now) {
        const curve = this.curveList();
        if (curve.length < 3 || this.peakHp <= 0) return null;
        this.savedRun = {
            savedAt: now || Date.now(),
            peakHp: Math.round(this.peakHp), peakHpRpm: Math.round(this.peakHpRpm),
            peakTorqueKgm: Math.round(this.peakTorqueKgm * 10) / 10,
            peakTorqueRpm: Math.round(this.peakTorqueRpm),
            curve: curve.map((c) => ({ rpm: Math.round(c.rpm),
                hp: Math.round(c.hp), torqueKgm: Math.round(c.torqueKgm * 10) / 10 })),
        };
        this.curve = {}; this.peakHp = 0; this.peakHpRpm = 0;
        this.peakTorqueKgm = 0; this.peakTorqueRpm = 0;
        this.hp = 0; this.torqueKgm = 0; this.active = false;
        return this.savedRun;
    }
    /* השוואה: toggle the saved-run overlay. False when nothing is saved. */
    toggleCompare() {
        if (!this.savedRun) { this.compareOn = false; return false; }
        this.compareOn = !this.compareOn;
        return true;
    }
    snapshot() {
        return { hp: Math.round(this.hp), torqueKgm: Math.round(this.torqueKgm * 10) / 10,
            active: this.active, accel: this.accel, massKg: this.massKg,
            peakHp: Math.round(this.peakHp), peakHpRpm: Math.round(this.peakHpRpm),
            peakTorqueKgm: Math.round(this.peakTorqueKgm * 10) / 10,
            peakTorqueRpm: Math.round(this.peakTorqueRpm),
            curve: this.curveList(),
            savedRun: this.savedRun, compareOn: this.compareOn,
            canSave: this.curveList().length >= 3 && this.peakHp > 0 };
    }
}

/* Validate a saved dyno run read back from the records file (0.40.0):
 * numbers only, bounded curve, anything malformed -> null. */
function normalizeDynoRun(run) {
    if (!run || !Array.isArray(run.curve)) return null;
    const curve = run.curve.filter((c) => c && isFinite(c.rpm) && isFinite(c.hp) &&
        isFinite(c.torqueKgm) && c.rpm >= 1000 && c.rpm <= 10000)
        .slice(0, 40).map((c) => ({ rpm: Math.round(c.rpm),
            hp: Math.round(c.hp), torqueKgm: Math.round(c.torqueKgm * 10) / 10 }))
        .sort((a, b) => a.rpm - b.rpm);
    if (curve.length < 3) return null;
    const n = (v) => (isFinite(v) ? Math.round(v) : 0);
    return { savedAt: isFinite(run.savedAt) ? run.savedAt : 0,
        peakHp: n(run.peakHp), peakHpRpm: n(run.peakHpRpm),
        peakTorqueKgm: isFinite(run.peakTorqueKgm) ? Math.round(run.peakTorqueKgm * 10) / 10 : 0,
        peakTorqueRpm: n(run.peakTorqueRpm), curve };
}

/* ---------------- M Diary ---------------- */

const emptyRecords = () => ({
    best0100: null, best100200: null, bestDriftScore: 0, bestDriftStars: 0,
    maxSpeed: 0, maxGLat: 0, maxGLong: 0, maxRpm: 0,
    bestDynoHp: 0, bestDynoHpRpm: 0, bestDynoTorqueKgm: 0, bestDynoTorqueRpm: 0,
    dynoSavedRun: null, // last שמירה run (0.40.0), for השוואה overlay
    bestPetzaelLap: null, // מסלול פצאל best lap seconds (manual start line)
});

class Diary {
    constructor(saved) {
        this.allTime = Object.assign(emptyRecords(), saved || {});
        this.allTime.dynoSavedRun = normalizeDynoRun(this.allTime.dynoSavedRun);
        this.session = emptyRecords();
        this.dirty = false; // allTime changed since last save
    }
    _raise(rec, key, value, isAllTime) {
        if (value === null || value === undefined || !isFinite(value)) return;
        if (value > rec[key]) { rec[key] = value; if (isAllTime) this.dirty = true; }
    }
    _lower(rec, key, value, isAllTime) {
        if (value === null || value === undefined || !isFinite(value) || value <= 0) return;
        if (rec[key] === null || value < rec[key]) { rec[key] = value; if (isAllTime) this.dirty = true; }
    }
    feed(d) {
        if (!d) return;
        const speed = num(d.speed), rpm = num(d.rpm);
        const gLat = Math.abs(num(d.gLat) || 0), gLong = Math.abs(num(d.gLong) || 0);
        [this.session, this.allTime].forEach((rec, i) => {
            const all = i === 1;
            if (speed !== null && speed < 400) this._raise(rec, 'maxSpeed', speed, all);
            if (rpm !== null && rpm < 12000) this._raise(rec, 'maxRpm', rpm, all);
            if (gLat < 3) this._raise(rec, 'maxGLat', gLat, all);
            if (gLong < 3) this._raise(rec, 'maxGLong', gLong, all);
        });
    }
    noteLaunch(kind, seconds) {
        const key = kind === 't0100' ? 'best0100' : 'best100200';
        this._lower(this.session, key, seconds, false);
        this._lower(this.allTime, key, seconds, true);
    }
    noteDyno(hp, hpRpm, torqueKgm, torqueRpm) {
        [this.session, this.allTime].forEach((rec, i) => {
            const all = i === 1;
            if (hp > rec.bestDynoHp) { rec.bestDynoHp = hp; rec.bestDynoHpRpm = hpRpm || 0; if (all) this.dirty = true; }
            if (torqueKgm > rec.bestDynoTorqueKgm) { rec.bestDynoTorqueKgm = torqueKgm; rec.bestDynoTorqueRpm = torqueRpm || 0; if (all) this.dirty = true; }
        });
    }
    noteDynoRun(run) {
        this.allTime.dynoSavedRun = normalizeDynoRun(run);
        if (this.allTime.dynoSavedRun) this.dirty = true;
        return this.allTime.dynoSavedRun;
    }
    notePetzael(seconds) {
        this._lower(this.session, 'bestPetzaelLap', seconds, false);
        this._lower(this.allTime, 'bestPetzaelLap', seconds, true);
    }
    noteDrift(score, stars) {
        this._raise(this.session, 'bestDriftScore', score, false);
        this._raise(this.session, 'bestDriftStars', stars, false);
        this._raise(this.allTime, 'bestDriftScore', score, true);
        this._raise(this.allTime, 'bestDriftStars', stars, true);
    }
    serialize() { this.dirty = false; return Object.assign({}, this.allTime); }
}

/* ---------------- Signal Discovery (גילוי אותות) ---------------- */

/**
 * Bounded, read-only discovery scan (0.7.0), run parked from the גילוי
 * screen. It verifies the diagnostic sources the gauges rely on and looks
 * for the three values that still show -- (gearbox oil temp, oil pressure,
 * knock correction). It is NOT a DID brute-force: the kit provides no
 * justified candidate DID for those three (searched kit/runtime: ecus.js
 * only names the units - DME 0x12, DME 2 0x13, EGS 0x18; twin_dme.js
 * confirms the V8 twin-DME addresses), and inventing DID numbers to spray
 * at the bus would be guessing, so the scan reports that honestly and
 * instead verifies everything that CAN be verified read-only:
 *   1. unit discovery (22 F1 50 functional, link.discover())
 *   2. OBD supported-PID bitmaps 00/20/40/60/80 (chain stops when the
 *      next-block bit is clear) on each engine unit found (0x12, plus
 *      0x13 only when discovery actually found it - twin-DME bank 2)
 *   3. each known gauge PID (0F charge air, 0B MAP, 33 baro, 23 fuel
 *      rail, 24/34/44 lambda, 0E timing advance for information only -
 *      never presented as knock), skipped when the bitmap says unsupported
 *   4. service 06 supported monitors (A0) + misfire mids A2-A9 on each
 *      engine unit found (bank 2 verification)
 * Worst case requests: 1 discover + 2 units x (5 bitmaps + 8 PIDs +
 * 1 supported + 8 misfire) = 45. Hard cap DISCOVERY_CAP = 60 requests,
 * paced by ReadOnlyDiag, stop anytime, parked only. Discovery only
 * REPORTS (rows + saved JSON + summary code to photograph); it wires
 * nothing into the gauges - that is a later version after the user sends
 * the results back.
 */
const DISCOVERY_CAP = 80;
const DISCOVERY_PIDS = [0x0F, 0x0B, 0x33, 0x23, 0x24, 0x34, 0x44, 0x0E];
const DISCOVERY_BITMAPS = [0x00, 0x20, 0x40, 0x60, 0x80];
const hex2 = (n) => ('0' + (n & 0xFF).toString(16).toUpperCase()).slice(-2);

/** Decode an OBD supported-PID bitmap: 4 bytes, MSB first, PIDs base+1..base+32. */
function decodeSupportedPids(base, bytes) {
    const out = [];
    if (!Array.isArray(bytes)) return out;
    for (let i = 0; i < 32; i++) {
        const b = bytes[Math.floor(i / 8)];
        if (typeof b === 'number' && (b & (0x80 >> (i % 8)))) out.push(base + i + 1);
    }
    return out;
}

/** Worst-case request count for a scan over the given engine units. */
function discoveryWorstCase(engineUnits) {
    const units = Math.max(1, Math.min(2, (engineUnits || [0x12]).length));
    return 1 + units * (DISCOVERY_BITMAPS.length + DISCOVERY_PIDS.length + 1 + MISFIRE_MIDS.length);
}

/** Parked gate: 'ok' speed 0, 'moving' speed > 0, 'unknown' no speed signal. */
function parkedCheck(speed) {
    const v = num(speed);
    if (v === null) return 'unknown';
    return v > 0 ? 'moving' : 'ok';
}

/** Decode one known PID's data bytes to a display value, or null. */
function decodeDiscoveryPid(pid, bytes) {
    if (!Array.isArray(bytes) || !bytes.length) return null;
    const a = bytes[0], raw16 = bytes.length >= 2 ? bytes[0] * 256 + bytes[1] : null;
    switch (pid) {
        case 0x0F: return pidIat(a);                       // charge/intake air, deg C
        case 0x0B: case 0x33: return a;                    // MAP / baro, kPa
        case 0x23: return raw16 === null ? null : pidRailBar(raw16);   // bar
        case 0x24: case 0x34: case 0x44:
            return raw16 === null ? null : pidLambda(raw16);           // lambda ratio
        case 0x0E: return a / 2 - 64;                      // timing advance, deg (info only)
        default: return null;
    }
}

/**
 * Result rows in display order. status: 'found' | 'partial' | 'missing' |
 * 'pending'. detail is a short Latin/digits string (ECU + PID/DID + value)
 * the user can photograph; name is Hebrew.
 */
const DISCOVERY_TARGETS = [
    ['units', 'יחידות שנמצאו'],
    ['dme2', 'מחשב מנוע שני'],
    ['chargeAir', 'טמפרטורת קולר'],
    ['boost', 'גדישה'],
    ['fuelRail', 'לחץ דלק'],
    ['lambda', 'למדה'],
    ['timing', 'קידום הצתה (מידע)'],
    ['misfire1', 'מיספיירים בנק 1'],
    ['misfire2', 'מיספיירים בנק 2'],
    ['gearboxTemp', 'שמן גיר'],
    ['oilPressure', 'לחץ שמן'],
    ['knock', 'נוק'],
];
const discoveryRows = () => DISCOVERY_TARGETS.map((t) => ({
    key: t[0], name: t[1], status: 'pending', detail: '',
}));

/** Compact summary code to photograph/send: one F/P/- letter per row. */
function discoverySummaryCode(rows) {
    const letter = { found: 'F', partial: 'P', missing: '-', pending: '?' };
    return 'MJ7:' + (rows || []).map((r) => letter[r.status] || '?').join('');
}

/** Plausible demo scan results (tagged הדגמה in the UI, never saved as real). */
function demoDiscoveryRows() {
    const rows = discoveryRows();
    const set = (key, status, detail) => {
        const r = rows.filter((x) => x.key === key)[0];
        if (r) { r.status = status; r.detail = detail; }
    };
    set('units', 'found', '18 units');
    set('dme2', 'found', 'ECU 13');
    set('chargeAir', 'found', '12 PID 0F = 41C');
    set('boost', 'found', '12 PID 0B = 252kPa');
    set('fuelRail', 'found', '12 PID 23 = 205bar');
    set('lambda', 'found', '12 PID 24 = 0.84');
    set('timing', 'found', '12 PID 0E = 12deg');
    set('misfire1', 'found', '12 A2-A5 ok');
    set('misfire2', 'partial', '13 A6-A9 partial');
    set('gearboxTemp', 'partial', 'EGS 18 found, no DID');
    set('oilPressure', 'missing', 'no candidate');
    set('knock', 'missing', 'no candidate');
    return rows;
}

/* ---------------- Fault codes (תקלות, read-only) ---------------- */

/**
 * Fault reading (0.7.0), READ ONLY. Services sent, exactly:
 *   UDS 0x19 sub-function 0x02 (reportDTCByStatusMask, mask 0xFF) per unit
 *   OBD 0x03 (stored DTCs) + 0x07 (pending DTCs) as fallback on engine
 *   units (0x12/0x13) only when 19 02 gets no usable reply.
 * NEVER sent: 0x14 clear, 0x10 sessions, 0x27 security, 0x2E writes,
 * 0x31 routines, or anything else. kit ReadOnlyDiag whitelists only
 * 0x22/0x01/0x06/0x09, so DTC reads go through kit Diag directly behind
 * faultRequestAllowed() below - a local whitelist that throws/blocks
 * everything except the three reads above (unit-tested, incl. 0x14).
 * Descriptions (0.33.0) come only from the Hebrew dictionary below
 * (faultDetail): exact BMW codes seen on the owner's car + standard
 * SAE OBD codes. Anything else gets a general unit/status explanation
 * that says so - never an invented description. Full detail: ISTA.
 */
function faultRequestAllowed(sid, data) {
    const d = Array.isArray(data) ? data : [];
    if (sid === 0x19) return d.length === 2 && d[0] === 0x02;      // 19 02 <mask>
    if (sid === 0x03 || sid === 0x07) return d.length === 0;        // OBD stored/pending
    return false;                                                   // 14 clear etc: blocked
}

/** ISO 15031 DTC format from the first two bytes: 03 01 -> "P0301". */
function formatDtc(b0, b1) {
    const letters = ['P', 'C', 'B', 'U'];
    const letter = letters[(b0 >> 6) & 3];
    const d1 = (b0 >> 4) & 3;
    const hex = (n) => '0123456789ABCDEF'[n & 0xF];
    return letter + d1 + hex(b0) + hex(b1 >> 4) + hex(b1);
}

/* Owner request (0.28.0): Faults shows only faults that actually popped -
 * active (testFailed 0x01, red), confirmed (0x08) and pending (0x04,
 * yellow). Stored / warning-only / no-status records (2,897 of 2,949 on
 * the owner's M8) are hidden, and the summary counts the filtered list.
 * The same bits are the 19 02 request mask, so units that honour it never
 * send the stored catalogue at all; visibleFaults() still filters units
 * that ignore the mask. */
const FAULT_STATUS_MASK = 0x0D;   // testFailed | pendingDTC | confirmedDTC
function faultVisible(f) {
    if (!f) return false;
    if (typeof f.status === 'number') return (f.status & FAULT_STATUS_MASK) !== 0;
    return f.statusHe === 'פעיל' || f.statusHe === 'מאושר' || f.statusHe === 'ממתין';
}
function faultRank(f) {
    const s = typeof f.status === 'number' ? f.status : 0;
    if ((s & 0x01) || f.statusHe === 'פעיל') return 0;
    if ((s & 0x08) || f.statusHe === 'מאושר') return 1;
    return 2;
}
/** Filtered + sorted (active, confirmed, pending; then ECU/code) copy. */
function visibleFaults(list) {
    return (list || []).filter(faultVisible).slice().sort((a, b) =>
        faultRank(a) - faultRank(b) ||
        ((a.ecu || 0) - (b.ecu || 0)) ||
        String(a.raw || a.code || '').localeCompare(String(b.raw || b.code || '')));
}

/* New-faults window: identity of a fault across scans is ECU + raw BMW
 * code (generic P-code kept as-is for OBD-only rows). Status is not part
 * of the identity, so a known fault turning active is not "new" again.
 * prev === null means no saved previous scan: first scan is the baseline
 * and nothing pops up. Read-only comparison of already-read rows. */
function faultKey(f) {
    return ((f && f.ecu) || 0) + '|' + String((f && (f.raw || f.code)) || '');
}
function newFaults(prev, curr) {
    if (!prev) return [];
    const seen = {};
    prev.forEach((f) => { seen[faultKey(f)] = 1; });
    return visibleFaults(curr || []).filter((f) => !seen[faultKey(f)]);
}

/** Hebrew status label from a UDS DTC status byte (ISO 14229 bits). */
function dtcStatusHe(status) {
    const s = status & 0xFF;
    if (s & 0x01) return 'פעיל';            // testFailed
    if (s & 0x08) return 'מאושר';           // confirmedDTC
    if (s & 0x04) return 'ממתין';           // pendingDTC
    if (s & 0x80) return 'נורת אזהרה';      // warningIndicatorRequested
    if (s & 0x20) return 'היה פעיל';        // testFailedSinceLastClear
    return 'שמור';
}

/**
 * Parse a UDS 19 02 reply: 59 02 <statusAvailabilityMask> then records of
 * 3-byte DTC + 1 status byte. Returns [{code, raw, status, statusHe}] or
 * null when the reply is not a positive 59 02. All-zero DTCs are padding.
 */
function parseDtcReport(bytes) {
    if (!Array.isArray(bytes) || bytes.length < 3 || bytes[0] !== 0x59 || bytes[1] !== 0x02) return null;
    const out = [];
    for (let i = 3; i + 3 < bytes.length; i += 4) {
        const b0 = bytes[i], b1 = bytes[i + 1], b2 = bytes[i + 2], st = bytes[i + 3];
        if (b0 === 0 && b1 === 0 && b2 === 0) continue;
        out.push({
            code: formatDtc(b0, b1),
            raw: hex2(b0) + hex2(b1) + hex2(b2),
            status: st, statusHe: dtcStatusHe(st),
        });
    }
    return out;
}

/**
 * Parse an OBD 03/07 reply: 43/47 then DTC byte pairs (some units prefix a
 * count byte; detected when it matches the remaining pair count).
 * Status is implied: 03 = מאושר, 07 = ממתין.
 */
function parseObdDtcs(bytes, sid) {
    const expect = sid === 0x07 ? 0x47 : 0x43;
    if (!Array.isArray(bytes) || !bytes.length || bytes[0] !== expect) return null;
    let rest = bytes.slice(1);
    if (rest.length >= 3 && rest.length % 2 === 1 && rest[0] * 2 === rest.length - 1) {
        rest = rest.slice(1);               // count byte prefix
    }
    const out = [];
    for (let i = 0; i + 1 < rest.length; i += 2) {
        if (rest[i] === 0 && rest[i + 1] === 0) continue;
        out.push({
            code: formatDtc(rest[i], rest[i + 1]),
            raw: hex2(rest[i]) + hex2(rest[i + 1]),
            status: sid === 0x07 ? 0x04 : 0x08,
            statusHe: sid === 0x07 ? 'ממתין' : 'מאושר',
        });
    }
    return out;
}

/**
 * Fault-scan outcome -> phase + clear Hebrew status (0.27.0). A scan that
 * found no units, or whose units none answered, is a failure with a reason
 * and a next step - never "done, no faults". Partial scans say how many
 * units answered. Read-only either way; nothing here clears anything.
 */
function faultOutcome(units, scanned) {
    const u = Math.max(0, units | 0), s = Math.max(0, Math.min(u, scanned | 0));
    if (!u) return { phase: 'stopped', message: 'לא נמצאו יחידות בקרה · בדוק סוויץ׳ דלוק ונסה שוב' };
    if (!s) return { phase: 'stopped', message: 'אף יחידה לא ענתה · בדוק סוויץ׳/מנוע דלוק ונסה שוב' };
    if (s < u) return { phase: 'done', message: 'נסרקו ' + s + ' מתוך ' + u + ' יחידות · ' + (u - s) + ' לא ענו' };
    return { phase: 'done', message: '' };
}

/** Plausible demo faults (tagged הדגמה in the UI, never saved as real). */
function demoFaults() {
    return [
        { ecu: 0x12, name: 'DME engine', code: 'P0301', raw: '030100', status: 0x09, statusHe: 'פעיל' },
        { ecu: 0x12, name: 'DME engine', code: 'P0171', raw: '017100', status: 0x08, statusHe: 'מאושר' },
        { ecu: 0x18, name: 'EGS gearbox', code: 'U0100', raw: 'C10000', status: 0x04, statusHe: 'ממתין' },
        { ecu: 0x29, name: 'DSC brakes', code: 'C0035', raw: '403500', status: 0x08, statusHe: 'מאושר' },
    ];
}

/* Fault detail in Hebrew (0.33.0): tap a fault row -> card with code /
 * unit / status / explanation / severity / what to check, like the
 * owner's preview. The dictionary holds ONLY codes we can stand behind:
 * exact BMW codes read on the owner's M8 (ISTA 2026-12-15) and standard
 * SAE J2012 OBD codes (P/C/B/U families). An unknown code is NOT given
 * an invented meaning: the card says there is no exact explanation in
 * the dictionary and explains only what the unit + status mean, with
 * ISTA as the next step. Severity is a triage hint from status + unit,
 * labelled as such, not a BMW classification. Read-only: this only
 * formats a fault that was already read. */
const FAULT_UNIT_HE = {
    DME: 'מנוע', EGS: 'תיבת הילוכים', DSC: 'בקרת יציבות ובלמים',
    BDC: 'מרכב וחשמל', ATM: 'תקשורת ומיקום', TCB: 'תקשורת ומיקום',
    PDC: 'חיישני חניה', USS: 'חיישני חניה', KOMBI: 'לוח מחוונים',
    IHKA: 'מיזוג אוויר', EPS: 'הגה חשמלי', VTG: 'תיבת טרנספר',
    KAFAS: 'מצלמת עזר נהג', FRR: 'רדאר קדמי', SRR: 'רדאר צד',
    ACSM: 'כריות אוויר ובטיחות', FLM: 'פנס', FZD: 'גג ומרכז תקרה',
    GWS: 'בורר הילוכים', ZBE: 'בקר iDrive', RAM: 'מערכת שמע',
    VDP: 'בולמים אדפטיביים', HKFM: 'דלת תא מטען', ICAM: 'מצלמות',
    SAS: 'חיישני עזר נהג', DCS: 'מצלמת נהג', Head: 'יחידת ראש ומולטימדיה',
};
/* [explanation, severity, what to check] - exact BMW raw codes. */
const FAULT_EXACT = {
    '026180': ['תעודות החיבור לשרת BMW לא מוכנות. האפליקציה וההנעה מרחוק לא יתחברו',
        'בינונית - לא עוצר נסיעה', 'Provisioning לישראל אצל מומחה, לא החלפת מחשב קודם'],
    '803269': ['חיישן חניה קדמי חסום או שבור. החיישן לא רואה ומערכת החניה מוגבלת',
        'בינונית - עזר נהג מוגבל', 'בדוק את החיישן הקדמי בעין: שבר, לכלוך או צבע עליו'],
    '030E08': ['מצבר הרכב חלש. מתח נמוך יכול להקפיץ תקלות נוספות במחשבים אחרים',
        'בינונית - לטעון ולבדוק', 'טען את המצבר ובדוק מתח וגיל מצבר לפני החלפת חלקים'],

    '026003': ['בדיקת SWT חיצונית בלוח המחוונים לא עברה. תנאי הבדיקה לקידוד לא התקיים',
        'נמוכה - קידוד, לא עוצר נסיעה', 'לבדוק קידוד/FSC של הלוח ב־E-Sys, לא להחליף לוח קודם', 'לוח מחוונים: בדיקת SWT חיצונית'],
    '026004': ['בדיקה פנימית של SWT בלוח המחוונים נכשלה. קידוד או רישיון פנימי לא תקין',
        'נמוכה - קידוד, לא עוצר נסיעה', 'לבדוק קידוד/FSC של הלוח ב־E-Sys, לא להחליף לוח קודם', 'לוח מחוונים: בדיקת SWT פנימית'],
    '023703': ['תנאי בדיקת SWT חיצונית לא התקיים במחשב זה',
        'נמוכה - קידוד, לא עוצר נסיעה', 'לבדוק קידוד/FSC של המחשב ב־E-Sys', 'בדיקת SWT חיצונית'],
    '023704': ['בדיקה פנימית של SWT נכשלה במחשב זה',
        'נמוכה - קידוד, לא עוצר נסיעה', 'לבדוק קידוד/FSC של המחשב ב־E-Sys', 'בדיקת SWT פנימית'],
    '026080': ['תעודות החיבור של לוח המחוונים לא מוכנות. חיבור מאובטח לשרת לא הושלם',
        'בינונית - לא עוצר נסיעה', 'Provisioning/תעודות אצל מומחה עם גישה לשרת BMW', 'לוח מחוונים: תעודות לא מוכנות'],
    '026372': ['תקלה בתקשורת Ethernet מאובטחת של יחידת הראש. חיבור פנימי בין מחשבים לא תקין',
        'בינונית - מולטימדיה מוגבלת', 'לבדוק מתח, כבלי Ethernet וקידוד יחידת הראש ב־ISTA', 'יחידת ראש: תקשורת מאובטחת'],
    '03179A': ['חיבור Apple CarPlay מוגבל ביחידת הראש. CarPlay עלול להתנתק או לא לעלות',
        'נמוכה - לא עוצר נסיעה', 'למחוק ולחבר מחדש את הטלפון, לבדוק Wi-Fi/Bluetooth ועדכון תוכנה', 'יחידת ראש: CarPlay מוגבל'],
    '030E06': ['ניהול החשמל צמצם או כיבה צרכן חשמל כדי להגן על המצבר. מתח/עומס חשמלי לא תקין',
        'בינונית - לטעון ולבדוק', 'טען מצבר, בדוק מתח, טעינה וצרכנים שנשארים דלוקים', 'ניהול חשמל: צרכן צומצם'],
    '482136': ['רדאר ה־ACC הקדמי לא מכוון. הזווית שלו מחוץ לטווח ולכן בקרת השיוט האדפטיבית מוגבלת',
        'בינונית - עזר נהג מוגבל', 'בדוק גריל/תושבת רדאר שנפגעו, ואז כיול רדאר ב־ISTA', 'רדאר קדמי: לא מכוון'],
    'DE8C5E': ['סירנת האזעקה SINE לא עונה על קו LIN. האזעקה עלולה לא לצפצף או לפעול סתם',
        'נמוכה - אזעקה מוגבלת', 'בדוק חיווט ומתח לסירנה, לרוב סוללה פנימית חלשה בסירנה', 'סירנת אזעקה לא עונה'],
    '801A4C': ['מתח פנימי נמוך בסירנת האזעקה SINE. הסוללה הפנימית חלשה',
        'נמוכה - אזעקה מוגבלת', 'לרוב החלפת סירנה, אחרי בדיקת מתח וחיווט', 'סירנה: מתח פנימי נמוך'],
    '801A50': ['מעגל סירנת האזעקה לא תקין',
        'נמוכה - אזעקה מוגבלת', 'בדוק חיווט, מתח וסירנה עצמה', 'סירנה: מעגל לא תקין'],
    '801A55': ['האזעקה הופעלה ונרשמה בזיכרון. זה תיעוד אירוע, לא בהכרח תקלה',
        'נמוכה - תיעוד בלבד', 'בדוק אם הייתה הפעלת אזעקה אמיתית או סתם', 'אזעקה הופעלה'],
    'B7F341': ['סוללת החירום של מערכת שיחת החירום תקולה. SOS עלול לא לעבוד בלי מתח רכב',
        'בינונית - SOS מוגבל', 'להחליף סוללת חירום ב־TCB/ATM ולבדוק ב־ISTA', 'סוללת חירום SOS תקולה'],
    'B7F343': ['הגיע מועד החלפת סוללת החירום של שיחת החירום לפי זמן/טעינה',
        'בינונית - SOS מוגבל', 'להחליף סוללת חירום ב־TCB/ATM', 'סוללת חירום SOS להחלפה'],
    '804415': ['סוללת מפתח הרכב חלשה. המפתח עלול להפסיק לעבוד בקרוב',
        'נמוכה - להחליף סוללה', 'החלף סוללה במפתח ובדוק שהתקלה לא חוזרת'],
};
/* Standard SAE OBD codes (the code column, e.g. P0301). */
const FAULT_CODE = {
    P0300: ['החטאות הצתה במספר צילינדרים. המנוע לא שורף כמו שצריך',
        'גבוהה - לא ללחוץ חזק', 'מצתים, סלילי הצתה, דלק ודחיסה - לבדוק בקרוב'],
    P0171: ['תערובת ענייה בבנק 1: יותר מדי אוויר או פחות מדי דלק',
        'בינונית - לבדוק בקרוב', 'דליפת אוויר, חיישן אוויר, לחץ דלק וחיישן חמצן'],
    P0174: ['תערובת ענייה בבנק 2: יותר מדי אוויר או פחות מדי דלק',
        'בינונית - לבדוק בקרוב', 'דליפת אוויר, חיישן אוויר, לחץ דלק וחיישן חמצן'],
    P0172: ['תערובת עשירה בבנק 1: יותר מדי דלק או פחות מדי אוויר',
        'בינונית - לבדוק בקרוב', 'חיישן אוויר, לחץ דלק, מזרקים וחיישן חמצן'],
    P0175: ['תערובת עשירה בבנק 2: יותר מדי דלק או פחות מדי אוויר',
        'בינונית - לבדוק בקרוב', 'חיישן אוויר, לחץ דלק, מזרקים וחיישן חמצן'],
    P0420: ['יעילות הממיר הקטליטי בבנק 1 מתחת לסף. פליטה לא נקייה',
        'בינונית - לא עוצר נסיעה', 'חיישני חמצן לפני ואחרי הממיר, ומצב הממיר עצמו'],
    P0430: ['יעילות הממיר הקטליטי בבנק 2 מתחת לסף. פליטה לא נקייה',
        'בינונית - לא עוצר נסיעה', 'חיישני חמצן לפני ואחרי הממיר, ומצב הממיר עצמו'],
    P0128: ['נוזל הקירור לא מגיע לטמפרטורת עבודה. לרוב טרמוסטט פתוח',
        'בינונית - לבדוק בקרוב', 'טרמוסטט, מפלס נוזל קירור וחיישן טמפרטורה'],
    P0520: ['מעגל חיישן לחץ השמן לא תקין. הקריאה לא אמינה',
        'גבוהה - לוודא לחץ שמן', 'חיווט וחיישן לחץ שמן, ולוודא לחץ שמן אמיתי'],
    P0562: ['מתח מערכת נמוך. מצבר חלש או טעינה חלשה',
        'בינונית - לטעון ולבדוק', 'מצבר, אלטרנטור וחיבורי הארקה'],
    P0563: ['מתח מערכת גבוה מדי. חשש לטעינת יתר',
        'בינונית - לבדוק בקרוב', 'אלטרנטור ווסת מתח, וחיבורי מצבר'],
    P0700: ['מחשב הגיר ביקש להדליק נורת תקלה. יש תקלת גיר נוספת',
        'גבוהה - לבדוק גיר', 'לקרוא את תקלות הגיר עצמן ב־ISTA'],
    U0100: ['איבוד תקשורת עם מחשב המנוע. מחשב אחר לא שומע אותו',
        'גבוהה - לבדוק בקרוב', 'מתח, הארקה וחיווט תקשורת בין המחשבים'],
    U0101: ['איבוד תקשורת עם מחשב הגיר. מחשב אחר לא שומע אותו',
        'גבוהה - לבדוק בקרוב', 'מתח, הארקה וחיווט תקשורת בין המחשבים'],
    U0121: ['איבוד תקשורת עם מחשב הבלמים והיציבות',
        'גבוהה - עזר נהג מוגבל', 'מתח, הארקה וחיווט למחשב הבלמים'],
    C0035: ['חיישן מהירות גלגל קדמי שמאלי לא תקין או אות לא סביר',
        'בינונית - עזר נהג מוגבל', 'חיישן, חיווט וטבעת שיניים בגלגל הקדמי שמאלי'],
    C0040: ['חיישן מהירות גלגל קדמי ימני לא תקין או אות לא סביר',
        'בינונית - עזר נהג מוגבל', 'חיישן, חיווט וטבעת שיניים בגלגל הקדמי ימני'],
    C0045: ['חיישן מהירות גלגל אחורי שמאלי לא תקין או אות לא סביר',
        'בינונית - עזר נהג מוגבל', 'חיישן, חיווט וטבעת שיניים בגלגל האחורי שמאלי'],

    P0087: ['לחץ דלק במסילה נמוך מדי. המנוע עלול לאבד כוח או להיכבות','גבוהה - לא ללחוץ חזק','משאבת דלק, פילטר, חיישן לחץ ומזרקים דולפים','לחץ דלק נמוך'],
    P0088: ['לחץ דלק במסילה גבוה מדי','גבוהה - לבדוק בקרוב','חיישן לחץ דלק, וסת/משאבה וחיווט','לחץ דלק גבוה'],
    P0190: ['מעגל חיישן לחץ הדלק לא תקין. הקריאה לא אמינה','גבוהה - לא ללחוץ חזק','חיווט וחיישן לחץ דלק','חיישן לחץ דלק'],
    P0234: ['גדישת יתר: לחץ הטורבו גבוה מהיעד','גבוהה - לא ללחוץ חזק','שסתום ווסטגייט, צנרת ואקום/לחץ וחיישן גדישה','גדישת יתר'],
    P0299: ['גדישה נמוכה מהיעד. דליפת גדישה או טורבו חלש','בינונית - כוח מוגבל','צנרת גדישה, אינטרקולר, ווסטגייט ודליפות אוויר','גדישה נמוכה'],
    P0335: ['אות חיישן גל הארכובה חסר או לא תקין. המנוע עלול לא להניע','גבוהה - עלול לא להניע','חיישן קרנק, חיווט וטבעת שיניים','חיישן גל ארכובה'],
    P0340: ['אות חיישן גל הזיזים בבנק 1 לא תקין','גבוהה - לבדוק בקרוב','חיישן קאמשפט, חיווט ותזמון','חיישן גל זיזים'],
    P0365: ['אות חיישן גל הזיזים בבנק 2 לא תקין','גבוהה - לבדוק בקרוב','חיישן קאמשפט, חיווט ותזמון','חיישן גל זיזים'],
    P0500: ['אות מהירות הרכב חסר או לא סביר','בינונית - עזר נהג מוגבל','חיישני מהירות גלגל וחיווט','חיישן מהירות רכב'],
    P0606: ['תקלה פנימית במחשב המנוע','גבוהה - לבדוק בקרוב','מתח והארקות למחשב, אחר כך ISTA','מחשב מנוע פנימי'],
    P0638: ['בקרת המצערת מחוץ לטווח. כוח המנוע עלול להיות מוגבל','גבוהה - כוח מוגבל','מצערת, חיווט ולימוד מצערת','בקרת מצערת'],
    P0741: ['ממיר המומנט בגיר לא ננעל כמו שצריך','גבוהה - לבדוק גיר','שמן גיר, סולנואיד נעילת ממיר וקלאץ׳ ממיר','נעילת ממיר מומנט'],
    P0850: ['מעגל מתג ניוטרל/חניה לא תקין','בינונית - לבדוק בקרוב','מתג מצב הילוכים וחיווט','מתג ניוטרל'],
    C0050: ['חיישן מהירות גלגל אחורי ימני לא תקין או אות לא סביר',
        'בינונית - עזר נהג מוגבל', 'חיישן, חיווט וטבעת שיניים בגלגל האחורי ימני'],
};
/* Standard OBD families by pattern (still SAE meanings, not guesses). */
function faultPattern(code) {
    let m = /^P030([1-8])$/.exec(code);
    if (m) return ['החטאת הצתה בצילינדר ' + m[1] + ' לפי הקוד. הצילינדר לא שורף כמו שצריך',
        'גבוהה - לא ללחוץ חזק', 'מצת וסליל של הצילינדר, אחר כך מזרק ודחיסה'];

    m = /^P020([1-9])$/.exec(code) || /^P021([0-2])$/.exec(code);
    if (m) { const cyl = code === 'P0210' ? 10 : code === 'P0211' ? 11 : code === 'P0212' ? 12 : Number(m[1]);
        return ['מעגל מזרק צילינדר ' + cyl + ' לא תקין. המזרק עלול לא להזריק',
        'גבוהה - לא ללחוץ חזק', 'חיווט ומזרק של צילינדר ' + cyl, 'מזרק צילינדר ' + cyl]; }
    m = /^P035([1-8])$/.exec(code);
    if (m) return ['מעגל סליל הצתה צילינדר ' + m[1] + ' לא תקין',
        'גבוהה - לא ללחוץ חזק', 'סליל, מצת וחיווט של צילינדר ' + m[1], 'סליל הצתה ' + m[1]];
    if (/^P013[0-9]$/.test(code) || /^P014[0-9]$/.test(code) || /^P015[0-9]$/.test(code) || /^P016[0-9]$/.test(code))
        return ['חיישן חמצן או חימום חיישן חמצן לא תקין. תערובת הדלק עלולה להיות לא מדויקת',
            'בינונית - לבדוק בקרוב', 'חיישן חמצן, חיווט ודליפות פליטה', 'חיישן חמצן'];
    if (/^P032[5-9]$/.test(code) || /^P033[0-4]$/.test(code))
        return ['חיישן נקישות לא תקין. המחשב לא שומע נקישות כמו שצריך',
            'בינונית - לא ללחוץ חזק', 'חיישן נקישות וחיווט, ובדוק דלק/הצתה', 'חיישן נקישות'];
    if (/^P07[0-9][0-9]$/.test(code))
        return ['תקלת גיר לפי משפחת הקוד. פירוט מדויק צריך את קוד הגיר עצמו',
            'גבוהה - לבדוק גיר', 'לקרוא תקלות גיר ב־ISTA ולבדוק שמן גיר', 'תקלת גיר'];
    if (/^P044[0-6]$/.test(code) || code === 'P0455' || code === 'P0456')
        return ['תקלה במערכת אדי הדלק: דליפה או שסתום שלא עובד',
            'נמוכה - לא עוצר נסיעה', 'פקק דלק, צנרת אדים ושסתום אוורור מיכל'];
    if (/^P011[6-9]$/.test(code))
        return ['חיישן טמפרטורת נוזל הקירור: אות לא תקין או לא סביר',
            'בינונית - לבדוק בקרוב', 'חיישן טמפרטורה, חיווט ומפלס נוזל קירור'];
    if (/^P010[0-3]$/.test(code))
        return ['חיישן כמות האוויר: אות לא תקין או לא סביר',
            'בינונית - לבדוק בקרוב', 'חיישן אוויר, פילטר אוויר ודליפות בצנרת'];
    if (code === 'P0110' || code === 'P0111' || code === 'P0112' || code === 'P0113')
        return ['חיישן טמפרטורת אוויר נכנס: אות לא תקין או לא סביר',
            'נמוכה - לבדוק בהזדמנות', 'חיישן טמפרטורת אוויר וחיווט אליו'];
    if (/^P001[0-4]$/.test(code))
        return ['תזמון גל הזיזים לא במקום: מערכת התזמון המשתנה לא מגיעה ליעד',
            'בינונית - לבדוק בקרוב', 'מפלס ומצב שמן מנוע, שסתומי תזמון ושרשרת'];
    if (/^P052[1-3]$/.test(code))
        return ['לחץ שמן מנוע מחוץ לטווח או אות חיישן לא סביר',
            'גבוהה - לוודא לחץ שמן', 'מפלס שמן, חיישן לחץ שמן ולחץ אמיתי במד'];
    if (/^U0/.test(code))
        return ['תקלת תקשורת בין מחשבי הרכב. מחשב אחד לא שומע מחשב אחר',
            'בינונית - תלוי במחשב', 'מתח מצבר, הארקות וחיווט תקשורת'];
    if (/^C0/.test(code))
        return ['תקלת שלדה או בלמים לפי משפחת הקוד, בלי פירוט מדויק במילון',
            'בינונית - עזר נהג מוגבל', 'לקרוא פירוט מלא ב־ISTA לפני החלפת חלקים'];
    if (/^B0/.test(code))
        return ['תקלת מרכב או חשמל לפי משפחת הקוד, בלי פירוט מדויק במילון',
            'נמוכה - תלוי בתקלה', 'לקרוא פירוט מלא ב־ISTA לפני החלפת חלקים'];
    return null;
}

/* BMW raw-code families seen on the owner's car / Fault Scanner.
 * Only broad system meanings we can stand behind - the exact text for
 * an unknown raw code still needs ISTA, and the card says so. */
function faultRawPattern(raw, unitCode) {
    if (/^026[0-9A-F]{3}$/.test(raw) && /^(KOMBI|ATM|TCB|Head)$/.test(unitCode))
        return ['תקלת קידוד, תעודות או תקשורת מאובטחת במחשב זה, בלי פירוט מדויק במילון',
            'בינונית - לא עוצר נסיעה', 'לבדוק ב־ISTA/E-Sys קידוד, FSC ותעודות לפני החלפת מחשב', 'קידוד/תעודות'];
    if (/^030E[0-9A-F]{2}$/.test(raw))
        return ['תקלת ניהול חשמל או מצבר. מתח נמוך מקפיץ תקלות במחשבים נוספים',
            'בינונית - לטעון ולבדוק', 'טען מצבר ובדוק מתח, טעינה והארקות', 'ניהול חשמל/מצבר'];
    if (/^4821[0-9A-F]{2}$/.test(raw))
        return ['תקלת רדאר ACC קדמי או כיול רדאר, בלי פירוט מדויק במילון',
            'בינונית - עזר נהג מוגבל', 'בדוק גריל ותושבת רדאר, ואז כיול ב־ISTA', 'רדאר ACC קדמי'];
    if (/^8032[0-9A-F]{2}$/.test(raw))
        return ['תקלת חיישן חניה אולטרסוני, בלי פירוט מדויק במילון',
            'בינונית - חניה מוגבלת', 'בדוק חיישני חניה בעין: שבר, לכלוך, צבע וחיווט', 'חיישן חניה'];
    if (/^8044[0-9A-F]{2}$/.test(raw))
        return ['תקלת מפתח או גישה לרכב, בלי פירוט מדויק במילון',
            'נמוכה - לבדוק מפתח', 'החלף סוללת מפתח ובדוק מפתח שני', 'מפתח/גישה'];
    if (/^801A[0-9A-F]{2}$/.test(raw) || /^DE8C[0-9A-F]{2}$/.test(raw))
        return ['תקלת אזעקה או סירנת SINE, בלי פירוט מדויק במילון',
            'נמוכה - אזעקה מוגבלת', 'בדוק סירנה, מתח וחיווט LIN', 'אזעקה/SINE'];
    if (/^B7F3[0-9A-F]{2}$/.test(raw))
        return ['תקלת מערכת שיחת חירום או סוללת החירום שלה',
            'בינונית - SOS מוגבל', 'בדוק סוללת חירום ו־TCB/ATM ב־ISTA', 'שיחת חירום SOS'];
    return null;
}
/** Detail card data for one fault row (already read; never writes). */
function faultDetail(f) {
    const row = f || {};
    const raw = String(row.raw || '').toUpperCase();
    const code = String(row.code || '').toUpperCase();
    const unitCode = String(row.name || '').split(' ')[0] || '';
    const unitHe = FAULT_UNIT_HE[unitCode] || '';
    const statusHe = row.statusHe || dtcStatusHe(row.status || 0);
    const hit = FAULT_EXACT[raw] || faultRawPattern(raw, unitCode) || FAULT_CODE[code] || faultPattern(code);
    const critical = ['DME', 'EGS', 'DSC', 'EPS', 'ACSM'].indexOf(unitCode) >= 0;
    const severity = hit ? hit[1]
        : statusHe === 'פעיל' && critical ? 'גבוהה - לבדוק בקרוב'
        : statusHe === 'פעיל' ? 'בינונית - תקלה פעילה עכשיו'
        : statusHe === 'מאושר' ? 'בינונית - תקלה מאושרת בזיכרון'
        : 'נמוכה - ממתינה, לעקוב אם חוזרת';
    return {
        code: code || raw || '–', raw: raw || '–',
        displayCode: raw || code || '–',
        title: hit ? (hit[3] || 'הסבר') : 'תקלה במחשב ' + (unitHe || unitCode || 'הרכב'),
        ecu: typeof row.ecu === 'number' ? hex2(row.ecu) : '–',
        unitCode: unitCode === 'ATM' ? 'ATM / TCB' : unitCode || '–', unitHe, statusHe,
        known: !!hit,
        explanation: hit ? hit[0]
            : 'אין הסבר מדויק במילון לקוד זה. התקלה נרשמה במחשב ' +
              (unitHe || unitCode || 'הרכב') + ' והסטטוס שלה ' + statusHe,
        severity,
        check: hit ? hit[2] : 'צלם את הקוד ובדוק פירוט מלא ב־ISTA לפני החלפת חלקים',
    };
}

/* ---------------- Live Data (לייב דאטה) ---------------- */

/**
 * Full live-data table (0.11.0): every signal we can read, grouped
 * הכל / מנוע / נהיגה / טמפרטורות / דלק ואוויר, paginated 18 rows/page
 * (3 columns x 6). Each row: Hebrew name, live value + unit, session
 * min/max, and update age / source. Unanswered = --, never invented.
 *
 * Sources:
 *  - vehicle signals already wired (rpm, speed, gear, oil/coolant temp,
 *    gLat/gLong, FES torque);
 *  - OBD service 01 PIDs on the primary DME 0x12 via ReadOnlyDiag +
 *    DidReader, SAE J1979 scaling below, polled round-robin ONLY while
 *    the לייב page is active (main.js: one request at a time, ~90 ms
 *    tick; fast values - MAP, lambda, load, throttle, timing, rail,
 *    MAF - repeat in the order, so they refresh roughly every 1-2 s and
 *    the rest every ~3-5 s depending on reply time; 900 ms timeout per
 *    PID so an unsupported PID cannot stall the cycle);
 *  - derived boost = PID 0B MAP - PID 33 barometric (fallback 101 kPa);
 *  - misfire total: NOT polled here (service 06 stays on the misfire
 *    sub-page); the row shows the last total seen there, else -- with
 *    the note בדף מיספיירים;
 *  - gearbox temp / oil pressure / knock: no standard PID and no known
 *    DID (see Track Gauges), rows present with -- עד גילוי so the page
 *    is complete.
 * Twin-DME S63: only 0x12 is asked, so bank-2-flavoured PIDs (trims,
 * O2, lambda 34) are whatever the primary DME reports - unverified on
 * the car, like every PID here. PID 14/15: only byte A (O2 voltage,
 * A/200) is shown; byte B (short-term trim) is not. PID 24/34: only
 * the first two bytes (lambda ratio); the voltage/current bytes are
 * not shown. No listed PID was skipped: every formula is the standard
 * J1979 scaling.
 */
const LIVE_GROUPS = [
    ['all', 'הכל'], ['engine', 'מנוע'], ['drive', 'נהיגה'],
    ['temps', 'טמפרטורות'], ['fuel', 'דלק ואוויר'],
];
const LIVE_PER_PAGE = 15;   // 3 columns x 5 cards (0.26.0 owner 07-Live)

// key, Hebrew name, unit, digits, group, source, PID (hex string or null)
const LIVE_SIGNALS = [
    // מנוע
    ['rpm', 'סל״ד', '', 0, 'engine', 'vehicle', null],
    ['load', 'עומס מנוע', '%', 0, 'engine', 'pid', '04'],
    ['timing', 'קידום הצתה', '°', 1, 'engine', 'pid', '0E'],
    ['throttle', 'מצערת', '%', 0, 'engine', 'pid', '11'],
    ['relThrottle', 'מצערת יחסית', '%', 0, 'engine', 'pid', '45'],
    ['pedalD', 'דוושת גז D', '%', 0, 'engine', 'pid', '49'],
    ['pedalE', 'דוושת גז E', '%', 0, 'engine', 'pid', '4A'],
    ['pedalF', 'דוושת גז F', '%', 0, 'engine', 'pid', '4B'],
    ['torque', 'מומנט', 'Nm', 0, 'engine', 'vehicle', null],
    ['voltage', 'מתח מחשב', 'V', 1, 'engine', 'pid', '42'],
    ['runtime', 'זמן מנוע', 'שנ׳', 0, 'engine', 'pid', '1F'],
    ['milDistance', 'מרחק עם נורה', 'ק״מ', 0, 'engine', 'pid', '21'],
    ['misfireTotal', 'מיספיירים סה״כ', '', 0, 'engine', 'misfire', null],
    ['oilPressureBar', 'לחץ שמן', 'bar', 1, 'engine', 'did', null],
    ['knockDeg', 'נוק', '°', 1, 'engine', 'missing', null],
    // נהיגה
    ['speed', 'מהירות', 'קמ״ש', 0, 'drive', 'vehicle', null],
    ['gear', 'הילוך', '', 0, 'drive', 'vehicle', null],
    ['gLat', 'G לרוחב', 'g', 2, 'drive', 'vehicle', null],
    ['gLong', 'G לאורך', 'g', 2, 'drive', 'vehicle', null],
    ['rpmPid', 'סל״ד OBD', '', 0, 'drive', 'pid', '0C'],
    ['speedPid', 'מהירות OBD', 'קמ״ש', 0, 'drive', 'pid', '0D'],
    // טמפרטורות
    ['oil', 'שמן מנוע', '°C', 0, 'temps', 'vehicle', null],
    ['coolant', 'נוזל קירור', '°C', 0, 'temps', 'vehicle', null],
    ['coolantPid', 'קירור OBD', '°C', 0, 'temps', 'pid', '05'],
    ['oilPid', 'שמן OBD', '°C', 0, 'temps', 'pid', '5C'],
    ['chargeAir', 'טמפרטורת קולר', '°C', 0, 'temps', 'pid', '0F'],
    ['ambient', 'טמפרטורת סביבה', '°C', 0, 'temps', 'pid', '46'],
    ['gearboxTemp', 'שמן גיר', '°C', 0, 'temps', 'did', null],
    // דלק ואוויר
    ['mapKpa', 'לחץ סעפת', 'kPa', 0, 'fuel', 'pid', '0B'],
    ['baroKpa', 'לחץ ברומטרי', 'kPa', 0, 'fuel', 'pid', '33'],
    ['boostBar', 'גדישה', 'bar', 2, 'fuel', 'derived', null],
    ['maf', 'זרימת אוויר', 'g/s', 0, 'fuel', 'pid', '10'],
    ['stft1', 'תיקון קצר בנק 1', '%', 1, 'fuel', 'pid', '06'],
    ['ltft1', 'תיקון ארוך בנק 1', '%', 1, 'fuel', 'pid', '07'],
    ['stft2', 'תיקון קצר בנק 2', '%', 1, 'fuel', 'pid', '08'],
    ['ltft2', 'תיקון ארוך בנק 2', '%', 1, 'fuel', 'pid', '09'],
    ['o2b1', 'חמצן בנק 1', 'V', 2, 'fuel', 'pid', '14'],
    ['o2b2', 'חמצן בנק 2', 'V', 2, 'fuel', 'pid', '15'],
    ['lambda', 'למדה', '', 2, 'fuel', 'pid', '24'],
    ['lambda34', 'למדה 34', '', 2, 'fuel', 'pid', '34'],
    ['lambdaCmd', 'למדה מצווה', '', 2, 'fuel', 'pid', '44'],
    ['fuelRailBar', 'לחץ דלק', 'bar', 0, 'fuel', 'pid', '23'],
    ['fuelLevel', 'כמות דלק', '%', 0, 'fuel', 'pid', '2F'],
].map((r) => ({
    key: r[0], name: r[1], unit: r[2], digits: r[3],
    group: r[4], source: r[5], pid: r[6],
}));
const LIVE_BY_KEY = {};
LIVE_SIGNALS.forEach((s) => { LIVE_BY_KEY[s.key] = s; });

/* OBD PID candidates (service 01, DME 0x12), SAE J1979 scaling:
 * 04 load A*100/255 % · 05/0F/46/5C temp A-40 °C · 06-09 fuel trim
 * (A-128)*100/128 % · 0B/33 pressure A kPa · 0C rpm (256A+B)/4 ·
 * 0D speed A km/h · 0E timing A/2-64 deg · 10 MAF (256A+B)/100 g/s ·
 * 11/45/49/4A/4B throttle/pedal A*100/255 % · 14/15 O2 voltage A/200 V
 * (byte B trim not shown) · 1F runtime 256A+B s · 21 MIL distance
 * 256A+B km · 23 rail 10*(256A+B) kPa = 0.1*raw bar · 24/34/44 lambda
 * (2/65536)*raw · 2F fuel level A*100/255 % · 42 voltage raw/1000 V.
 * min/max reject implausible answers; timeoutMs keeps the round-robin
 * moving past unsupported PIDs. */
const livePid = (pid, bytes, factor, offset, min, max) =>
    [{ ecu: 0x12, obd: pid, bytes, factor, offset, min, max, timeoutMs: 900 }];
const LIVE_PIDS = {
    load: livePid('04', 1, 100 / 255, 0, 0, 100),
    coolantPid: livePid('05', 1, 1, -40, -40, 150),
    stft1: livePid('06', 1, 100 / 128, -100, -40, 40),
    ltft1: livePid('07', 1, 100 / 128, -100, -40, 40),
    stft2: livePid('08', 1, 100 / 128, -100, -40, 40),
    ltft2: livePid('09', 1, 100 / 128, -100, -40, 40),
    mapKpa: livePid('0B', 1, 1, 0, 10, 255),
    rpmPid: livePid('0C', 2, 0.25, 0, 0, 9000),
    speedPid: livePid('0D', 1, 1, 0, 0, 330),
    timing: livePid('0E', 1, 0.5, -64, -64, 64),
    chargeAir: livePid('0F', 1, 1, -40, -30, 130),
    maf: livePid('10', 2, 0.01, 0, 0, 800),
    throttle: livePid('11', 1, 100 / 255, 0, 0, 100),
    o2b1: livePid('14', 1, 1 / 200, 0, 0, 1.28),
    o2b2: livePid('15', 1, 1 / 200, 0, 0, 1.28),
    runtime: livePid('1F', 2, 1, 0, 0, 65535),
    milDistance: livePid('21', 2, 1, 0, 0, 65535),
    fuelRailBar: livePid('23', 2, 0.1, 0, 0, 350),
    lambda: livePid('24', 2, 2 / 65536, 0, 0.5, 1.6),
    lambda34: livePid('34', 2, 2 / 65536, 0, 0.5, 1.6),
    fuelLevel: livePid('2F', 1, 100 / 255, 0, 0, 100),
    baroKpa: livePid('33', 1, 1, 0, 70, 110),
    voltage: livePid('42', 2, 0.001, 0, 6, 18),
    lambdaCmd: livePid('44', 2, 2 / 65536, 0, 0.5, 1.6),
    relThrottle: livePid('45', 1, 100 / 255, 0, 0, 100),
    ambient: livePid('46', 1, 1, -40, -40, 80),
    pedalD: livePid('49', 1, 100 / 255, 0, 0, 100),
    pedalE: livePid('4A', 1, 100 / 255, 0, 0, 100),
    pedalF: livePid('4B', 1, 100 / 255, 0, 0, 100),
    oilPid: livePid('5C', 1, 1, -40, -40, 180),
    gearboxTemp: TRACK_PIDS.gearboxTemp,
    oilPressureBar: TRACK_PIDS.oilPressureBar,
};

/* Poll order: every PID once per cycle, fast values repeated so boost /
 * lambda / load / throttle / timing / rail / MAF refresh ~3x as often. */
const LIVE_FAST = ['mapKpa', 'lambda', 'load', 'throttle', 'timing', 'fuelRailBar', 'maf'];
const LIVE_POLL_ORDER = (() => {
    const keys = LIVE_SIGNALS.filter((s) => s.source === 'pid' || s.source === 'did').map((s) => s.key);
    const order = [];
    keys.forEach((k, i) => {
        order.push(k);
        if (i % 4 === 3) order.push(LIVE_FAST[Math.floor(i / 4) % LIVE_FAST.length]);
    });
    return order;
})();

/** Decode one live PID's data bytes with its candidate scaling, or null. */
function decodeLivePid(key, bytes) {
    const cand = LIVE_PIDS[key] && LIVE_PIDS[key][0];
    if (!cand || !Array.isArray(bytes) || bytes.length < cand.bytes) return null;
    let raw = 0;
    for (let i = 0; i < cand.bytes; i++) {
        if (typeof bytes[i] !== 'number') return null;
        raw = raw * 256 + bytes[i];
    }
    const v = raw * cand.factor + cand.offset;
    return (v < cand.min || v > cand.max) ? null : v;
}

/** Rows of one group ('all' = every signal), catalog order preserved. */
function liveRowsForGroup(rows, group) {
    const list = Array.isArray(rows) ? rows : [];
    if (!group || group === 'all') return list.slice();
    return list.filter((r) => r.group === group);
}

/** One page of rows + page count, page clamped into range. */
function livePage(rows, page) {
    const list = Array.isArray(rows) ? rows : [];
    const pages = Math.max(1, Math.ceil(list.length / LIVE_PER_PAGE));
    const p = clamp(Math.floor(num(page) || 0), 0, pages - 1);
    return {
        rows: list.slice(p * LIVE_PER_PAGE, p * LIVE_PER_PAGE + LIVE_PER_PAGE),
        page: p, pages,
    };
}

const LIVE_SOURCE_NOTE = {
    vehicle: 'אות רכב', derived: 'מחושב', missing: 'עד גילוי',
    misfire: 'בדף מיספיירים', did: 'DID',
};

/**
 * Live values + session min/max + freeze. update() records a value and
 * its time; rows(now) renders catalog rows with age in seconds (null =
 * never answered). Freeze captures the displayed rows (values, min/max
 * and ages stop moving) while updates keep tracking underneath;
 * unfreezing shows the current values again. Reset min/max re-seeds
 * them from the current values.
 */
class LiveData {
    constructor() {
        this.values = {};          // key -> { v, t, min, max }
        this.frozen = false;
        this.frozenRows = null;
    }
    update(key, v, t) {
        const val = num(v);
        if (!LIVE_BY_KEY[key] || val === null) return;
        const e = this.values[key] || (this.values[key] = { v: val, t, min: val, max: val, hist: [] });
        e.v = val; e.t = t;
        e.hist.push(val); if (e.hist.length > 24) e.hist.shift();
        if (val < e.min) e.min = val;
        if (val > e.max) e.max = val;
    }
    updateMany(obj, t) {
        if (!obj) return;
        Object.keys(obj).forEach((k) => this.update(k, obj[k], t));
    }
    resetMinMax() {
        Object.keys(this.values).forEach((k) => {
            const e = this.values[k];
            e.min = e.v; e.max = e.v;
        });
        if (this.frozenRows) {
            this.frozenRows.forEach((r) => { r.min = r.value; r.max = r.value; });
        }
    }
    setFrozen(frozen, now) {
        this.frozen = !!frozen;
        this.frozenRows = this.frozen ? this.rows(now) : null;
    }
    rows(now) {
        if (this.frozen && this.frozenRows) {
            return this.frozenRows.map((r) => Object.assign({}, r));
        }
        return LIVE_SIGNALS.map((s) => {
            const e = this.values[s.key];
            return {
                key: s.key, name: s.name, unit: s.unit, digits: s.digits,
                group: s.group, source: s.source, pid: s.pid,
                note: s.source === 'pid' ? 'PID ' + s.pid : LIVE_SOURCE_NOTE[s.source],
                value: e ? e.v : null,
                history: e ? e.hist.slice() : [],
                min: e ? e.min : null, max: e ? e.max : null,
                age: e ? Math.max(0, (now - e.t) / 1000) : null,
            };
        });
    }
    snapshot(now) {
        return { rows: this.rows(now), frozen: this.frozen };
    }
}

/** Plausible demo values for every live row (demo mode, tagged הדגמה). */
function demoLiveValues(d) {
    d = d || {};
    const rpm = num(d.rpm) || 850;
    const speed = num(d.speed) || 0;
    const load = clamp((rpm - 850) / 5800, 0, 1);
    const map = Math.round(38 + load * 214);
    const baro = 101;
    return {
        load: Math.round(14 + load * 72), timing: Math.round((24 - load * 11) * 2) / 2,
        throttle: Math.round(6 + load * 88), relThrottle: Math.round(4 + load * 86),
        pedalD: Math.round(8 + load * 90), pedalE: Math.round(7 + load * 88),
        pedalF: Math.round(6 + load * 86),
        voltage: 14.2, runtime: 1845, milDistance: 0,
        misfireTotal: 4, oilPressureBar: Math.round((1.6 + load * 3.4) * 10) / 10,
        knockDeg: 0,
        rpmPid: Math.round(rpm), speedPid: Math.round(speed),
        coolantPid: num(d.coolant) === null ? 97 : Math.round(d.coolant),
        oilPid: num(d.oil) === null ? 104 : Math.round(d.oil),
        chargeAir: Math.round(30 + load * 14), ambient: 27,
        gearboxTemp: Math.round(84 + load * 14),
        mapKpa: map, baroKpa: baro, boostBar: pidBoostBar(map, baro),
        maf: Math.round(18 + load * 470),
        stft1: 2.3, ltft1: -1.6, stft2: 1.8, ltft2: -2.1,
        o2b1: load > 0.35 ? 0.82 : 0.45, o2b2: load > 0.35 ? 0.79 : 0.44,
        lambda: load > 0.35 ? 0.84 : 1.0, lambda34: load > 0.35 ? 0.85 : 1.0,
        lambdaCmd: load > 0.35 ? 0.84 : 1.0,
        fuelRailBar: Math.round(120 + load * 90), fuelLevel: 63,
    };
}

/** Demo live state for previews/tests: vehicle rows + demo PID values. */
function demoLiveState(d, t) {
    const live = new LiveData();
    d = d || {};
    live.updateMany({
        rpm: d.rpm, speed: d.speed, gear: d.gear, oil: d.oil,
        coolant: d.coolant, gLat: d.gLat, gLong: d.gLong, torque: d.torque,
    }, t || 0);
    live.updateMany(demoLiveValues(d), t || 0);
    return live.snapshot(t || 0);
}

/* ---------------- aggregate ---------------- */

class Judge {
    constructor(savedRecords, opts) {
        this.drift = new DriftJudge();
        this.petzael = new PetzaelJudge();
        this.launch = new LaunchJudge();
        this.dyno = new DynoJudge();
        this.diary = new Diary(savedRecords);
        this.dyno.savedRun = this.diary.allTime.dynoSavedRun;
        this.petzael.bestLap = this.diary.allTime.bestPetzaelLap;
        // launch שיא קודם = all-time diary best before this session's runs
        this.launch.best.t0100 = this.diary.allTime.best0100;
        this.launch.best.t100200 = this.diary.allTime.best100200;
        this.launch.prevBest.t0100 = this.diary.allTime.best0100;
        this.launch.prevBest.t100200 = this.diary.allTime.best100200;
        this.settings = normalizeSettings(opts && opts.settings, opts && opts.model);
        this.model = this.settings.model;
        this.launch.setMass(settingsState(this.settings).totalMassKg);
        this.dyno.setMass(settingsState(this.settings).totalMassKg);
        this.data = {};
        this.diag = {};   // track-gauge diagnostics values (main.js polls)
        this.misfires = [null, null, null, null, null, null, null, null]; // service 06 counts (main.js polls)
        this.liveData = new LiveData(); // live table values/min/max/freeze (main.js polls PIDs)
    }
    /** Replace settings (in-app page / HMI seed); returns display state. */
    setSettings(settings) {
        this.settings = normalizeSettings(settings, this.model);
        this.model = this.settings.model;
        this.launch.setMass(settingsState(this.settings).totalMassKg);
        this.dyno.setMass(settingsState(this.settings).totalMassKg);
        return settingsState(this.settings);
    }
    /* שמירה button: save current dyno run + persist via Diary records. */
    saveDynoRun(now) {
        const run = this.dyno.saveRun(now);
        if (run) this.diary.noteDynoRun(run);
        return run;
    }
    /* השוואה button: overlay the saved run on the graph (toggle). */
    toggleDynoCompare() { return this.dyno.toggleCompare(); }
    feed(d, t) {
        this.data = d || {};
        const finishedDrift = this.drift.feed(this.data, t);
        this.petzael.feed(this.data, t, this.drift.snapshot());
        if (this.petzael.completedLap !== null) {
            this.diary.notePetzael(this.petzael.completedLap);
            this.petzael.completedLap = null;
        }
        if (finishedDrift && finishedDrift.score > 0) {
            this.diary.noteDrift(finishedDrift.score, finishedDrift.stars);
        }
        this.launch.feed(this.data, t).forEach((e) => this.diary.noteLaunch(e.kind, e.seconds));
        const dynoPeak = this.dyno.feed(this.data, t);
        if (dynoPeak) this.diary.noteDyno(Math.round(dynoPeak.hp), Math.round(dynoPeak.hpRpm), Math.round(dynoPeak.torqueKgm * 10) / 10, Math.round(dynoPeak.torqueRpm));
        this.diary.feed(this.data);
        // live table: vehicle signals every sample; demo fills every row
        this.liveData.updateMany({
            rpm: this.data.rpm, speed: this.data.speed, gear: this.data.gear,
            oil: this.data.oil, coolant: this.data.coolant,
            gLat: this.data.gLat, gLong: this.data.gLong, torque: this.data.torque,
        }, t);
        if (this.data.demo) this.liveData.updateMany(demoLiveValues(this.data), t);
        return this.snapshot(t);
    }
    snapshot(now) {
        return {
            data: this.data,
            drift: this.drift.snapshot(),
            petzael: this.petzael.snapshot(now || Date.now()),
            launch: this.launch.snapshot(now || Date.now()),
            dyno: this.dyno.snapshot(),
            misfires: misfireState(this.data && this.data.demo ? demoMisfires() : this.misfires),
            gauges: gaugeState(this.data, this.model,
                this.data && this.data.demo ? demoTrackData(this.data) : this.diag,
                this.settings),
            settings: settingsState(this.settings),
            live: this.liveData.snapshot(now || Date.now()),
            diary: { session: this.diary.session, allTime: this.diary.allTime },
        };
    }
}

/* Continuous finger scroll for the fault lists (owner preview
 * faults-scroll.png): the list follows the finger pixel for pixel, not
 * page by page - a row is cut at the top/bottom mid-scroll. Pure math:
 * content height from count/pitch/row height, scroll clamped to it, and
 * the first/last (partially) visible row for the "מוצגות X-Y" footer. */
function faultScrollMax(count, pitch, rowH, viewH) {
    if (!count || count < 1) return 0;
    return Math.max(0, count * pitch - (pitch - rowH) - viewH);
}
function clampFaultScroll(scroll, count, pitch, rowH, viewH) {
    const v = isFinite(scroll) ? scroll : 0;
    return Math.max(0, Math.min(faultScrollMax(count, pitch, rowH, viewH), v));
}
function faultVisibleRange(scroll, count, pitch, rowH, viewH) {
    if (!count || count < 1) return null;
    const sc = clampFaultScroll(scroll, count, pitch, rowH, viewH);
    let first = Math.floor((sc - rowH) / pitch) + 1;
    let last = Math.ceil((sc + viewH) / pitch) - 1;
    first = Math.max(0, Math.min(count - 1, first));
    last = Math.max(first, Math.min(count - 1, last));
    return { first, last };
}

module.exports = {
    MODELS, MODEL_NAMES, MODEL_SPECS, SETTING_LIMITS,
    defaultSettings, normalizeSettings, adjustSetting, settingsState,
    GAUGE_SIGNALS, DEFAULT_GAUGE_SLOTS, gaugeSignal, normalizeGaugeSlots, cycleGaugeSlot, toggleGaugeSignal,
    STAR_AT, starsFor, DriftJudge, LaunchJudge, PetzaelJudge,
    DRIFT_BONUSES, estimateDriftAngle, estimateYawRate,
    MISFIRE_MIDS, MISFIRE_DIDS, MISFIRE_ORDER, MISFIRE_TID, misfireCountFromRecords, misfireLevel,
    misfireState, demoMisfires,
    gaugeState, TRACK_PIDS, trackLevel,
    pidIat, pidBoostBar, pidRailBar, pidLambda, demoTrackData,
    Diary, Judge, DynoJudge, emptyRecords, normalizeDynoRun,
    DISCOVERY_CAP, DISCOVERY_PIDS, DISCOVERY_BITMAPS, DISCOVERY_TARGETS,
    decodeSupportedPids, discoveryWorstCase, parkedCheck,
    decodeDiscoveryPid, discoveryRows, discoverySummaryCode, demoDiscoveryRows, hex2,
    faultRequestAllowed, formatDtc, dtcStatusHe, parseDtcReport, parseObdDtcs, demoFaults, faultOutcome,
    FAULT_STATUS_MASK, faultVisible, visibleFaults, faultKey, newFaults, faultDetail,
    faultScrollMax, clampFaultScroll, faultVisibleRange,
    LIVE_GROUPS, LIVE_PER_PAGE, LIVE_SIGNALS, LIVE_PIDS, LIVE_FAST, LIVE_POLL_ORDER,
    decodeLivePid, liveRowsForGroup, livePage, LiveData, demoLiveValues, demoLiveState,
};
