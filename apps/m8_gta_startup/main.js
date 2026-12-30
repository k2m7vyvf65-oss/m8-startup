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
 *        closes itself back to the menu after ~9.3 s.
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
        // no bottom bar while playing: app.json "bar": false (kit draws none,
        // HMI buttons stay under the surface); Settings is the header tab
        const play = guard('play', (why) => {
            playStart = Date.now();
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
                if (on) play('screen shown');
                else { stopClose(); playStart = 0; }
            }));
        }
        if (ui.onClick) {
            ui.onClick('BTN_REPLAY', guard('replay', () => play('replay button')));
        }
        if (ctx.onTap) {
            ctx.onTap(guard('tap', () => { if (settings.get('tapToClose') !== false) close(); }));
        }

        ctx.loop('MAIN', FPS, guard('render', () => {
            if (!playStart) playStart = Date.now();
            const t = Math.min(seconds(), (Date.now() - playStart) / 1000);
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
        const reason = String(ctx.app && ctx.app.startReason);
        log.info('started, reason ' + reason + ', openAtStart=' + settings.get('openAtStart'));
        if (reason === 'AUTOSTART' && settings.get('openAtStart') !== false) {
            // The HMI may still be waking (or may ignore openState from an
            // autostart app - no official kit app opens itself at boot), so
            // ask repeatedly for a minute; stop as soon as MAIN shows.
            // If it never shows, the home-screen widget still plays it.
            let tries = 0;
            const ask = guard('askOpen', () => {
                tries++;
                if (ui.isVisible && ui.isVisible('MAIN')) { log.info('autostart: MAIN visible after ' + tries + ' asks'); return; }
                log.info('autostart: asking HMI to open MAIN (try ' + tries + ')');
                Promise.resolve(ui.open('MAIN'))
                    .then(() => log.info('autostart: open MAIN accepted (try ' + tries + ')'))
                    .catch((e) => log.warn('open MAIN: ' + e));
                if (tries < 24) {
                    const tm = setTimeout(ask, 2500);
                    if (tm.unref) tm.unref();
                } else log.warn('autostart: MAIN never showed after 24 asks (HMI ignored openState?)');
            });
            const first = setTimeout(ask, 800);
            if (first.unref) first.unref();
        }
    },
});
