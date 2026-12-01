
    // ============================================================
    //  SETTING: Start in Shift Lock [startShiftLock]
    // ============================================================
    if (_settings.startShiftLock) {
        try {
            // GeoPixels keeps shiftDown in the page's lexical scope. Its
            // keybind handlers can reset it without calling toggleShiftDown.
            function installShiftLock() {
                if (typeof shiftDown === 'undefined' || typeof window.toggleShiftDown !== 'function') return;
                let buttonLock = false;
                const toggle = window.toggleShiftDown;
                window.toggleShiftDown = function (...args) {
                    const result = toggle.apply(this, args);
                    buttonLock = shiftDown;
                    return result;
                };
                if (!shiftDown) window.toggleShiftDown();
                const clearReleasedLock = () => {
                    if (!shiftDown) buttonLock = false;
                };
                window.addEventListener('keyup', clearReleasedLock);
                window.addEventListener('blur', clearReleasedLock);
                document.addEventListener('visibilitychange', clearReleasedLock);

                const find = window.FindRandomArt;
                if (typeof find !== 'function') return;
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
            script.textContent = '(' + installShiftLock.toString() + ')();';
            (document.head || document.documentElement).appendChild(script);
            script.remove();
            _featureStatus.startShiftLock = 'ok';
        } catch (err) {
            _featureStatus.startShiftLock = 'error';
            dbgPush(`Start in Shift Lock init failed: ${err && err.message ? err.message : String(err)}`, { error: err, uiComponent: 'Start in Shift Lock' });
            console.error('[GeoPixelcons++] \u274C Start in Shift Lock failed:', err);
        }
    }
