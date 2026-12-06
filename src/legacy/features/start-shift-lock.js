
    // ============================================================
    //  SETTING: Start in Shift Lock [startShiftLock]
    // ============================================================
    {
        try {
            function installShiftLock(startLocked) {
                if (typeof shiftDown === 'undefined' || typeof window.toggleShiftDown !== 'function') {
                    const retry = () => installShiftLock(startLocked);
                    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', retry, { once: true });
                    else if (document.readyState === 'interactive') window.addEventListener('load', retry, { once: true });
                    return;
                }
                // Temporary workaround for https://github.com/AntCDev/GeoPixelsFront/issues/1.
                // Once the site's fix is deployed, use its native lock for the startup preference.
                // The site shares shiftDown between a held key and the lock button.
                // Only the button changes the player's choice to keep drawing.
                let buttonLock = !!document.querySelector('#shiftLockBtn.bg-blue-200, #shiftLockBtn_Bottom.bg-blue-200');
                const toggle = window.toggleShiftDown;
                window.toggleShiftDown = function (...args) {
                    shiftDown = buttonLock;
                    const result = toggle.apply(this, args);
                    buttonLock = shiftDown;
                    return result;
                };
                if (startLocked && !buttonLock) window.toggleShiftDown();

                const restoreLock = () => {
                    if (buttonLock) shiftDown = true;
                };
                // Shortcut setup runs again after account preferences load. Allow its
                // normal cancellation of held Space/pan keys, then restore the lock.
                const reset = window.resetKeyboardState;
                if (typeof reset === 'function') {
                    window.resetKeyboardState = function (...args) {
                        const result = reset.apply(this, args);
                        restoreLock();
                        return result;
                    };
                }
                // Listeners registered before installation can still hold the original
                // reset function. Restore on return, and after the site's document keyup.
                window.addEventListener('focus', restoreLock);
                window.addEventListener('keyup', restoreLock);
                document.addEventListener('visibilitychange', () => { if (!document.hidden) restoreLock(); });
                restoreLock();

                const find = window.FindRandomArt;
                if (!startLocked || typeof find !== 'function') return;
                window.FindRandomArt = function (...args) {
                    if (!buttonLock || !shiftDown) return find.apply(this, args);
                    // The native function chooses its destination synchronously.
                    // Leave the button and pending requests alone while it runs.
                    shiftDown = false;
                    try {
                        return find.apply(this, args);
                    } finally {
                        shiftDown = true;
                    }
                };
            }
            const script = document.createElement('script');
            script.textContent = '(' + installShiftLock.toString() + ')(' + !!_settings.startShiftLock + ');';
            (document.head || document.documentElement).appendChild(script);
            script.remove();
            _featureStatus.startShiftLock = 'ok';
        } catch (err) {
            _featureStatus.startShiftLock = 'error';
            dbgPush(`Start in Shift Lock init failed: ${err && err.message ? err.message : String(err)}`, { error: err, uiComponent: 'Start in Shift Lock' });
            console.error('[GeoPixelcons++] \u274C Start in Shift Lock failed:', err);
        }
    }
