'use strict';
/**
 * M8 GTA Startup - a 9.3 second splash: photo zoom into her eye, the drift video, then the trophy alone on black for the BMW M8 Gran Coupe (iDrive 7 / MGU).
 *
 * How it starts (idrive7-apps kit, cauliflowermossgrape/idrive7-apps):
 *   app.json "autostart": true -> build.py writes mguAppStartType "autostart" into the
 *   package, so the platform starts this app by itself when the head unit wakes.
 *   An autostart start has no screen in front: the app runs hidden (Redline and
 *   Engine Config use the same start to bring their HUD/flap back). There is no
 *   documented platform call that forces an app's centre screen to the front at
 *   boot, so this app does the closest things that exist:
 *     1. on an AUTOSTART start it asks the HMI to open its MAIN state
 *        (ui.open = rhmi.openState, the same call Doom uses to open its GAME
 *        state). If the HMI honours it, the splash plays full-screen and then
 *        closes itself back to the menu after ~9.3 s. The welcome/driver-
 *        profile screen can block openState for longer than the old ~1 minute
 *        of asks, so asks now continue for up to 5 minutes with backoff, and
 *        a home-screen widget "shown" event (home reached, profile gone)
 *        triggers an immediate ask. Asking stops for good as soon as MAIN
 *        shows, the user closes it, the setting is turned off, or the car
 *        starts moving (kit parked check, optional speed signal). On this
 *        car MAIN can show UNDER the welcome/profile popup (QR log
 *        2026-12-30: try 1 opened MAIN, then "covered by an HMI popup", and
 *        the splash played out hidden and auto-closed). So an autostart
 *        splash covered by a popup pauses (no auto-close while covered)
 *        and replays from the start when focus returns - the profile
 *        screen being dismissed - up to a few times.
 *     2. a home-screen widget (app.json startWidget, like eDrive's): put the big
 *        tile on the home screen and the same animation plays in the tile every
 *        time the home screen shows, then rests on the final frame. A tap opens
 *        the full-screen splash.
 *     3. opening the app from its tile always plays it.
 *   The app reads no vehicle signals and writes nothing to the car.
 *
 * Every callback is guarded: a throw here must never crash the app (MainApp
 * counts crashes and can uninstall a crashing app).
 */
const mgu = require('./kit/mgu');
const { Canvas } = require('./kit/canvas');
const { drawScene, DURATION } = require('./scene');

// True full screen needs the kit's GPU layout (display.js): renderer=auto +
// layout=full (app.json defaults, reset) puts the renderer's surface over
// the whole screen; with "bar": false there is no bottom bar, and reading
// cv.extra makes the page reach down to the screen's bottom instead of
// stopping above the HMI's bar (the black strip in 1.5.0, which drew in
// software into the HMI's 1600x520 image only). Frames go through
// ctx.canvas (a Recorder) + scene.js pictures; the earlier black GPU
// attempts were the frames.js parser stack overflow, fixed in 1.4.1.
// If the renderer is unavailable the kit plays the same recording into
// the HMI image in software, so the splash still shows.
const W = 1600, H = 520;
const FPS = 15;                   // time-based, frames skip if needed
const WIDGET_W = 768, WIDGET_H = 512; // startWidget size 384x256 at scale 2

