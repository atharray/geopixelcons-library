    // ============================================================
    //  SETTING: Start in Shift Lock [startShiftLock]
    // ============================================================
    async function gpcInstallShiftLock(startLocked, affectedInputs) {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', () => gpcInstallShiftLock(startLocked, affectedInputs), { once: true });
            return;
        }

        const lockButton = () => document.getElementById('shiftLockBtn') || document.getElementById('shiftLockBtn_Bottom');
        const lockState = button => {
            const pressed = button?.getAttribute('aria-pressed');
            if (pressed === 'true' || pressed === 'false') return pressed === 'true';
            if (button?.title === 'Release Shift Lock') return true;
            if (button?.title === 'Enable Shift Lock') return false;
            return undefined;
        };
        // The preference is independent of the workaround. Use the site's own
        // control once, and leave an already locked or unrecognized control alone.
        const button = lockButton();
        if (startLocked && lockState(button) === false) button.click();

        // GeoPixelsFront#1. On a fixed client, shiftDown could legitimately be
        // false while the padlock is on. Recognize the affected input code in
        // memory, including the drawing handler inside initMap, before reading
        // that flag. Never dispatch a blur or toggle the lock to probe the site.
        const names = ['toggleShiftDown', 'resetKeyboardState', 'handleKeyUp', 'handleVisibilityChange', 'setupShortcutListeners', 'initMap', 'FindRandomArt'];
        const handlers = names.map(name => window[name]);
        const inputsUnchanged = () => names.every((name, i) => window[name] === handlers[i]);
        if (handlers.some(fn => typeof fn !== 'function') || !window.crypto?.subtle) return;
        const source = handlers.map(fn => Function.prototype.toString.call(fn)).join('\n').replace(/\r\n?/g, '\n');
        let digest;
        try {
            digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
        } catch { return; }
        const fingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
        if (!affectedInputs.includes(fingerprint) || !inputsUnchanged()) return;
        if (typeof shiftDown !== 'boolean') return;

        const tracking = new AbortController();
        const options = { signal: tracking.signal };
        const find = window.FindRandomArt;
        function stillAffected() {
            if (inputsUnchanged() && !tracking.signal.aborted) return true;
            tracking.abort();
            if (window.FindRandomArt === findWithLock) window.FindRandomArt = find;
            return false;
        }
        const restoreIfLost = () => {
            if (stillAffected() && !shiftDown && lockState(lockButton()) === true) shiftDown = true;
        };
        window.addEventListener('focus', restoreIfLost, options);
        window.addEventListener('keyup', restoreIfLost, options);
        document.addEventListener('visibilitychange', () => { if (!document.hidden) restoreIfLost(); }, options);
        // The site also resets shortcuts after loading account preferences. If
        // that happens while focused, repair before the first drawing gesture.
        window.addEventListener('pointerdown', restoreIfLost, { ...options, capture: true });
        restoreIfLost();

        function findWithLock(...args) {
            if (!stillAffected() || !shiftDown || lockState(lockButton()) !== true) return find.apply(this, args);
            // The affected client chooses its destination synchronously.
            shiftDown = false;
            try { return find.apply(this, args); } finally { shiftDown = true; }
        }
        if (startLocked) {
            window.FindRandomArt = findWithLock;
            handlers[names.indexOf('FindRandomArt')] = findWithLock;
        }
    }

    {
        try {
            // SHA-256 of the native functions above, in order with LF line
            // endings. Only add a fingerprint after reproducing the bug.
            const affectedInputs = [
                '04fadb886433793af4750b1eff4886da0c7b0f1e7dfac0ca0010f4a15017b9e0', // GeoPixelsFront 45ed339
                '56d27439540efbbcdfa2a2777573c16239dae5737e0282a9305e1ba304ba0d96', // GeoPixelsFront 2546007
                '00f7116f1351cf98d27e939430412ebe8a5ab375543971229d7a65e6fbb6dfd6', // geopixels.net index.js?c=14, keybinds.js?c=2
            ];
            const script = document.createElement('script');
            script.textContent = '(' + gpcInstallShiftLock.toString() + ')(' + !!_settings.startShiftLock + ',' + JSON.stringify(affectedInputs) + ');';
            (document.head || document.documentElement).appendChild(script);
            script.remove();
            _featureStatus.startShiftLock = 'ok';
        } catch (err) {
            _featureStatus.startShiftLock = 'error';
            dbgPush(`Start in Shift Lock init failed: ${err && err.message ? err.message : String(err)}`, { error: err, uiComponent: 'Start in Shift Lock' });
            console.error('[GeoPixelcons++] \u274C Start in Shift Lock failed:', err);
        }
    }
