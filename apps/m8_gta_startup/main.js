'use strict';
/**
 * M8 GTA Startup - a 6.5 second splash: photo zoom into her eye, then the drift video for the BMW M8 Gran Coupe (iDrive 7 / MGU).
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
 *        closes itself back to the menu after ~6.5 s.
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

// Full screen is drawn on a software Canvas and handed to ui.image as a
// Canvas (display.present sends it straight to the HMI image, exactly like
// the widget). The Recorder/GPU picture path stayed black on the car, and
// app.json now defaults renderer=software (reset) so no GPU surface covers
// the HMI image. The canvas is the HMI image component's full 1600x520:
// a smaller canvas is shown unscaled in the middle (800x260 looked tiny).
const W = 1600, H = 520;
const FPS = 10;                   // software PNG path; time-based, frames skip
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
        let closeTimer = null;
        const stopClose = guard('stopClose', () => {
            if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
        });
        const close = guard('close', () => {
            stopClose();
            playStart = 0;
            if (ui.isVisible && ui.isVisible('MAIN')) {
                // rhmi.closeState: back to whatever was in front (the menu)
                Promise.resolve(ui.close('MAIN')).catch((e) => log.warn('close: ' + e));
            }
        });
        // clean full screen while playing: hide the HMI bar buttons
        // (Replay / Settings), bring them back when the splash ends
        const setBar = guard('setBar', (on) => {
            if (!ui.visible) return;
            ['BTN_REPLAY', 'BTN_SETTINGS'].forEach((b) => {
                Promise.resolve(ui.visible(b, on)).catch(() => {});
            });
        });
        const play = guard('play', (why) => {
            playStart = Date.now();
            stopClose();
            setBar(false);
            log.info('splash playing (' + why + '), ' + seconds() + ' s');
            closeTimer = setTimeout(guard('autoClose', () => {
                if (settings.get('autoClose') !== false) close();
                else { playStart = 0; setBar(true); }
            }), seconds() * 1000 + 250);
            if (closeTimer.unref) closeTimer.unref();
        });

        if (ui.onVisible) {
            ui.onVisible(guard('onVisible', (name, on) => {
                if (name !== 'MAIN') return;
                if (on) play('screen shown');
                else { stopClose(); playStart = 0; setBar(true); }
            }));
        }
        if (ui.onClick) {
            ui.onClick('BTN_REPLAY', guard('replay', () => play('replay button')));
        }
        if (ctx.onTap) {
            ctx.onTap(guard('tap', () => { if (settings.get('tapToClose') !== false) close(); }));
        }

        let mainCanvas = null;
        ctx.loop('MAIN', FPS, guard('render', () => {
            if (!playStart) playStart = Date.now();
            const t = Math.min(seconds(), (Date.now() - playStart) / 1000);
            if (!mainCanvas) mainCanvas = new Canvas(W, H);
            const cv = mainCanvas.clear('#12002b');
            // scene time is authored for DURATION; stretch it to the chosen length
            drawScene(cv, W, H, t * (DURATION / seconds()));
            // posterize to 5 bits/channel: the bilinear upscale otherwise
            // makes a ~1.3 MB PNG per frame; this halves encode+push cost
            // with no visible loss on a photo/video splash
            const d = cv.d;
            for (let k = 0; k < d.length; k += 4) { d[k] &= 0xf8; d[k + 1] &= 0xf8; d[k + 2] &= 0xf8; }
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
                    if (why === 'shown' || why === 'placed' || why === 'ready') widgetStart = Date.now();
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
        const atBoot = ctx.app && String(ctx.app.startReason) === 'AUTOSTART';
        log.info('started, reason ' + (ctx.app && ctx.app.startReason));
        if (atBoot && settings.get('openAtStart') !== false) {
            // give the HMI a moment to finish waking, then ask a few times;
            // if it never shows, the widget still plays on the home screen
            let tries = 0;
            const ask = guard('askOpen', () => {
                tries++;
                if (ui.isVisible && ui.isVisible('MAIN')) return;
                log.info('autostart: asking HMI to open MAIN (try ' + tries + ')');
                Promise.resolve(ui.open('MAIN')).catch((e) => log.warn('open MAIN: ' + e));
                if (tries < 4) {
                    const tm = setTimeout(ask, 2500);
                    if (tm.unref) tm.unref();
                }
            });
            const first = setTimeout(ask, 1500);
            if (first.unref) first.unref();
        }
    },
});