mgu.run({
    // autostart apps must provide background(): without it an autostart start has no
    // RHMI screens and the kit idles forever, so a tile tap never opens the app
    // (kit/runtime/mgu.js runInner; gforce does the same). Nothing to do back here:
    // the splash itself runs in start() when the tile/widget opens it.
    async background(bg) {
        try { bg.log.info('background start (autostart), waiting for tile/widget'); } catch (e) { /* ignore */ }
        return {};
    },
    async start(ctx) {
        const { ui, settings, log } = ctx;
        const guard = (name, fn) => function () {
            try { return fn.apply(null, arguments); }
            catch (e) { try { log.error(name + ': ' + (e && e.stack || e)); } catch (e2) { /* ignore */ } return null; }
        };
        const seconds = () => {
            const v = Number(settings.get('seconds'));
            return v >= 3 && v <= 10 ? v : DURATION;
        };

        /* ---------- full-screen splash ---------- */
        let playStart = 0;        // ms timestamp of the current play, 0 = not playing
        let auto = null;          // autostart ask state, see bottom of start()
        let autoSplash = false;   // current splash came from autostart (survives stopAuto)
        let covered = false;      // autostart splash paused under an HMI popup (profile screen)
        let pausedElapsed = 0;    // seconds into the splash when it was covered
        let coverTimer = null;    // gives up if the popup never clears
        let replays = 0;          // popup replays this start, capped
        const stopAuto = (why) => {
            if (!auto || auto.done) return;
            auto.done = true;
            if (auto.timer) { clearTimeout(auto.timer); auto.timer = null; }
            log.info('autostart: asking stopped (' + why + ') after ' + auto.tries +
                ' asks, ' + Math.round((Date.now() - auto.t0) / 1000) + ' s');
        };
        let closeTimer = null;
        const stopClose = guard('stopClose', () => {
            if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
        });
        const close = guard('close', () => {
            stopAuto('splash closed');
            stopClose();
            if (coverTimer) { clearTimeout(coverTimer); coverTimer = null; }
            covered = false; autoSplash = false;
            playStart = 0;
            if (ui.isVisible && ui.isVisible('MAIN')) {
                // rhmi.closeState: back to whatever was in front (the menu)
                Promise.resolve(ui.close('MAIN')).catch((e) => log.warn('close: ' + e));
            }
        });
        // no bottom bar while playing: app.json "bar": false (kit draws none,
        // HMI buttons stay under the surface); Settings is the header tab
        const play = guard('play', (why) => {
            playStart = Date.now();
            covered = false;
            if (coverTimer) { clearTimeout(coverTimer); coverTimer = null; }
            stopClose();
            log.info('splash playing (' + why + '), ' + seconds() + ' s');
            closeTimer = setTimeout(guard('autoClose', () => {
                if (settings.get('autoClose') !== false) close();
                else { playStart = 0; }
            }), seconds() * 1000 + 250);
            if (closeTimer.unref) closeTimer.unref();
        });

        if (ui.onVisible) {
            ui.onVisible(guard('onVisible', (name, on) => {
                if (name !== 'MAIN') return;
                if (on) {
                    if (auto && !auto.done) autoSplash = true;
                    stopAuto('MAIN visible'); play('screen shown');
                } else { stopClose(); covered = false; autoSplash = false; playStart = 0; }
            }));
        }
        if (ui.onFocus) {
            ui.onFocus(guard('onFocus', (name, on) => {
                if (name !== 'MAIN' || !autoSplash || !playStart) return;
                if (!on && !covered) {
                    // profile/welcome popup over the splash: freeze it and
                    // cancel auto-close, or it plays out unseen behind it
                    covered = true;
                    pausedElapsed = Math.min(seconds(), (Date.now() - playStart) / 1000);
                    stopClose();
                    log.info('autostart: splash covered by popup at ' +
                        pausedElapsed.toFixed(1) + ' s, paused until it clears');
                    coverTimer = setTimeout(guard('coverTimeout', () => {
                        log.warn('autostart: popup still covering after 5 min, closing splash');
                        close();
                    }), 5 * 60 * 1000);
                    if (coverTimer.unref) coverTimer.unref();
                } else if (on && covered) {
                    covered = false;
                    if (coverTimer) { clearTimeout(coverTimer); coverTimer = null; }
                    if (replays < 5) {
                        replays++;
                        log.info('autostart: popup cleared, replaying splash from start (' + replays + ')');
                        play('popup cleared');
                    } else {
                        // resume where it froze instead of restarting forever
                        playStart = Date.now() - pausedElapsed * 1000;
                        stopClose();
                        closeTimer = setTimeout(guard('autoClose', () => {
                            if (settings.get('autoClose') !== false) close();
                            else { playStart = 0; }
                        }), Math.max(250, (seconds() - pausedElapsed) * 1000 + 250));
                        if (closeTimer.unref) closeTimer.unref();
                        log.info('autostart: popup cleared, resuming splash');
                    }
                }
            }));
        }
        if (ui.onClick) {
            ui.onClick('BTN_REPLAY', guard('replay', () => { autoSplash = false; play('replay button'); }));
        }
        if (ctx.onTap) {
            ctx.onTap(guard('tap', () => { if (settings.get('tapToClose') !== false) close(); }));
        }

        ctx.loop('MAIN', FPS, guard('render', () => {
            if (!playStart) playStart = Date.now();
            const t = covered ? pausedElapsed
                : Math.min(seconds(), (Date.now() - playStart) / 1000);
            const cv = ctx.canvas(W, H);
            // logical px below the page in the full layout: draw that far
            // down so the animation fills to the bottom of the screen
            const fullH = H + (cv.extra || 0);
            cv.clear('#12002b');
            // scene time is authored for DURATION; stretch it to the chosen length
            drawScene(cv, W, fullH, t * (DURATION / seconds()));
            return ui.image('MAIN_GFX', cv);
        }));

        /* ---------- home-screen widget ---------- */
        // Plays once when the widget becomes visible, then rests on the last frame
        // (identical frames are not re-pushed by the kit, so it costs nothing).
        let widgetStart = 0;
        let widgetCanvas = null;
        if (ctx.widget) {
            if (ctx.widget.onChange) {
                ctx.widget.onChange(guard('widgetChange', (why) => {
                    if (why === 'shown' || why === 'placed' || why === 'ready') {
                        widgetStart = Date.now();
                        // home screen reached: the welcome/profile screen is
                        // gone, so ask right away instead of waiting out the
                        // backoff (debounced, and only a few such triggers)
                        if (auto && !auto.done && why === 'shown' && auto.widgetAsks < 3 &&
                            Date.now() - auto.lastAsk > 1500) {
                            auto.widgetAsks++;
                            log.info('autostart: home widget shown, asking now');
                            if (auto.timer) { clearTimeout(auto.timer); auto.timer = null; }
                            auto.ask('widget shown');
                        }
                    }
                }));
            }
            ctx.widget.loop(8, guard('widgetDraw', () => {
                if (!widgetStart) widgetStart = Date.now();
                const t = Math.min(seconds(), (Date.now() - widgetStart) / 1000);
                if (!widgetCanvas) widgetCanvas = new Canvas(WIDGET_W, WIDGET_H);
                const cv = widgetCanvas.clear('#12002b');
                drawScene(cv, WIDGET_W, WIDGET_H, t * (DURATION / seconds()));
                return cv;
            }));
        }

        /* ---------- autostart: ask the HMI to bring the splash up ---------- */
        const reason = String(ctx.app && ctx.app.startReason);
        log.info('started, reason ' + reason + ', openAtStart=' + settings.get('openAtStart'));
        if (reason === 'AUTOSTART' && settings.get('openAtStart') !== false) {
            // The HMI may still be waking, and on this car the welcome/driver-
            // profile screen blocks openState until the driver dismisses it,
            // which can take well over the old ~1 minute of asks (24 x 2.5 s).
            // So keep asking for up to 5 minutes: every 2.5 s for the first
            // minute, then 5 s, then 10 s (about 60 light asks in total, no
            // busy loop). The kit exposes no global HMI/profile state to apps
            // (only our own states' visibility/focus and the home widget's
            // shown/hidden), so the widget trigger above plus this longer
            // window is the supported approximation. Asking stops for good
            // when MAIN shows, the user closes the splash, openAtStart is
            // turned off, the car starts moving, or the 5 minutes run out.
            // If it never shows, the home-screen widget still plays it.
            let parked = null;
            try { parked = require('./kit/parked').watch(ctx, log); }
            catch (e) { try { parked = require('../../kit/runtime/parked').watch(ctx, log); } catch (e2) { /* no speed: asks rely on the time window */ } }
            const WINDOW_MS = 5 * 60 * 1000;
            auto = { t0: Date.now(), tries: 0, timer: null, done: false,
                     inFlight: false, lastAsk: 0, widgetAsks: 0, ask: null };
            const delayFor = (elapsedMs) =>
                elapsedMs < 60 * 1000 ? 2500 : elapsedMs < 180 * 1000 ? 5000 : 10000;
            const schedule = () => {
                if (!auto || auto.done) return;
                const elapsed = Date.now() - auto.t0;
                if (elapsed >= WINDOW_MS) {
                    log.warn('autostart: MAIN never showed in 5 min (' + auto.tries +
                        ' asks; HMI/profile screen ignored openState?)');
                    stopAuto('5 min window over');
                    return;
                }
                auto.timer = setTimeout(() => { auto.timer = null; auto.ask('timer'); },
                    Math.min(delayFor(elapsed), WINDOW_MS - elapsed));
                if (auto.timer.unref) auto.timer.unref();
            };
            auto.ask = guard('askOpen', (why) => {
                if (!auto || auto.done) return;
                if (settings.get('openAtStart') === false) { stopAuto('openAtStart off'); return; }
                if (ui.isVisible && ui.isVisible('MAIN')) { stopAuto('MAIN visible'); return; }
                if (parked && parked.moving()) { stopAuto('car moving, ' + parked.speed() + ' km/h'); return; }
                if (Date.now() - auto.t0 >= WINDOW_MS) { schedule(); return; }
                if (auto.inFlight) { schedule(); return; } // previous open still unanswered
                auto.tries++;
                auto.lastAsk = Date.now();
                auto.inFlight = true;
                const n = auto.tries;
                log.info('autostart: asking HMI to open MAIN (try ' + n + ', ' +
                    Math.round((Date.now() - auto.t0) / 1000) + ' s, ' + why + ')');
                Promise.resolve(ui.open('MAIN'))
                    .then(() => log.info('autostart: open MAIN call returned (try ' + n +
                        ', visible=' + !!(ui.isVisible && ui.isVisible('MAIN')) + ')'))
                    .catch((e) => log.warn('open MAIN: ' + e))
                    .then(() => { if (auto) auto.inFlight = false; });
                schedule();
            });
            log.info('autostart: asking for up to 5 min (2.5 s, then 5 s, then 10 s apart)');
            auto.timer = setTimeout(() => { auto.timer = null; auto.ask('first'); }, 800);
            if (auto.timer.unref) auto.timer.unref();
        }
    },
});
