'use strict';
/**
 * M8 GTA Startup - a 9.3 second splash: photo zoom into her eye, the drift video, then the trophy alone on black for BMW iDrive 7 and iDrive 8 (MGU; M8 / M3).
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
 *        of asks, so asks now continue for up to 10 minutes with backoff, and
 *        a home-screen widget "shown" event (home reached, profile gone)
 *        triggers an immediate ask. Asking stops for good as soon as MAIN
 *        shows, the user closes it, the setting is turned off, or the car
 *        starts moving (kit parked check, optional speed signal). On this
 *        car MAIN can show UNDER the welcome/profile popup (QR log
 *        2026-12-30: try 1 opened MAIN, then "covered by an HMI popup", and
 *        the splash played out hidden and auto-closed). So an autostart
 *        splash covered by a popup pauses (no auto-close while covered)
 *        and replays from the start when focus returns - the profile
 *        screen being dismissed - up to a few times. The focus event
 *        alone proved unreliable (1.9.2 on this car: the splash only
 *        appeared ~2 minutes after the profile screen was dismissed,
 *        because dismissing it can also hide MAIN back to the apps
 *        screen, which used to throw the pending splash away, and the
 *        focus event itself can lag). So while covered the app also
 *        polls focus/visibility every 300 ms, re-asks openState at once
 *        if MAIN was hidden, and treats a home-widget "shown" as the
 *        popup having cleared - whichever comes first replays it.
 *        1.10.3: the same applies to a Check Control popup (broken front
 *        sensor on this car): it can cover the splash after it briefly
 *        was in front, and the focus-loss event can be missing, so the
 *        pending poll also detects focus/renderer loss itself and pauses
 *        instead of playing out unseen, the auto-close timer refuses to
 *        close while not in front, and the pending window is 10 minutes
 *        so there is time to dismiss the Check Control message - then
 *        the splash pops from the start, once. Driving, a tap, leaving
 *        after a visible play, or the window ending cancels it for good.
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

// iDrive 8 (2880x960, app area 2880x764 under the status strip) is much
// wider than the kit's 1600x520 logical page: display.js centres that page
// with grey margins at the sides. The splash instead fills the renderer's
// whole visible area: from the placement (surface px = logical * scale +
// offset) the visible logical rectangle is (-ox/scale, -oy/scale,
// pl.w/scale, pl.h/scale), and scene.js draws into it (whole frame
// contained over a darkened cover backdrop, no crop/distortion). iDrive 7
// (1920x720) keeps the proven 1600 x (520+extra) drawing exactly as before.
function splashView(ctx, cv) {
    try {
        const d = ctx.display, gpu = d && d.gpu, pl = d && d.place;
        if (!gpu || !gpu.screen || !pl || !pl.full || !(pl.scale > 0)) return null;
        if (gpu.screen.w !== 2880 || gpu.screen.h !== 960) return null; // ID7: unchanged
        return {
            x: -pl.ox / pl.scale, y: -pl.oy / pl.scale,
            w: pl.w / pl.scale, h: pl.h / pl.scale,
        };
    } catch (e) { return null; }
}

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
        let coverPoll = null;     // 300 ms watch while covered (focus event can lag/vanish)
        let coveredSince = 0;     // ms timestamp the popup covered the splash
        let lastReopen = 0;       // last openState re-ask while covered+hidden
        let parkedRef = null;     // speed watch, set in the autostart block below
        let replays = 0;          // popup replays this start, capped
        // 1.9.2 QR log: no covered/focus event arrived at all - the splash
        // played its 10 s at wake (behind/before the profile screen) and
        // auto-closed unseen. So an autostart splash stays PENDING for up
        // to PENDING_MS: it cycles instead of closing, re-asks openState
        // while it is not in front, and restarts at once on any sign the
        // profile/Check Control popup was dismissed (widget shown, focus,
        // visibility, renderer back on screen). Tap, driving, or the
        // window ending ends it. 1.10.3: 10 minutes, enough to read and
        // dismiss a Check Control message first.
        let pending = false;      // autostart splash not yet done being seen
        let pendingSince = 0;     // wake timestamp the pending window runs from
        const PENDING_MS = 10 * 60 * 1000;
        let pendingPoll = null;
        // 1.10.1: exactly once per wake. The 1.9.3 pending logic treated
        // every later focus/visibility/home event (including the user
        // leaving to the radio) as another profile dismissal and kept
        // reopening/restarting the splash. Once one visible play has run,
        // or the splash was closed (tap, auto-close, leaving MAIN, driving,
        // timeout), wakeDone latches: all pending asks/timers are cancelled
        // and no focus/visibility/widget event can retrigger it until the
        // next AUTOSTART start. Waiting behind the welcome screen is kept:
        // while covered/not-yet-seen it stays pending, and the first
        // dismissal sign restarts it once, immediately, as the one play.
        let wakeDone = false;     // autostart splash finished for this wake
        let resting = false;      // play ended with autoClose off: hold trophy frame
        let seenPlay = false;     // current play is (or was) actually in front
        let dismissalUsed = false; // the one welcome-dismissal restart was used
        let lastFront = null;     // renderer onScreen last poll
        let lastRestart = 0;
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
        const stopCoverWatch = () => {
            if (coverPoll) { clearInterval(coverPoll); coverPoll = null; }
            if (coverTimer) { clearTimeout(coverTimer); coverTimer = null; }
        };
        const finishWake = (why) => {
            if (wakeDone) return;
            wakeDone = true;
            pending = false;
            covered = false;
            stopAuto('wake splash done: ' + why);
            stopCoverWatch();
            if (pendingPoll) { clearInterval(pendingPoll); pendingPoll = null; }
            log.info('autostart: done for this wake (' + why + '), no retrigger until next wake');
        };
        const isFront = () => {
            const vis = !ui.isVisible || ui.isVisible('MAIN');
            const foc = !ui.hasFocus || ui.hasFocus('MAIN');
            const gpu = ctx.display && ctx.display.gpu;
            return vis && foc && !(gpu && gpu.onScreen === false);
        };
        const close = guard('close', (why) => {
            if (autoSplash || pending) finishWake(why || 'splash closed');
            stopAuto('splash closed');
            stopClose();
            stopCoverWatch();
            if (pendingPoll) { clearInterval(pendingPoll); pendingPoll = null; }
            pending = false;
            covered = false; autoSplash = false;
            playStart = 0; resting = false;
            if (ui.isVisible && ui.isVisible('MAIN')) {
                // rhmi.closeState: back to whatever was in front (the menu)
                Promise.resolve(ui.close('MAIN')).catch((e) => log.warn('close: ' + e));
            }
        });
        // no bottom bar while playing: app.json "bar": false (kit draws none,
        // HMI buttons stay under the surface); Settings is the header tab
        const play = guard('play', (why) => {
            if (wakeDone && autoSplash) return; // once per wake, never loop
            // visibility flicker during the one visible/dismissal play must
            // not restart its clock (that was part of the loop)
            if (autoSplash && why === 'screen shown' && playStart &&
                (seenPlay || dismissalUsed)) return;
            playStart = Date.now();
            resting = false;
            covered = false;
            if (autoSplash && isFront()) seenPlay = true;
            stopCoverWatch();
            stopClose();
            log.info('splash playing (' + why + '), ' + seconds() + ' s');
            closeTimer = setTimeout(guard('autoClose', () => {
                if (autoSplash && isFront()) seenPlay = true;
                if (pending && autoSplash && !covered && !isFront() &&
                    Date.now() - pendingSince < PENDING_MS) {
                    // 1.10.3: a popup (Check Control / welcome) covered the
                    // splash and no focus-loss event arrived: do not close
                    // unseen even if it was briefly in front (seenPlay).
                    // Pause as covered; dismissal replays it from the start.
                    seenPlay = false;
                    enterCovered('auto-close while not in front');
                } else if (pending && autoSplash && !covered && !seenPlay && !dismissalUsed &&
                    Date.now() - pendingSince < PENDING_MS) {
                    // may have played unseen behind the profile screen:
                    // stay up and run it again instead of closing
                    replays++;
                    log.info('autostart: splash cycle ' + replays +
                        ' (still pending, profile may not be dismissed yet)');
                    Promise.resolve(ui.open('MAIN')).catch((e) => log.warn('cycle open: ' + e));
                    play('pending cycle');
                } else if (settings.get('autoClose') !== false) close('play finished');
                else { if (autoSplash) finishWake('play finished'); playStart = 0; resting = true; }
            }), seconds() * 1000 + 250);
            if (closeTimer.unref) closeTimer.unref();
        });

        // A popup (welcome / Check Control) is over the splash: freeze it
        // and cancel auto-close, or it plays out unseen behind it. Entered
        // from the focus event, from the polls (focus/renderer loss with
        // no event), or from the auto-close timer finding it not in front.
        const enterCovered = guard('enterCovered', (why) => {
            if (covered || wakeDone || !autoSplash) return;
            covered = true;
            if (!dismissalUsed) seenPlay = false; // not done being seen
            coveredSince = Date.now();
            pausedElapsed = playStart ?
                Math.min(seconds(), (Date.now() - playStart) / 1000) : 0;
            stopClose();
            log.info('autostart: splash covered by popup (' + why + ') at ' +
                pausedElapsed.toFixed(1) + ' s, paused until it clears');
            const left = pendingSince ?
                Math.max(1000, PENDING_MS - (Date.now() - pendingSince)) : PENDING_MS;
            coverTimer = setTimeout(guard('coverTimeout', () => {
                log.warn('autostart: popup still covering at pending window end, closing splash');
                close();
            }), left);
            if (coverTimer.unref) coverTimer.unref();
            startCoverWatch();
        });
        // The popup cleared (focus event, poll, or home widget): replay at
        // once. Guarded by `covered` flipping first, so racing triggers
        // can never double-play.
        const clearCovered = guard('clearCovered', (why) => {
            if (!covered) return;
            covered = false;
            stopCoverWatch();
            const held = coveredSince ? ((Date.now() - coveredSince) / 1000).toFixed(1) : '?';
            if (!dismissalUsed && !wakeDone) {
                dismissalUsed = true;
                seenPlay = true;
                // pending stays true until finishWake: a Check Control
                // popup can still arrive during this play
                replays++;
                log.info('autostart: popup cleared (' + why + ', covered ' + held +
                    ' s), replaying splash from start (' + replays + ')');
                play('popup cleared');
            } else {
                // resume where it froze instead of restarting forever
                playStart = Date.now() - pausedElapsed * 1000;
                stopClose();
                closeTimer = setTimeout(guard('autoClose', () => {
                    if (settings.get('autoClose') !== false) close('resumed play finished');
                    else { if (autoSplash) finishWake('resumed play finished'); playStart = 0; resting = true; }
                }), Math.max(250, (seconds() - pausedElapsed) * 1000 + 250));
                if (closeTimer.unref) closeTimer.unref();
                log.info('autostart: popup cleared (' + why + ', covered ' + held + ' s), resuming splash');
            }
        });
        // Dismissing the profile screen can hide MAIN back to the apps
        // screen instead of returning focus to it: ask openState again
        // right away (throttled), onVisible then plays it the moment it
        // shows. While MAIN is visible-but-covered we do not re-ask
        // (openState under the popup only flickers focus); the poll
        // below catches the focus flip within 300 ms.
        const reopenAsk = guard('reopenAsk', (why) => {
            if (wakeDone || seenPlay || dismissalUsed) return;
            if ((!covered && !pending) || !autoSplash) return;
            if (Date.now() - lastReopen < 1200) return;
            lastReopen = Date.now();
            log.info('autostart: MAIN hidden under/after popup, re-asking openState (' + why + ')');
            Promise.resolve(ui.open('MAIN')).catch((e) => log.warn('reopen MAIN: ' + e));
        });
        const startCoverWatch = guard('startCoverWatch', () => {
            if (coverPoll) return;
            coverPoll = setInterval(guard('coverPoll', () => {
                if (!covered || !autoSplash) { stopCoverWatch(); return; }
                if (settings.get('openAtStart') === false) { close(); return; }
                if (parkedRef && parkedRef.moving()) {
                    log.info('autostart: car moving while covered, closing splash');
                    close(); return;
                }
                const vis = !ui.isVisible || ui.isVisible('MAIN');
                const foc = !ui.hasFocus || ui.hasFocus('MAIN');
                const gpu = ctx.display && ctx.display.gpu;
                if (vis && foc && !(gpu && gpu.onScreen === false)) clearCovered('poll');
                else if (!vis) reopenAsk('poll');
            }), 300);
            if (coverPoll.unref) coverPoll.unref();
        });

        // A dismissal sign while pending: restart from the beginning at
        // once (throttled so racing signs cannot double-play).
        const restartPending = guard('restartPending', (why) => {
            if (wakeDone || dismissalUsed) return;
            if (!pending || !autoSplash || covered) return;
            const now = Date.now();
            if (now - lastRestart < 2000) return;
            lastRestart = now;
            dismissalUsed = true;
            seenPlay = true;
            replays++;
            log.info('autostart: ' + why + ' while pending, restarting splash now once (' + replays + ')');
            play('pending restart: ' + why);
        });
        const startPendingWatch = guard('startPendingWatch', () => {
            if (pendingPoll) return;
            pendingPoll = setInterval(guard('pendingPoll', () => {
                if (wakeDone) {
                    if (pendingPoll) { clearInterval(pendingPoll); pendingPoll = null; }
                    return;
                }
                if (!pending || !autoSplash) {
                    if (pendingPoll) { clearInterval(pendingPoll); pendingPoll = null; }
                    return;
                }
                if (settings.get('openAtStart') === false) { close(); return; }
                if (parkedRef && parkedRef.moving()) {
                    log.info('autostart: car moving while pending, closing splash');
                    close(); return;
                }
                if (Date.now() - pendingSince >= PENDING_MS &&
                    !(dismissalUsed && isFront())) {
                    log.warn('autostart: pending window over (10 min), closing splash');
                    close(); return;
                }
                const gpu = ctx.display && ctx.display.gpu;
                const front = gpu ? gpu.onScreen : null;
                const vis = !ui.isVisible || ui.isVisible('MAIN');
                const foc = !ui.hasFocus || ui.hasFocus('MAIN');
                // 1.10.3: Check Control can cover the splash with no
                // focus-loss event: visible but unfocused / renderer off
                // screen while playing = covered, pause instead of
                // playing out unseen behind the message.
                if (vis && playStart && !covered && (!foc || front === false)) {
                    enterCovered(!foc ? 'poll: focus lost' : 'poll: renderer off screen');
                }
                if (front === true && lastFront === false && !covered) restartPending('renderer back on screen');
                if (front !== null && front !== undefined) lastFront = front;
                if (!vis) reopenAsk('pending poll');
            }), 300);
            if (pendingPoll.unref) pendingPoll.unref();
        });

        if (ui.onVisible) {
            ui.onVisible(guard('onVisible', (name, on) => {
                if (name !== 'MAIN') return;
                if (on) {
                    if (wakeDone) {
                        // 1.10.2: wakeDone only latches the AUTOSTART splash.
                        // Its asks/timers are already cancelled, so MAIN
                        // becoming visible now is the user opening the
                        // tile/widget by hand: play from the start, every
                        // time. (1.10.1 returned here with playStart=0 and
                        // the render loop drew the faded-to-black end
                        // frame - the black second play.)
                        wakeDone = false; autoSplash = false;
                        seenPlay = false; dismissalUsed = false;
                        pending = false; covered = false;
                        log.info('manual reopen after wake splash, playing from start');
                        play('manual reopen');
                        return;
                    }
                    if (auto && !auto.done) {
                        autoSplash = true;
                        if (!pending && !dismissalUsed) { pending = true; pendingSince = auto.t0; startPendingWatch(); }
                    }
                    stopAuto('MAIN visible'); play('screen shown');
                } else if (wakeDone) {
                    stopClose(); stopCoverWatch(); covered = false; autoSplash = false; playStart = 0; resting = false;
                } else if (autoSplash && (seenPlay || dismissalUsed)) {
                    // The user left a splash that was actually in front
                    // (e.g. to the radio), or the one dismissal play ended:
                    // that is the end for this wake, never reopen it.
                    finishWake('MAIN hidden after visible play');
                    stopClose(); stopCoverWatch(); covered = false; autoSplash = false; playStart = 0; resting = false;
                } else if (autoSplash && (covered || pending)) {
                    // profile dismissed and HMI fell back to the apps
                    // screen, hiding MAIN: keep the pending splash and
                    // re-ask openState now instead of throwing it away
                    // (that throw-away was the ~2 minute delay: nothing
                    // brought it back until a later ask/event)
                    log.info('autostart: MAIN hidden while pending/covered, keeping splash pending');
                    stopClose();
                    startCoverWatch();
                    reopenAsk('hidden');
                } else { stopClose(); stopCoverWatch(); covered = false; autoSplash = false; playStart = 0; resting = false; }
            }));
        }
        if (ui.onFocus) {
            ui.onFocus(guard('onFocus', (name, on) => {
                if (name !== 'MAIN' || !autoSplash || !playStart || wakeDone) return;
                if (!on && !covered) {
                    enterCovered('focus lost');
                } else if (on && covered) {
                    // focus back = profile dismissed: replay right now,
                    // in this same event, no timer/debounce in between
                    if (!ui.isVisible || ui.isVisible('MAIN')) clearCovered('focus');
                    else reopenAsk('focus but hidden');
                } else if (on && pending && !dismissalUsed) {
                    restartPending('focus');
                }
            }));
        }
        if (ui.onClick) {
            ui.onClick('BTN_REPLAY', guard('replay', () => {
                autoSplash = false; wakeDone = false; seenPlay = false; dismissalUsed = false;
                play('replay button');
            }));
        }
        if (ctx.onTap) {
            ctx.onTap(guard('tap', () => { if (settings.get('tapToClose') !== false) close('tap'); }));
        }

        let viewLogged = false;
        ctx.loop('MAIN', FPS, guard('render', () => {
            if (!playStart && !resting) playStart = Date.now();
            // resting (autoClose off) holds the trophy frame, before the
            // end fade-to-black - never a black screen
            const t = resting ? seconds() * (DURATION - 0.45) / DURATION
                : covered ? pausedElapsed
                : Math.min(seconds(), (Date.now() - playStart) / 1000);
            const cv = ctx.canvas(W, H);
            // logical px below the page in the full layout: draw that far
            // down so the animation fills to the bottom of the screen
            const fullH = H + (cv.extra || 0);
            const view = splashView(ctx, cv);
            if (view && !viewLogged) {
                viewLogged = true;
                log.info('display: iDrive 8 wide area, splash view ' + JSON.stringify(view));
            }
            cv.clear('#12002b');
            // scene time is authored for DURATION; stretch it to the chosen length
            drawScene(cv, W, fullH, t * (DURATION / seconds()), view);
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
                        } else if (!wakeDone && !dismissalUsed && pending && autoSplash && why === 'shown' && !covered) {
                            log.info('autostart: home widget shown while pending, profile dismissed');
                            if (!ui.isVisible || ui.isVisible('MAIN')) restartPending('widget shown');
                            else { lastReopen = 0; reopenAsk('widget shown'); }
                        } else if (!wakeDone && covered && autoSplash && why === 'shown') {
                            // home reached = profile gone, even if the
                            // focus event never comes: replay/reopen now
                            log.info('autostart: home widget shown while covered, popup cleared');
                            if (!ui.isVisible || ui.isVisible('MAIN')) clearCovered('widget shown');
                            else { lastReopen = 0; reopenAsk('widget shown'); }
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
            // So keep asking for up to 10 minutes: every 2.5 s for the first
            // minute, then 5 s, then 10 s (about 60 light asks in total, no
            // busy loop). The kit exposes no global HMI/profile state to apps
            // (only our own states' visibility/focus and the home widget's
            // shown/hidden), so the widget trigger above plus this longer
            // window is the supported approximation. Asking stops for good
            // when MAIN shows, the user closes the splash, openAtStart is
            // turned off, the car starts moving, or the 10 minutes run out.
            // If it never shows, the home-screen widget still plays it.
            let parked = null;
            try { parked = require('./kit/parked').watch(ctx, log); }
            catch (e) { try { parked = require('../../kit/runtime/parked').watch(ctx, log); } catch (e2) { /* no speed: asks rely on the time window */ } }
            parkedRef = parked;
            const WINDOW_MS = PENDING_MS;
            auto = { t0: Date.now(), tries: 0, timer: null, done: false,
                     inFlight: false, lastAsk: 0, widgetAsks: 0, ask: null };
            const delayFor = (elapsedMs) =>
                elapsedMs < 60 * 1000 ? 2500 : elapsedMs < 180 * 1000 ? 5000 : 10000;
            const schedule = () => {
                if (!auto || auto.done) return;
                const elapsed = Date.now() - auto.t0;
                if (elapsed >= WINDOW_MS) {
                    log.warn('autostart: MAIN never showed in 10 min (' + auto.tries +
                        ' asks; HMI/profile screen ignored openState?)');
                    stopAuto('10 min window over');
                    return;
                }
                auto.timer = setTimeout(() => { auto.timer = null; auto.ask('timer'); },
                    Math.min(delayFor(elapsed), WINDOW_MS - elapsed));
                if (auto.timer.unref) auto.timer.unref();
            };
            auto.ask = guard('askOpen', (why) => {
                if (!auto || auto.done || wakeDone) return;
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
            log.info('autostart: asking for up to 10 min (2.5 s, then 5 s, then 10 s apart)');
            auto.timer = setTimeout(() => { auto.timer = null; auto.ask('first'); }, 800);
            if (auto.timer.unref) auto.timer.unref();
        }
    },
});
