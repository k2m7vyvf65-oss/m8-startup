'use strict';
/**
 * M Power IL - seven performance modes in one app for BMW M cars on iDrive 7
 * (M2/M3/M4/M5/M8, X3 M/X4 M/X5 M/X6 M where the signals exist):
 *   1. Drift Judge   GTA6-style drift screen: estimated angle from lateral
 *                    G + speed, points x multiplier, bonuses, held-steady
 *                    (estimates labelled as such; counter-steer --)
 *   2. Launch Judge  automatic 0-100 / 100-200 km/h timing from speed
 *   3. Track Gauges  rpm/gear, oil/coolant/charge-air/gearbox temps,
 *                    boost, oil/fuel-rail pressure, lambda, knock
 *                    (extra values via read-only OBD diagnostics, PIDs
 *                    in logic.js TRACK_PIDS; unanswered -> --), plus a
 *                    two sub-pages inside Gauges, buttons side by side
 *                    in the bottom row: V8 misfires (read-only OBD
 *                    service 06, monitor ids A2-A9, primary DME 0x12)
 *                    and Live Data (full live table of every readable
 *                    signal, OBD PIDs round-robin on DME 0x12 only
 *                    while open, grouped, session min/max, freeze;
 *                    missing values show --); חזרה לשעונים returns,
 *                    switching sub-pages stops the other's polling
 *   4. M Diary       session + all-time records, saved in the app data dir,
 *                    plus הגדרות sub-page (model/weight/power/redline/drive
 *                    steppers, persisted to m_judge_settings.json, synced
 *                    with the app.json HMI settings last-change-wins)
 *   5. Discovery     parked read-only signal scan (reports only)
 *   6. Faults        read-only fault-code reading (never clears)
 *
 * Read-only: subscribes to vehicle signals, writes nothing to the car.
 * Records persist in <dataDir>/m_judge_records.json (atomic write).
 * Every callback is guarded: a throw here must never crash-loop the app
 * (MainApp counts crashes and can uninstall a crashing app).
 */
const fs = require('fs');
const path = require('path');
const mgu = require('./kit/mgu');
const Car = require('./kit/car');
const { Judge, MODELS, normalizeSettings, adjustSetting, defaultSettings,
    TRACK_PIDS, pidBoostBar, MISFIRE_MIDS, MISFIRE_DIDS, MISFIRE_ORDER, misfireCountFromRecords,
    DISCOVERY_CAP, DISCOVERY_PIDS, DISCOVERY_BITMAPS, decodeSupportedPids,
    discoveryWorstCase, parkedCheck, decodeDiscoveryPid, discoveryRows,
    discoverySummaryCode, demoDiscoveryRows, hex2,
    faultRequestAllowed, parseDtcReport, parseObdDtcs, demoFaults, faultOutcome,
    FAULT_STATUS_MASK, visibleFaults, faultKey, newFaults, clampFaultScroll,
    LIVE_PIDS, LIVE_POLL_ORDER, liveRowsForGroup, livePage, cycleGaugeSlot, toggleGaugeSignal } = require('./logic');
const { Diag } = require('./kit/diag');
const { ECU } = require('./kit/ecus');
const { ReadOnlyDiag } = require('./kit/readonly-diag');
const { DidReader } = require('./kit/dids');
const view = require('./view');

const W = view.W, H = view.H;
const BUTTONS = ['BTN_DRIFT', 'BTN_LAUNCH', 'BTN_GAUGES', 'BTN_DYNO', 'BTN_DIARY', 'BTN_DISCOVERY', 'BTN_FAULTS'];

mgu.run({
    async start(ctx) {
        const { ui, settings, log } = ctx;
        const guard = (name, fn) => function () {
            try { return fn.apply(null, arguments); }
            catch (e) { try { log.error(name + ': ' + (e && e.stack || e)); } catch (e2) { /* ignore */ } return null; }
        };

        /* ---------- persistent records ---------- */
        const recordsFile = ctx.dataDir ? path.join(ctx.dataDir, 'm_judge_records.json') : null;
        let saved = null;
        if (recordsFile) {
            try { saved = JSON.parse(fs.readFileSync(recordsFile, 'utf8')); }
            catch (e) { saved = null; /* first run or unreadable: start fresh */ }
        }
        /* ---------- app settings (הגדרות, 0.12.0) ----------
         * Persisted to <dataDir>/m_judge_settings.json (atomic write).
         * First run seeds from the app.json HMI settings (model + mirrored
         * weight/power/redline/drive); after that the in-app page wins and
         * both sides sync last-change-wins (in-app taps write through to
         * the HMI settings, HMI changes apply here). */
        const settingsFile = ctx.dataDir ? path.join(ctx.dataDir, 'm_judge_settings.json') : null;
        let savedSettings = null;
        if (settingsFile) {
            try { savedSettings = JSON.parse(fs.readFileSync(settingsFile, 'utf8')); }
            catch (e) { savedSettings = null; }
        }
        const SETTING_KEYS = ['model', 'weightKg', 'driverFuelKg', 'powerHp', 'redline', 'drive'];
        const seedSettings = {};
        SETTING_KEYS.forEach((k) => { try { seedSettings[k] = settings.get(k); } catch (e) { /* ignore */ } });
        const judge = new Judge(saved, {
            settings: savedSettings || seedSettings,
            model: seedSettings.model,
        });
        const saveSettings = guard('saveSettings', () => {
            if (!settingsFile) return;
            const tmp = settingsFile + '.' + process.pid + '.tmp';
            fs.writeFileSync(tmp, JSON.stringify(judge.settings, null, 1));
            fs.renameSync(tmp, settingsFile);
        });
        let lastSave = 0;
        const saveRecords = guard('saveRecords', (force) => {
            if (!recordsFile || !judge.diary.dirty) return;
            const now = Date.now();
            if (!force && now - lastSave < 5000) return; // throttle: records change often while driving
            lastSave = now;
            const tmp = recordsFile + '.' + process.pid + '.tmp';
            fs.writeFileSync(tmp, JSON.stringify(judge.diary.serialize()));
            fs.renameSync(tmp, recordsFile);
        });

        /* ---------- car signals (read-only) ---------- */
        const car = new Car(ctx, ['rpm', 'speed', 'accel', 'temps', 'gear', 'torque']);
        const model = () => judge.settings.model;
        let syncingSettings = false;
        const applySettings = guard('applySettings', (next, syncHmi) => {
            judge.setSettings(next);
            // redline is display/demo only (demo drive rev limit), never sent to the car
            car.setRedline(judge.settings.redline || MODELS[model()] || 7200);
            saveSettings();
            if (syncHmi && settings.set) {
                syncingSettings = true;
                try {
                    SETTING_KEYS.forEach((k) => {
                        if (settings.get(k) !== judge.settings[k]) {
                            settings.set(k, judge.settings[k], 'app');
                        }
                    });
                } catch (e) { log.error('settings sync: ' + e); }
                syncingSettings = false;
            }
        });
        applySettings(judge.settings, false);
        if (settings.onChange) settings.onChange(guard('settingsChange', (key, value) => {
            if (syncingSettings || SETTING_KEYS.indexOf(key) < 0) return;
            if (judge.settings[key] === value) return;
            if (key === 'model') {
                // HMI model change loads that model's defaults, like in-app
                const next = defaultSettings(value);
                next.driverFuelKg = judge.settings.driverFuelKg;
                next.gaugeSlots = judge.settings.gaugeSlots;
                next.speedUnit = judge.settings.speedUnit;
                next.pressureUnit = judge.settings.pressureUnit;
                next.tempUnit = judge.settings.tempUnit;
                applySettings(next, true);
            } else {
                const next = Object.assign({}, judge.settings);
                next[key] = value;
                applySettings(normalizeSettings(next), true);
            }
        }));

        let mode = 2; // open on Track Gauges (0.8.0 default)
        // 0.24.0 short splash (~1.6s, M stripes + headlights), then
        // Gauges; any tap / mode button skips it - never delays use.
        const splashT0 = Date.now();
        let splashDone = false;
        let renderLoop = null;
        // 0.41.0: splash exit must not depend on the render loop or on
        // tap routing alone (car stuck on splash after the 0.40.0
        // update, taps dead, only native Settings worked). Three
        // independent exits: this timer, a full-screen target in
        // drawSplash, and onTouch below. skipSplash also kicks the
        // loop so the next frame is Gauges even if no renderer tick
        // is coming.
        const skipSplash = () => {
            if (splashDone) return;
            splashDone = true;
            // 0.43.0: no kick on tap - kicking the loop from inside the
            // touch handler raced the press repaint and the screen went
            // black in the car. The loop ticks every 66 ms on the splash
            // pace, so Gauges draws on the next normal frame.
        };
        setTimeout(skipSplash, 1700);
        setTimeout(skipSplash, 3000); // watchdog, in case the first was lost
        let gaugesSub = null; // Gauges sub-page: null | 'misfires' | 'live' | 'selection' (0.26.0)
        let driftSub = null; // Drift sub-tab: null | 'petzael' (מסלול פצאל)
        let diarySub = null;  // Diary sub-page: null | 'settings' (0.12.0)
        const liveUi = { group: 'all', page: 0 }; // Live Data filter/page
        const dynoUi = { message: '', until: 0 }; // dyno שמירה/השוואה toast (0.44.0: was never declared - every post-splash frame threw ReferenceError and the catch sent a black backdrop; QR log 2026-12-31)
        let latest = judge.snapshot(Date.now());
        car.onSample(guard('sample', (data, t) => {
            latest = judge.feed(data, t);
            saveRecords(false);
        }), guard('sampleReset', () => { /* live<->demo switch: keep records, logic re-arms itself */ }));


        /* ---------- read-only diagnostics (gauges PIDs + V8 misfires) ----------
         * Polled only while the relevant screen is active, one request at
         * a time (ReadOnlyDiag paces and enforces read-only):
         *  - Gauges (mode 2): OBD service 01 PIDs round-robin ~3/sec,
         *    values older than 5 s expire to --.
         *  - Live sub-page (inside Gauges): all LIVE_PIDS round-robin (LIVE_POLL_ORDER,
         *    fast values repeat), one request at a time on a ~90 ms tick,
         *    900 ms timeout per PID; values feed judge.liveData with
         *    session min/max. Misfire total is NOT polled here.
         *  - Misfire sub-page (inside Gauges): OBD service 06 monitors A2-A9
         *    (cylinders 1-8) on the primary DME 0x12, one monitor per
         *    700 ms = a full 8-cylinder cycle every ~5.6 s; counts older
         *    than 15 s expire to --. Twin-DME S63: 0x12 may only report
         *    bank 1, so bank 2 can stay -- (UI footnote says so).
         * Leaving the screen cancels queued requests. Demo mode never
         * polls: logic.js synthesises demo values instead. */
        const diagVals = {};       // PID key -> { v, t }
        const misfireVals = [null, null, null, null, null, null, null, null]; // cyl -> { v, t }
        let diagLink = null, diagReader = null, diagTimer = null, diagDelay = null, diagIdx = 0, diagGen = 0, diagBusy = false;
        let diagInit = null;   // init() promise, awaited before a scan (0.27.0)
        const DIAG_KEYS = ['chargeAir', 'mapKpa', 'baroKpa', 'fuelRailBar', 'lambda', 'voltage', 'gearboxTemp', 'oilPressureBar'];
        const freshDiag = () => {
            const now = Date.now(), out = {};
            Object.keys(diagVals).forEach((k) => {
                // gearbox oil moves slowly and its EGS read can take a
                // full timeout cycle: keep it 25 s so it does not
                // flicker to -- between polls (0.32.0)
                const ttl = k === 'gearboxTemp' ? 25000 : 8000;
                if (now - diagVals[k].t < ttl) out[k] = diagVals[k].v;
            });
            out.boostBar = pidBoostBar(out.mapKpa, out.baroKpa);
            return out;
        };
        const freshMisfires = () => {
            const now = Date.now();
            return misfireVals.map((e) => (e && now - e.t < 30000 ? e.v : null));
        };
        /* One cylinder, every read-only route (0.32.0): enhanced DID on
         * both DMEs (own bank first), then OBD service 06 on both, then
         * the UDS F6xx form of service 06 on both when deep=true
         * (discovery retry). wake() first: ReadOnlyDiag skips a unit
         * after 5 unanswered requests in a row, and bank 1 is asked
         * after a long run of probes to 0x12 - that skip is the likely
         * reason bank 1 read only partially on the car (2026-12-31)
         * while bank 2 on the fresh 0x13 answered in full. */
        const readMisfire = async (cyl, deep) => {
            if (diagLink && diagLink.wake) { diagLink.wake(0x12); diagLink.wake(0x13); }
            let count = null;
            try { count = await diagReader.value('misfire' + cyl, MISFIRE_DIDS[cyl]); } catch (e) { count = null; }
            const ecus = cyl < 4 ? [0x12, 0x13] : [0x13, 0x12];
            for (const ecu of ecus) {
                if (count !== null) break;
                let records = null;
                try { records = await diagReader.monitor(ecu, MISFIRE_MIDS[cyl]); } catch (e) { records = null; }
                count = misfireCountFromRecords(records);
            }
            if (deep) {
                for (const ecu of ecus) {
                    if (count !== null) break;
                    let records = null;
                    try { records = await diagReader.monitor(ecu, MISFIRE_MIDS[cyl], true); } catch (e) { records = null; }
                    count = misfireCountFromRecords(records);
                }
            }
            return count;
        };
        const diagStep = guard('diagStep', async () => {
            const gen = diagGen;
            if (!diagReader || diagBusy) return;   // one request at a time, no queue backlog
            if (latest.data && latest.data.demo) return;   // demo: no polling
            diagBusy = true;
            try { await diagStepInner(gen); } finally { diagBusy = false; }
        });
        const diagStepInner = guard('diagStepInner', async (gen) => {
            if (mode === 2 && !gaugesSub) {
                const key = DIAG_KEYS[diagIdx % DIAG_KEYS.length]; diagIdx++;
                if (key === 'gearboxTemp' && diagLink && diagLink.wake) diagLink.wake(0x18);
                let v = null;
                try { v = await diagReader.value(key, TRACK_PIDS[key]); }
                catch (e) { v = null; }
                if (gen !== diagGen) return;               // screen left meanwhile
                if (typeof v === 'number' && isFinite(v)) {
                    diagVals[key] = { v, t: Date.now() };
                    judge.liveData.update(key, v, Date.now());
                }
                judge.diag = freshDiag();
            } else if (mode === 2 && gaugesSub === 'live') {
                const key = LIVE_POLL_ORDER[diagIdx % LIVE_POLL_ORDER.length]; diagIdx++;
                let v = null;
                try { v = await diagReader.value(key, LIVE_PIDS[key]); }
                catch (e) { v = null; }
                if (gen !== diagGen) return;               // screen left meanwhile
                if (typeof v === 'number' && isFinite(v)) {
                    const now = Date.now();
                    judge.liveData.update(key, v, now);
                    // share the gauge values so Gauges opens warm
                    if (DIAG_KEYS.indexOf(key) >= 0) {
                        diagVals[key] = { v, t: now };
                        judge.diag = freshDiag();
                    }
                    if (key === 'mapKpa' || key === 'baroKpa') {
                        const boost = pidBoostBar(
                            diagVals.mapKpa && diagVals.mapKpa.v,
                            diagVals.baroKpa && diagVals.baroKpa.v);
                        if (boost !== null) judge.liveData.update('boostBar', boost, now);
                    }
                }
            } else if (mode === 2 && gaugesSub === 'misfires') {
                const cyl = MISFIRE_ORDER[diagIdx % MISFIRE_ORDER.length]; diagIdx++;
                const count = await readMisfire(cyl, false);
                if (gen !== diagGen) return;               // screen left meanwhile
                if (count !== null) misfireVals[cyl] = { v: count, t: Date.now() };
                judge.misfires = freshMisfires();
                const known = judge.misfires.filter((x) => x !== null);
                if (known.length) {
                    judge.liveData.update('misfireTotal',
                        known.reduce((a, x) => a + x, 0), Date.now());
                }
            }
        });
        const setDiagPolling = guard('setDiagPolling', () => {
            if (diagTimer) { clearInterval(diagTimer); diagTimer = null; }
            if (diagDelay) { clearTimeout(diagDelay); diagDelay = null; }
            diagGen++;
            if (diagLink && diagLink.cancel) diagLink.cancel();
            if (mode !== 2) return; // diagnostics only on Gauges + its sub-pages
            if (!diagLink) {
                try {
                    diagLink = new ReadOnlyDiag(ctx.signals, log);
                    diagReader = new DidReader(diagLink, { ecu: 0x12 });
                    diagInit = diagLink.init().catch(guard('diagInit', () => {}));
                } catch (e) { log.error('diag link: ' + e); diagLink = null; diagReader = null; }
            }
            if (diagReader) {
                diagIdx = 0;
                if (diagLink.wake) diagLink.wake();  // a fresh look at the screen retries
                // 0.30.0: no TASU request inside the tab-press frame - the
                // screen paints first, polling starts 900 ms later.
                const gen = diagGen;
                diagDelay = setTimeout(() => {
                    diagDelay = null;
                    if (gen !== diagGen || mode !== 2) return;
                    diagStep();
                    diagTimer = setInterval(diagStep,
                        gaugesSub === 'live' ? 90 : gaugesSub === 'misfires' ? 400 : 300);
                }, 900);
            }
        });
        setDiagPolling();   // app opens on Gauges: start PID polling


        /* ---------- Signal Discovery (mode 5) + Faults (mode 6) ----------
         * Parked, explicit start, read-only, bounded. Discovery uses
         * ReadOnlyDiag (0x22/0x01/0x06 only). Faults need UDS 19 02 /
         * OBD 03+07, which ReadOnlyDiag does not whitelist, so they go
         * through kit Diag behind faultRequestAllowed() - ONLY 19 02,
         * 03, 07 pass; 14 clear and everything else is blocked in code.
         * Leaving the screen stops the scan. Demo never asks the car. */
        const discovery = { phase: 'idle', progress: 0, step: '', rows: discoveryRows(), code: '' };
        const faults = { phase: 'idle', progress: 0, step: '', message: '', list: [], total: null, page: 0, units: 0, scanned: null, totalUnits: null, hidden: 0, selected: null, selectedFromNew: false, newList: [], newOpen: false, scroll: 0, detailScroll: 0, newScroll: 0 };
        /* New-faults window: previous scan + last new faults persist in
         * the car (same report file the scan already saved). Loaded once
         * here so the קבוע "חדשות" button can reopen the last window
         * even after leaving the screen / restarting the app. */
        const faultsFile = 'm_judge_faults.json';
        let prevFaults = null;
        if (ctx.dataDir) {
            try {
                const prev = JSON.parse(fs.readFileSync(path.join(ctx.dataDir, faultsFile), 'utf8'));
                if (prev && Array.isArray(prev.faults)) {
                    prevFaults = Array.isArray(prev.baseline) ? prev.baseline : prev.faults;
                    faults.newList = Array.isArray(prev.newFaults) ? prev.newFaults : [];
                }
            } catch (e) { prevFaults = null; /* first scan: baseline only */ }
        }
        let scanStop = false, scanGen = 0, faultDiag = null;
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const ensureLink = () => {
            if (!diagLink) {
                try {
                    diagLink = new ReadOnlyDiag(ctx.signals, log);
                    diagReader = new DidReader(diagLink, { ecu: 0x12 });
                    diagInit = diagLink.init().catch(guard('diagInit', () => {}));
                } catch (e) { log.error('diag link: ' + e); diagLink = null; diagReader = null; }
            }
            return diagLink;
        };
        const saveJson = guard('saveJson', (file, obj) => {
            if (!ctx.dataDir) return;
            const p = path.join(ctx.dataDir, file);
            const tmp = p + '.' + process.pid + '.tmp';
            fs.writeFileSync(tmp, JSON.stringify(obj, null, 1));
            fs.renameSync(tmp, p);
        });
        const scanGate = (state) => {
            // returns true when the scan may start; sets refused/confirm phase
            // + a clear Hebrew reason/next step (0.27.0, faults.message)
            if (latest.data && latest.data.demo) return true;
            const gate = parkedCheck(latest.data && latest.data.speed);
            if (gate === 'moving') {
                state.phase = 'refused'; state.progress = 0;
                state.message = 'הרכב בתנועה · עצור וחנה כדי לקרוא תקלות';
                return false;
            }
            if (gate === 'unknown' && state.phase !== 'confirm') {
                state.phase = 'confirm';
                state.message = 'אין אות מהירות · לחץ שוב לאישור שהרכב חונה';
                return false;
            }
            return true;
        };
        /* The diagnostic link, ready to send (0.27.0): init() awaited (the
         * TASU proxy takes a moment; sending before it threw "no diagnostic
         * link" / discover() rejected, shown as שגיאה בקריאה), queued gauge
         * polling dropped so it cannot collide with the scan, and a clear
         * Hebrew reason when the link is absent or the car is asleep.
         * Returns the link, or null with state.message/step set. */
        const readyLink = async (state) => {
            const link = ensureLink();
            if (!link) {
                state.phase = 'stopped';
                state.message = state.step = 'אין קישור אבחון לרכב · בדוק סוויץ׳ דלוק ונסה שוב';
                return null;
            }
            if (diagInit) { try { await diagInit; } catch (e) { /* checked below */ } }
            if (!link.ready) {
                log.error('diag link not ready: ' + (link.error || 'no TASU proxy'));
                state.phase = 'stopped';
                state.message = state.step = 'אין קישור אבחון לרכב · בדוק סוויץ׳ דלוק ונסה שוב';
                return null;
            }
            if (link.parked) {
                state.phase = 'stopped';
                state.message = state.step = 'הרכב ישן או נעול · פתח סוויץ׳ ונסה שוב';
                return null;
            }
            if (link.cancel) link.cancel();   // drop queued gauge polling
            link.wake();
            return link;
        };
        const scanAlive = (gen, state) => {
            if (scanStop || gen !== scanGen) return false;
            if (!(latest.data && latest.data.demo) && parkedCheck(latest.data && latest.data.speed) === 'moving') {
                state.phase = 'refused'; return false;
            }
            return true;
        };
        const setRow = (key, status, detail) => {
            const r = discovery.rows.filter((x) => x.key === key)[0];
            if (r) { r.status = status; r.detail = detail || ''; }
        };

        const runDiscovery = guard('runDiscovery', async () => {
            if (discovery.phase === 'running') { stopScans(); return; }
            if (!scanGate(discovery)) return;
            const gen = ++scanGen; scanStop = false;
            discovery.phase = 'running'; discovery.progress = 0; discovery.code = '';
            discovery.rows = discoveryRows();
            const demo = !!(latest.data && latest.data.demo);
            if (demo) {
                const steps = ['מחפש יחידות…', 'בודק אותות נתמכים…', 'בודק PID…', 'בודק מיספיירים…'];
                for (let i = 0; i < steps.length; i++) {
                    if (!scanAlive(gen, discovery)) return;
                    discovery.step = steps[i]; discovery.progress = (i + 1) / steps.length;
                    await sleep(450);
                }
                discovery.rows = demoDiscoveryRows();
                discovery.code = discoverySummaryCode(discovery.rows);
                discovery.phase = 'done'; discovery.step = '';
                return;
            }
            const link = await readyLink(discovery);
            if (!link) return;
            let requests = 0;
            const total = discoveryWorstCase([0x12, 0x13]);
            const tick = (stepHe) => {
                requests++;
                discovery.step = stepHe;
                discovery.progress = Math.min(1, requests / total);
                return requests <= DISCOVERY_CAP && scanAlive(gen, discovery);
            };
            const report = { when: new Date().toISOString(), units: [], supported: {}, pids: {}, misfires: {}, dids: {} };
            const safePhys = async (ecu, sid, data, accept) => {
                try { return await link.physical(ecu, sid, data, 1500, accept); }
                catch (e) { log.error('discovery request ' + hex2(ecu) + ' ' + e); return null; }
            };
            try {
                if (!tick('מחפש יחידות…')) return;
                let found = null;
                try { found = await link.discover({ idleMs: 1500, maxMs: 6000 }); }
                catch (e) { log.error('discovery discover: ' + e); found = new Map([[0x12,''],[0x13,''],[0x18,'']]); }
                const addrs = found ? Array.from(found.keys()) : [];
                report.units = addrs.map((a) => ({ ecu: hex2(a), name: ECU[a] || '', sgbd: found.get(a) || '' }));
                setRow('units', addrs.length ? 'found' : 'missing', addrs.length + ' units');
                const engineUnits = [0x12].concat(addrs.indexOf(0x13) >= 0 ? [0x13] : []);
                setRow('dme2', engineUnits.length > 1 ? 'found' : 'missing',
                    engineUnits.length > 1 ? 'ECU 13' : 'ECU 13 not found');
                setRow('knock', 'missing', 'no candidate');
                // candidate DIDs (read-only): EGS DA12 / DME 4650 gearbox,
                // DME 4436 / 42B9 oil pressure. Each failure just moves on.
                for (const [key, rowKey, fmt] of [
                    ['gearboxTemp', 'gearboxTemp', (v) => Math.round(v) + 'C'],
                    ['oilPressureBar', 'oilPressure', (v) => v.toFixed(1) + 'bar'],
                ]) {
                    if (!tick('בודק DID ' + key + '…')) return;
                    // wake + one retry (0.32.0): gearbox temp read 35 C
                    // on Gauges yet a second scan said unavailable -
                    // the EGS had hit the silent-skip after earlier
                    // unanswered probes.
                    if (link.wake) { link.wake(0x18); link.wake(0x12); link.wake(0x13); }
                    let v = null;
                    try { v = await diagReader.value(key, TRACK_PIDS[key]); } catch (e) { v = null; }
                    if (v === null) {
                        if (link.wake) { link.wake(0x18); link.wake(0x12); link.wake(0x13); }
                        await sleep(400);
                        try { v = await diagReader.value(key, TRACK_PIDS[key]); } catch (e) { v = null; }
                    }
                    report.dids[key] = v;
                    const pick = diagReader.pick[key];
                    const cand = TRACK_PIDS[key][pick || 0];
                    setRow(rowKey, v === null ? 'missing' : 'found',
                        v === null ? 'DID no answer' : hex2(cand.ecu) + ' DID ' + cand.did + ' = ' + fmt(v));
                }
                const supported = {};
                for (const ecu of engineUnits) {
                    supported[ecu] = new Set();
                    for (const base of DISCOVERY_BITMAPS) {
                        if (base > 0 && !supported[ecu].has(base)) break; // chain bit clear
                        if (!tick('אותות נתמכים ECU ' + hex2(ecu) + '…')) return;
                        const reply = await safePhys(ecu, 0x01, [base],
                            (u) => (u[0] === 0x41 && u[1] === base) || (u[0] === 0x7F && u[1] === 0x01));
                        if (reply && reply[0] === 0x41) {
                            decodeSupportedPids(base, reply.slice(2, 6)).forEach((p) => supported[ecu].add(p));
                        }
                    }
                    report.supported[hex2(ecu)] = Array.from(supported[ecu]).map(hex2);
                }
                const pidTargets = [
                    [0x0F, 'chargeAir', (v) => Math.round(v) + 'C'],
                    [0x23, 'fuelRail', (v) => Math.round(v) + 'bar'],
                    [0x0E, 'timing', (v) => Math.round(v) + 'deg'],
                ];
                const lambdaPids = [0x24, 0x34, 0x44];
                for (const ecu of engineUnits) {
                    for (const pid of DISCOVERY_PIDS) {
                        if (supported[ecu].size && !supported[ecu].has(pid)) continue;
                        if (!tick('בודק PID ' + hex2(pid) + ' ECU ' + hex2(ecu) + '…')) return;
                        const reply = await safePhys(ecu, 0x01, [pid],
                            (u) => (u[0] === 0x41 && u[1] === pid) || (u[0] === 0x7F && u[1] === 0x01));
                        const ok = reply && reply[0] === 0x41;
                        const value = ok ? decodeDiscoveryPid(pid, reply.slice(2)) : null;
                        report.pids[hex2(ecu) + ':' + hex2(pid)] =
                            ok ? { raw: reply.slice(2).map(hex2).join(' '), value } : null;
                        if (!ok || value === null) continue;
                        const t = pidTargets.filter((x) => x[0] === pid)[0];
                        if (t && ecu === 0x12) setRow(t[1], 'found', '12 PID ' + hex2(pid) + ' = ' + t[2](value));
                        if (pid === 0x0B && ecu === 0x12) setRow('boost', 'found', '12 PID 0B = ' + Math.round(value) + 'kPa');
                        if (lambdaPids.indexOf(pid) >= 0 && ecu === 0x12) {
                            const cur = discovery.rows.filter((x) => x.key === 'lambda')[0];
                            if (!cur || cur.status !== 'found') {
                                setRow('lambda', 'found', '12 PID ' + hex2(pid) + ' = ' + value.toFixed(2));
                            }
                        }
                    }
                }
                ['chargeAir', 'boost', 'fuelRail', 'lambda', 'timing'].forEach((key) => {
                    const r = discovery.rows.filter((x) => x.key === key)[0];
                    if (r && r.status === 'pending') setRow(key, 'missing', 'no answer');
                });
                for (let u = 0; u < engineUnits.length; u++) {
                    const ecu = engineUnits[u];
                    if (!tick('מיספיירים ECU ' + hex2(ecu) + '…')) return;
                    if (link.wake) { link.wake(0x12); link.wake(0x13); }
                    let sup = null;
                    try { sup = await diagReader.supported(ecu, 0xA0); } catch (e) { sup = null; }
                    const cyls = u === 0 ? [0,1,2,3] : [4,5,6,7];
                    const counts = [null, null, null, null];
                    for (let i = 0; i < cyls.length; i++) {
                        if (!tick('מיספיירים צילינדר ' + (cyls[i] + 1) + '…')) return;
                        counts[i] = await readMisfire(cyls[i], false);
                    }
                    /* Retry pass (0.32.0) for cylinders that stayed
                     * silent: wake both DMEs (clears the silent-skip),
                     * brief pause, reverse order, deep routes incl.
                     * UDS F6xx service 06. */
                    const missing = cyls.map((c, i) => i).filter((i) => counts[i] === null).reverse();
                    if (missing.length) {
                        if (link.wake) { link.wake(0x12); link.wake(0x13); }
                        await sleep(400);
                        for (const i of missing) {
                            if (!tick('מיספיירים שוב צילינדר ' + (cyls[i] + 1) + '…')) return;
                            counts[i] = await readMisfire(cyls[i], true);
                        }
                    }
                    const answered = counts.filter((c) => c !== null).length;
                    report.misfires[hex2(ecu)] = { supported: sup, counts };
                    setRow(u === 0 ? 'misfire1' : 'misfire2',
                        answered === 4 ? 'found' : answered > 0 ? 'partial' : 'missing',
                        hex2(ecu) + ' DID ' + answered + '/4 answered');
                }
                if (engineUnits.length < 2) setRow('misfire2', 'missing', 'no ECU 13');
                discovery.rows.forEach((r) => { if (r.status === 'pending') { r.status = 'missing'; r.detail = r.detail || 'no answer'; } });
                discovery.progress = 1;
                discovery.code = discoverySummaryCode(discovery.rows);
                discovery.phase = 'done'; discovery.step = '';
                report.rows = discovery.rows; report.code = discovery.code; report.requests = requests;
                saveJson('m_judge_discovery.json', report);
                log.info('discovery done ' + discovery.code + ' requests ' + requests);
            } catch (e) {
                log.error('discovery: ' + (e && e.stack || e));
                if (gen === scanGen && !scanStop) {
                    discovery.rows.forEach((r) => { if (r.status === 'pending') { r.status = 'missing'; r.detail = r.detail || 'no answer'; } });
                    discovery.progress = 1;
                    discovery.code = discoverySummaryCode(discovery.rows);
                    discovery.phase = 'done';
                    discovery.step = 'הסריקה הסתיימה חלקית · מה שנמצא מסומן';
                }
            }
        });

        /* Fault reads (0.27.0): READ ONLY, exactly 19 02 / OBD 03 / 07
         * behind faultRequestAllowed() - 14 clear and everything else is
         * blocked in code. The QR log from the car (2026-12-31) showed why
         * this never worked there: app.json did not declare the TASU
         * interface, so every diagnostic request failed with "no SOME/IP
         * config for ...InternalTasu" (now declared in app.json signals).
         * Here: init() is awaited and a failed proxy is retried on the
         * next scan instead of being kept broken, the request mask is
         * FAULT_STATUS_MASK 0x0D (active+pending+confirmed only, 0.28.0:
         * stored/no-status records are not shown), a unit that refuses it
         * is retried with 0xFF and visibleFaults() filters the reply,
         * engine units fall back to OBD
         * 03/07, and the outcome always carries a clear Hebrew status
         * (faultOutcome) - no units / no answer is a failure with a next
         * step, never "done, no faults". */
        const faultRequest = async (ecu, sid, data) => {
            if (!faultRequestAllowed(sid, data)) throw new Error('blocked fault request ' + sid);
            if (!faultDiag || !faultDiag.p) {
                faultDiag = new Diag(ctx.signals, log);
                faultDiag.quiet = true; faultDiag.busyMs = 100; faultDiag.busyLog = false;
                await faultDiag.init();
                if (!faultDiag.p) throw new Error(faultDiag.error || 'no diagnostic link');
            }
            const accept = sid === 0x19
                ? (u) => (u[0] === 0x59 && u[1] === 0x02) || (u[0] === 0x7F && u[1] === 0x19)
                : (u) => u[0] === (sid === 0x07 ? 0x47 : 0x43) || (u[0] === 0x7F && u[1] === sid);
            return faultDiag.physical(ecu, sid, data, 3000, accept);
        };

        const runFaults = guard('runFaults', async () => {
            if (faults.phase === 'running') { stopScans(); return; }
            if (!scanGate(faults)) return;
            const gen = ++scanGen; scanStop = false;
            faults.phase = 'running'; faults.progress = 0; faults.list = []; faults.message = '';
            faults.total = null; faults.page = 0; faults.scroll = 0; faults.detailScroll = 0; faults.newScroll = 0; faults.units = 0; faults.scanned = null; faults.totalUnits = null; faults.hidden = 0; faults.selected = null; faults.selectedFromNew = false; faults.newOpen = false;
            const demo = !!(latest.data && latest.data.demo);
            if (demo) {
                const steps = ['מחפש יחידות…', 'קורא תקלות ממחשב מנוע…', 'קורא תקלות מגיר…'];
                faults.totalUnits = 18; faults.scanned = 0;
                for (let i = 0; i < steps.length; i++) {
                    if (!scanAlive(gen, faults)) return;
                    faults.step = steps[i]; faults.progress = (i + 1) / steps.length;
                    faults.scanned = Math.round(faults.progress * 18);
                    await sleep(450);
                }
                faults.list = demoFaults();
                faults.total = faults.list.length; faults.units = 18; faults.scanned = 18; faults.totalUnits = 18;
                faults.phase = 'done'; faults.step = ''; faults.message = '';
                faults.newList = faults.list.slice(0, 3); faults.newOpen = true; faults.newScroll = 0; // demo popup, never saved
                return;
            }
            const link = await readyLink(faults);
            if (!link) return;
            try {
                faults.step = 'מחפש יחידות…'; faults.progress = 0.03;
                let found = null, discoverErr = null;
                for (let attempt = 0; attempt < 2 && !found; attempt++) {
                    try { found = await link.discover(); }
                    catch (e) {
                        discoverErr = e;
                        log.error('faults discover attempt ' + (attempt + 1) + ': ' + e);
                        if (attempt === 0) await sleep(800);   // transport busy: once more
                    }
                    if (found && !found.size && attempt === 0) { found = null; await sleep(800); }
                    if (!scanAlive(gen, faults)) return;
                }
                if (!found && discoverErr) throw discoverErr;
                const addrs = (found ? Array.from(found.keys()) : []).slice(0, 40); // capped units
                faults.units = addrs.length; faults.totalUnits = addrs.length; faults.scanned = 0;
                const report = { when: new Date().toISOString(), units: [], faults: [] };
                for (let i = 0; i < addrs.length; i++) {
                    if (!scanAlive(gen, faults)) return;
                    const ecu = addrs[i];
                    faults.step = 'קורא תקלות ECU ' + hex2(ecu) + '…';
                    faults.progress = 0.05 + 0.95 * (i / Math.max(1, addrs.length));
                    let list = null, via = '19 02 0D', nrc = null;
                    let reply = await faultRequest(ecu, 0x19, [0x02, FAULT_STATUS_MASK]).catch(() => null);
                    list = parseDtcReport(reply);
                    if (list === null && reply && reply[0] === 0x7F) {
                        // refused the filtered mask: retry all, filter locally
                        nrc = reply[2];
                        via = '19 02 FF';
                        reply = await faultRequest(ecu, 0x19, [0x02, 0xFF]).catch(() => null);
                        list = parseDtcReport(reply);
                        if (list === null && reply && reply[0] === 0x7F) nrc = reply[2];
                    }
                    if (list === null && (ecu === 0x12 || ecu === 0x13)) {
                        via = 'OBD 03/07';
                        const obd = [];
                        let answered = false;
                        for (const sid of [0x03, 0x07]) {
                            if (!scanAlive(gen, faults)) return;
                            const r = await faultRequest(ecu, sid, []).catch(() => null);
                            const parsed = parseObdDtcs(r, sid);
                            if (parsed) { answered = true; parsed.forEach((f) => obd.push(f)); }
                        }
                        if (answered) list = obd;   // a refusal/no-answer stays null, not "0 faults"
                    }
                    const shown = list ? visibleFaults(list) : null;
                    if (list) faults.hidden += list.length - shown.length;
                    report.units.push({ ecu: hex2(ecu), name: ECU[ecu] || '', via, nrc,
                        answered: list !== null, count: shown ? shown.length : null,
                        hidden: list ? list.length - shown.length : null });
                    if (list !== null) faults.scanned++;
                    if (shown) {
                        shown.forEach((f) => {
                            const row = { ecu, name: ECU[ecu] || '', code: f.code, raw: f.raw, status: f.status, statusHe: f.statusHe };
                            faults.list.push(row); report.faults.push(row);
                        });
                    }
                    await sleep(60);   // polite pacing between units
                }
                faults.list = visibleFaults(faults.list);   // active/confirmed/pending, sorted
                faults.total = faults.list.length;
                faults.progress = 1;
                const outcome = faultOutcome(faults.units, faults.scanned);
                faults.phase = outcome.phase; faults.message = outcome.message; faults.step = '';
                report.total = faults.total; report.hidden = faults.hidden; report.scanned = faults.scanned; report.message = outcome.message;
                if (outcome.phase === 'done') {
                    /* Compare with the saved previous scan: only faults
                     * that were not there pop up, old ones stay in the
                     * regular list. A partial scan merges into the
                     * baseline (units that did not answer keep their
                     * known faults, so they are not "new" next time). */
                    const added = newFaults(prevFaults, faults.list);
                    faults.newList = added; faults.newOpen = added.length > 0; faults.newScroll = 0;
                    report.newFaults = added;
                    if (faults.scanned >= faults.units) {
                        report.baseline = faults.list;
                    } else {
                        const merged = {};
                        (prevFaults || []).concat(faults.list).forEach((f) => { merged[faultKey(f)] = f; });
                        report.baseline = Object.keys(merged).map((k) => merged[k]);
                    }
                    prevFaults = report.baseline;
                    saveJson(faultsFile, report);
                }
                log.info('faults ' + outcome.phase + ' shown ' + faults.total + ' hidden ' + faults.hidden +
                    ' scanned ' + faults.scanned + '/' + faults.units +
                    (outcome.message ? ' - ' + outcome.message : ''));
            } catch (e) {
                if (gen === scanGen) {
                    faults.phase = 'stopped'; faults.progress = 0;
                    faults.message = faults.step = 'שגיאה בקריאת התקלות · בדוק סוויץ׳ דלוק ונסה שוב';
                }
                log.error('faults: ' + (e && e.stack || e));
            }
        });

        const stopScans = guard('stopScans', () => {
            scanStop = true; scanGen++;
            if (diagLink && diagLink.cancel) diagLink.cancel();
            if (discovery.phase === 'running') { discovery.phase = 'stopped'; discovery.step = 'הסריקה נעצרה'; }
            if (faults.phase === 'running') {
                faults.phase = 'stopped'; faults.message = faults.step = 'קריאת התקלות נעצרה';
            }
        });

        /* ---------- mode switching + every pressable thing ----------
         * One actions table for all three input paths, so they can never
         * disagree about what a button does (0.27.0):
         *  - page targets (view.draw registers each drawn tab/button/gauge
         *    at its exact rect; touch + iDrive controller press them where
         *    the kit runs the screen, with a visible focus ring);
         *  - ctx.onTap rect checks (same rects, fallback);
         *  - the HMI mode buttons (standard/software fallback).
         * Opening Discovery/Faults starts its read-only scan by itself
         * (parked gate still applies, with a Hebrew reason when refused):
         * in the fallback layout canvas taps never reach the app, and the
         * old Scan/Read-faults bar buttons are gone with the bar. */
        const setMode = (i) => {
            splashDone = true;
            if (mode !== i && (mode === 5 || mode === 6)) stopScans();
            mode = i;
            gaugesSub = null;   // any top tab lands on the mode itself
            driftSub = null;
            diarySub = null;
            setDiagPolling();
            if (i === 5 && discovery.phase !== 'running' && discovery.phase !== 'done') runDiscovery();
            if (i === 6 && faults.phase !== 'running' && faults.phase !== 'done') runFaults();
        };
        const setGaugesSub = (sub) => {
            splashDone = true;
            if (mode !== 2 && (mode === 5 || mode === 6)) stopScans();
            mode = 2;
            gaugesSub = sub;    // switching sub-pages restarts polling below
            setDiagPolling();
        };
        const livePages = () => livePage(
            liveRowsForGroup(latest.live ? latest.live.rows : [], liveUi.group), liveUi.page).pages;
        // open the detail card for list index i; fromNew remembers the
        // new-faults window as the place back returns to
        const selectFault = (i, fromNew) => {
            const n = visibleFaults(faults.list).length;
            if (i < 0 || i >= n) return;
            faults.selected = i;
            faults.selectedFromNew = !!fromNew;
            const g = view.FAULT_SCROLL.detail;
            let sc = faults.detailScroll || 0;
            if (i * g.pitch < sc) sc = i * g.pitch;
            if (i * g.pitch + g.rowH > sc + g.h) sc = i * g.pitch + g.rowH - g.h;
            faults.detailScroll = clampFaultScroll(sc, n, g.pitch, g.rowH, g.h);
        };
        const actions = {
            mode: guard('actMode', (i) => setMode(i)),
            gaugesSub: guard('actGaugesSub', (sub) => setGaugesSub(sub)),
            driftSub: guard('actDriftSub', (sub) => { splashDone = true; mode = 0; driftSub = sub; }),
            petzaelKind: guard('actPetzaelKind', (k) => judge.petzael.setKind(k)),
            petzaelToggle: guard('actPetzaelToggle', () => { judge.petzael.toggleStart(Date.now()); saveRecords(true); }),
            petzaelMark: guard('actPetzaelMark', () => { judge.petzael.toggleStart(Date.now()); saveRecords(true); }),
            petzaelPoint: guard('actPetzaelPoint', (x, y) => judge.petzael.setStartPoint(x, y)),
            slot: guard('actSlot', (si) => applySettings(cycleGaugeSlot(judge.settings, si), false)),
            selectionToggle: guard('actSelection', (key) =>
                applySettings(toggleGaugeSignal(judge.settings, key), false)),
            liveGroup: guard('actLiveGroup', (key) => { liveUi.group = key; liveUi.page = 0; }),
            liveFreeze: guard('actLiveFreeze', () =>
                judge.liveData.setFrozen(!judge.liveData.frozen, Date.now())),
            liveReset: guard('actLiveReset', () => judge.liveData.resetMinMax()),
            liveNext: guard('actLiveNext', () => { liveUi.page = Math.min(livePages() - 1, liveUi.page + 1); }),
            livePrev: guard('actLivePrev', () => { liveUi.page = Math.max(0, liveUi.page - 1); }),
            // 0.40.0 dyno שמירה/השוואה: save persists the run in the
            // records file; compare overlays it dashed on the graph.
            dynoSave: guard('actDynoSave', () => {
                const run = judge.saveDynoRun(Date.now());
                dynoUi.message = run ? 'הריצה נשמרה' : 'אין ריצה לשמירה';
                dynoUi.until = Date.now() + 3500;
                if (run) saveRecords(true);
            }),
            dynoCompare: guard('actDynoCompare', () => {
                const okCompare = judge.toggleDynoCompare();
                dynoUi.message = okCompare
                    ? (judge.dyno.compareOn ? 'מציג ריצה קודמת' : 'השוואה כבויה')
                    : 'אין ריצה שמורה';
                dynoUi.until = Date.now() + 3500;
            }),
            diarySettings: guard('actDiarySettings', () => { diarySub = 'settings'; }),
            diaryBack: guard('actDiaryBack', () => { diarySub = null; }),
            settingsReset: guard('actSettingsReset', () =>
                applySettings(defaultSettings(judge.settings.model), true)),
            adjust: guard('actAdjust', (key, dir) =>
                applySettings(adjustSetting(judge.settings, key, dir), true)),
            discovery: guard('actDiscovery', () => runDiscovery()),
            faults: guard('actFaults', () => runFaults()),
            // continuous scroll: next/prev (controller) slide one viewport
            faultsNext: guard('actFaultsNext', () => {
                const g = view.FAULT_SCROLL.main, n = visibleFaults(faults.list).length;
                faults.scroll = clampFaultScroll((faults.scroll || 0) + g.h, n, g.pitch, g.rowH, g.h);
            }),
            faultsPrev: guard('actFaultsPrev', () => {
                const g = view.FAULT_SCROLL.main, n = visibleFaults(faults.list).length;
                faults.scroll = clampFaultScroll((faults.scroll || 0) - g.h, n, g.pitch, g.rowH, g.h);
            }),
            // tap a fault row -> Hebrew detail card; back -> list, or
            // back to the new-faults window when the detail was opened
            // from there (owner). Index is into the filtered
            // (active/confirmed/pending) list. The detail list scrolls
            // just enough to show the selection.
            faultsSelect: guard('actFaultsSelect', (i) =>
                selectFault(i, faults.selectedFromNew)),
            faultsBack: guard('actFaultsBack', () => {
                const backToNew = faults.selectedFromNew && faults.newList.length;
                faults.selected = null; faults.selectedFromNew = false;
                faults.newOpen = !!backToNew;
            }),
            // new-faults window: permanent button reopens it, a short
            // tap on a new fault opens its detail card (back returns
            // to this window), view jumps to the first new fault in
            // the regular list, close hides it
            faultsNewOpen: guard('actFaultsNewOpen', () => {
                if (faults.newList.length) faults.newOpen = true;
            }),
            faultsNewClose: guard('actFaultsNewClose', () => {
                faults.newOpen = false; faults.selectedFromNew = false;
            }),
            faultsNewSelect: guard('actFaultsNewSelect', (i) => {
                const nlist = visibleFaults(faults.newList || []);
                if (i < 0 || i >= nlist.length) return;
                const key = faultKey(nlist[i]);
                let list = visibleFaults(faults.list);
                let at = list.findIndex((f) => faultKey(f) === key);
                if (at < 0) {
                    // reopened after a restart, before any scan: the
                    // detail needs a list - seed it from the saved
                    // previous scan (or just the new faults)
                    const seed = (prevFaults || []).some((f) => faultKey(f) === key)
                        ? prevFaults : nlist;
                    faults.list = seed.slice();
                    list = visibleFaults(faults.list);
                    at = list.findIndex((f) => faultKey(f) === key);
                    if (at < 0) return;
                    faults.total = list.length;
                    if (faults.phase === 'idle') {
                        faults.phase = 'done'; faults.message = 'מהסריקה הקודמת';
                    }
                }
                faults.newOpen = false;
                selectFault(at, true);
            }),
            faultsNewView: guard('actFaultsNewView', () => {
                faults.newOpen = false; faults.selected = null;
                faults.selectedFromNew = false;
                const list = visibleFaults(faults.list);
                const first = faults.newList.length ? faultKey(faults.newList[0]) : null;
                const g = view.FAULT_SCROLL.main;
                for (let i = 0; i < list.length; i++) {
                    if (faultKey(list[i]) === first) {
                        faults.scroll = clampFaultScroll(i * g.pitch, list.length, g.pitch, g.rowH, g.h);
                        break;
                    }
                }
            }),
        };
        BUTTONS.forEach((btn, i) => {
            if (ui.onClick) ui.onClick(btn, guard('modeButton', () => setMode(i)));
            // 0.27.0 full screen, no bottom bar (app.json "bar": false): where
            // the kit runs the screen, the mode buttons leave the (undrawn)
            // bar - the Hebrew canvas tabs are the targets there (view.draw
            // registers them, focus ring visible), so the controller never
            // turns through invisible bar buttons. The HMI buttons stay for
            // the standard/software fallback. Sub-page actions (live,
            // misfires, selection, freeze, scan...) are canvas targets/taps
            // only; their old HMI buttons overflowed the bar and made it
            // page/jump (QR log + photos, 2026-12-31).
            if (ctx.hideButton) ctx.hideButton(btn);
        });
        // 0.28.1: gauges sub-pages as HMI buttons too, short labels so the
        // whole bar fits without scrolling. In the car (2026-12-31) nothing
        // on Gauges was pressable: renderd drops (not on screen), the page
        // falls back to the HMI image and canvas targets/taps never reach
        // the app - only HMI bar buttons work there. Hidden where the kit
        // runs the screen, like the mode buttons.
        if (ui.onClick) ui.onClick('BTN_PETZAEL', guard('petzaelButton', () => { splashDone = true; mode = 0; driftSub = 'petzael'; }));
        if (ctx.hideButton) ctx.hideButton('BTN_PETZAEL');
        [['BTN_LIVE', 'live'], ['BTN_MISFIRES', 'misfires'], ['BTN_SELECT', 'selection']]
            .forEach(([btn, sub]) => {
                if (ui.onClick) ui.onClick(btn, guard('subButton', () => setGaugesSub(sub)));
                if (ctx.hideButton) ctx.hideButton(btn);
            });
        const handleTap = guard('tap', (x, y) => {
                if (!splashDone) { skipSplash(); return; }
                const inRect = (r) => r && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
                const rects = view.tabRects();
                for (let i = 0; i < rects.length; i++) {
                    if (inRect(rects[i])) { actions.mode(i); return; }
                }
                if (mode === 0) {
                    const sr = view.driftSubRects();
                    if (inRect(sr.petzael)) { actions.driftSub('petzael'); return; }
                    if (inRect(sr.drift)) { actions.driftSub(null); return; }
                    if (driftSub === 'petzael') {
                        const pr = view.petzaelRects();
                        const pad = (r, px, py) => x >= r.x - px && x <= r.x + r.w + px && y >= r.y - py && y <= r.y + r.h + py;
                        if (pad(pr.start, 8, 8)) { actions.petzaelToggle(); return; }
                        if (inRect(pr.lap)) { actions.petzaelKind('lap'); return; }
                        if (inRect(pr.drift)) { actions.petzaelKind('drift'); return; }
                        if (inRect(pr.auto)) { actions.petzaelKind('auto'); return; }
                        if (inRect(pr.map)) {
                            actions.petzaelPoint((x - pr.track.x) / pr.track.w, (y - pr.track.y) / pr.track.h);
                            return;
                        }
                    }
                }
                if (mode === 2 && !gaugesSub) {
                    const gr = view.gaugesRects();
                    // drawn sub-page buttons first (exact rects), then gauge slots
                    if (inRect(gr.misfires)) { actions.gaugesSub('misfires'); return; }
                    if (inRect(gr.live)) { actions.gaugesSub('live'); return; }
                    if (inRect(gr.selection)) { actions.gaugesSub('selection'); return; }
                    for (let si = 0; si < gr.slots.length; si++) {
                        if (inRect(gr.slots[si])) { actions.slot(si); return; }
                    }
                }
                if (mode === 2 && gaugesSub === 'misfires' && inRect(view.gaugesRects().back)) {
                    actions.gaugesSub(null); return;
                }
                if (mode === 2 && gaugesSub === 'selection') {
                    const sr = view.selectionRects();
                    if (inRect(sr.back)) { actions.gaugesSub(null); return; }
                    for (const card of sr.cards) {
                        if (inRect(card)) { actions.selectionToggle(card.key); return; }
                    }
                }
                if (mode === 2 && gaugesSub === 'live') {
                    const lr = view.liveRects();
                    if (inRect(lr.back)) { actions.gaugesSub(null); return; }
                    for (const chip of lr.chips) {
                        if (inRect(chip)) { actions.liveGroup(chip.key); return; }
                    }
                    if (inRect(lr.freeze)) { actions.liveFreeze(); return; }
                    if (inRect(lr.reset)) { actions.liveReset(); return; }
                    if (inRect(lr.next)) { actions.liveNext(); return; }
                    if (inRect(lr.prev)) { actions.livePrev(); return; }
                }
                if (mode === 3) {
                    const dr = view.dynoRects();
                    if (inRect(dr.save)) { actions.dynoSave(); return; }
                    if (inRect(dr.compare)) { actions.dynoCompare(); return; }
                }
                if (mode === 4 && !diarySub && inRect(view.settingsRects().open)) {
                    actions.diarySettings(); return;
                }
                if (mode === 4 && diarySub === 'settings') {
                    const sr = view.settingsRects();
                    if (inRect(sr.back)) { actions.diaryBack(); return; }
                    if (inRect(sr.reset)) { actions.settingsReset(); return; }
                    for (const row of sr.rows) {
                        if (row.key === 'language') continue;   // no stepper drawn there
                        if (inRect(row.plus)) { actions.adjust(row.key, 1); return; }
                        if (inRect(row.minus)) { actions.adjust(row.key, -1); return; }
                    }
                }
                if (mode === 5 && inRect(view.discoveryRects().button)) { actions.discovery(); return; }
                if (mode === 6) {
                    const fr = view.faultsRects();
                    const rowAt = (geom, scroll, count) => {
                        if (!inRect(geom)) return -1;
                        const rel = y - geom.y + scroll;
                        const at = Math.floor(rel / geom.pitch);
                        return (at >= 0 && at < count && rel - at * geom.pitch < geom.rowH)
                            ? at : -1;
                    };
                    if (faults.newOpen && faults.newList.length) {
                        if (inRect(fr.newView)) { actions.faultsNewView(); return; }
                        if (inRect(fr.newClose)) { actions.faultsNewClose(); return; }
                        // short tap on a new fault -> its detail card
                        // (a drag scrolls instead and never reaches here)
                        const nlist = visibleFaults(faults.newList);
                        const nscroll = view.faultScrolls(faults, [], nlist).new;
                        const at = rowAt(view.FAULT_SCROLL.new, nscroll, nlist.length);
                        if (at >= 0) actions.faultsNewSelect(at);
                        return; // popup blocks the list underneath
                    }
                    if (faults.phase === 'running' && inRect(fr.scanStop)) { actions.faults(); return; }
                    if (inRect(fr.newBtn)) { actions.faultsNewOpen(); return; }
                    const flist = visibleFaults(faults.list);
                    const scrolls = view.faultScrolls(faults, flist, faults.newList);
                    if (faults.selected !== null && faults.selected !== undefined && flist.length) {
                        if (inRect(fr.back)) { actions.faultsBack(); return; }
                        const at = rowAt(view.FAULT_SCROLL.detail, scrolls.detail, flist.length);
                        if (at >= 0) actions.faultsSelect(at);
                        return;
                    }
                    if (inRect(fr.button)) { actions.faults(); return; }
                    const at = rowAt(view.FAULT_SCROLL.main, scrolls.main, flist.length);
                    if (at >= 0) actions.faultsSelect(at);
                }
        });
        if (ctx.onTap) ctx.onTap(handleTap);
        /* Continuous finger scroll on the fault lists (owner preview
         * faults-scroll.png): the list follows the finger pixel for
         * pixel, not page by page - main list, detail card left list
         * and the new-faults window alike. ctx.onTouch takes the whole
         * gesture only when the finger lands on a scrollable list
         * viewport; everywhere else it returns false and the kit's
         * tabs/targets/taps run as before (חדשות / סרוק שוב / popup
         * buttons unchanged). A drag past the threshold scrolls and
         * suppresses the tap; a short press is handed to handleTap on
         * release, so tapping a row still opens its detail. */
        let faultDragActive = false;
        if (ctx.onTouch) {
            let drag = null;
            ctx.onTouch(guard('faultScroll', (phase, x, y) => {
                // 0.41.0: any finger on the splash opens the app at once
                if (!splashDone) { if (phase === 1) skipSplash(); return true; }
                const inRect = (r) => r && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
                if (phase === 1) {
                    drag = null; faultDragActive = false;
                    if (mode !== 6 || faults.phase === 'running') return false;
                    const flist = visibleFaults(faults.list);
                    const nlist = visibleFaults(faults.newList || []);
                    const scrolls = view.faultScrolls(faults, flist, nlist);
                    const zones = (faults.newOpen && nlist.length)
                        ? [{ kind: 'new', geom: view.FAULT_SCROLL.new, count: nlist.length, field: 'newScroll' }]
                        : (faults.selected !== null && faults.selected !== undefined && flist.length)
                            ? [{ kind: 'detail', geom: view.FAULT_SCROLL.detail, count: flist.length, field: 'detailScroll' }]
                            : [{ kind: 'main', geom: view.FAULT_SCROLL.main, count: flist.length, field: 'scroll' }];
                    const zone = zones[0];
                    const max = zone.count * zone.geom.pitch
                        - (zone.geom.pitch - zone.geom.rowH) - zone.geom.h;
                    if (max <= 0 || !inRect(zone.geom)) return false;
                    drag = { x0: x, y0: y, start: scrolls[zone.kind],
                        geom: zone.geom, count: zone.count, field: zone.field, dragged: false };
                    faultDragActive = true;
                    return true;
                }
                if (!drag) return false;
                if (phase === 2) {
                    const dx = x - drag.x0, dy = y - drag.y0;
                    if (Math.abs(dy) > 12 || Math.abs(dx) > 24) drag.dragged = true;
                    faults[drag.field] = clampFaultScroll(drag.start - dy,
                        drag.count, drag.geom.pitch, drag.geom.rowH, drag.geom.h);
                    return true;
                }
                if (phase === 3) {
                    const tap = !drag.dragged
                        && Math.abs(x - drag.x0) < 12 && Math.abs(y - drag.y0) < 12;
                    drag = null; faultDragActive = false;
                    if (tap) handleTap(x, y);
                    return true;
                }
                return false;
            }));
        }

        /* ---------- render ----------
         * 0.27.0 full screen: app.json "bar": false, so in the full layout
         * there is no slim/HMI bottom bar and the page may reach below its
         * 520 px to the screen's bottom. cv.extra (logical px below 520)
         * MUST be read on every presented frame, splash included: reading
         * it is what tells display.js this page reaches down (extraUsed),
         * which pins the placement oy at oyTop; a frame that does not read
         * it is centred instead (oyMid) and the whole picture jumps up/down
         * between frames. Content itself never moves - view only fills the
         * backdrop down to H + extra. Paced to ~30 fps: the GPU loop is
         * tick-driven (up to 60), and redrawing this screen at 60 only
         * costs the head unit; identical frames are already skipped by
         * the kit. Software path keeps the loop's 10 fps. */
        // 0.29.0 stability (QR log 2026-12-31, 209 renderd reconnects):
        // at 30 fps with ~6k-word frames the renderer dropped every
        // 3-5 s; each drop fell back to the software path, which plays
        // the whole frame on the Canvas + PNG-encodes it at the loop's
        // fps - saturating the JS thread so renderd could not stay up
        // (the jump/offset/dead taps in Drift and Gauges). Now: GPU
        // pace like the proven startup animation (15 fps drift/launch,
        // 10 gauges/live, 5 static pages) and the software fallback
        // loop at 2 fps, so a drop recovers instead of spiralling.
        const frameMs = () => (!splashDone ? 66
            : mode === 6 && faultDragActive ? 66
            : mode === 0 || mode === 1 ? 66
            : mode === 3 || (mode === 2 && (!gaugesSub || gaugesSub === 'live')) ? 100 : 200);
        let lastFrame = 0;
        renderLoop = ctx.loop('MAIN', 2, guard('render', () => {
            const now = Date.now();
            const pace = frameMs();
            if (now - lastFrame < pace) return pace - (now - lastFrame);
            lastFrame = now;
            // refresh the snapshot clock so running timers tick between samples
            latest = judge.snapshot(now);
            const cv = ctx.canvas(W, H);
            const fullH = H + (cv.extra || 0);
            // 0.28.0: pin reaches even when extra is momentarily 0 (renderer
            // not own() that frame): record.js only marked extraUsed for a
            // non-zero extra, so placement toggled oyTop<->oyMid and the
            // whole screen jumped. This page always reaches down.
            cv.extraUsed = true;
            const splashT = (now - splashT0) / 1600;
            if (!splashDone && splashT < 1) {
                view.drawSplash(cv, splashT, { model: model(), fullH, onSkip: skipSplash, demo: !!(latest.data && latest.data.demo) });
            } else {
                splashDone = true;
                try {
                view.draw(cv, {
                    mode, gaugesSub, driftSub, appTitle: 'M POWER IL', diarySub, settingsPage: diarySub === 'settings',
                    misfirePage: gaugesSub === 'misfires',
                    livePage: gaugesSub === 'live', model: model(), fullH,
                    actions,   // view registers every drawn button as a target
                    settings: latest.settings,
                    data: latest.data, drift: latest.drift, petzael: latest.petzael, launch: latest.launch, dyno: latest.dyno,
                    misfires: latest.misfires,
                    gauges: latest.gauges, live: latest.live, liveUi,
                    diary: latest.diary, discovery, faults,
                    dynoUi: { message: now < dynoUi.until ? dynoUi.message : '' },
                });
                } catch (e) {
                    // 0.41.0: a draw throw must never leave the last
                    // presented frame (the splash) frozen on screen:
                    // send a plain backdrop frame and log, next frame retries.
                    log.error('draw: ' + (e && e.stack || e));
                    try { cv.fillRect(0, 0, W, fullH, '#02060B'); cv.text('M POWER IL', W / 2, fullH / 2, 64, '#ffffff', { align: 'center', font: 'bold', spacing: 2 }); } catch (e2) { /* ignore */ }
                }
            }
            const p = ui.image('MAIN_GFX', cv);
            if (p && p.catch) p.catch(() => {});
            return pace;   // rest until the next paced frame (0.29.0)
        }));

        // 0.30.0: pictures load in the background, staggered after the
        // splash, never inside a tab-press frame (view.js preloadImage).
        if (view.preloadImage) {
            view.preloadImage('frontimage');
            setTimeout(() => view.preloadImage('ringimage'), 1800);
            setTimeout(() => view.preloadImage('rearimage'), 3200);
            setTimeout(() => view.preloadImage('petzaelimage'), 4200);
        }
        log.info('M Power IL started, model ' + model() + ', records ' + (saved ? 'loaded' : 'fresh'));
    },
});
