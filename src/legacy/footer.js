
    // ============================================================
    //  AUTO-SCREENSHOT ON PAINT (fetch interceptor)
    // ============================================================
    if (_settings.regionScreenshot) {
        try {
            const _targetWindow = (typeof unsafeWindow !== 'undefined') ? unsafeWindow : window;
            const _origFetch = _targetWindow.fetch.bind(_targetWindow);
            _targetWindow.fetch = async function(...args) {
                const response = await _origFetch(...args);
                try {
                    const url = typeof args[0] === 'string' ? args[0] : args[0]?.url || '';
                    const endpoint = url.split(/[?#]/)[0].split('/').pop();
                    if (response.ok && (endpoint === 'PlacePixels' || endpoint === 'PlacePixelsEvent') &&
                        isAutoScreenshotEnabled() && _regionScreenshot) {
                        const coords = loadCachedCoords();
                        if (coords) {
                            // The selection can change before the response or the screenshot.
                            const eventId = endpoint === 'PlacePixelsEvent' ? JSON.parse(args[1].body).EventId : 0;
                            if (Number.isSafeInteger(eventId) && (endpoint === 'PlacePixels' || eventId > 0)) {
                                response.clone().text().then(result => {
                                    if (result === 'Ok') setTimeout(() => _regionScreenshot.silentDownload(coords, eventId), 800);
                                }).catch(() => {});
                            }
                        }
                    }
                } catch {}
                return response;
            };
            console.log('[GeoPixelcons++] \u2705 Auto-screenshot fetch hook installed');
        } catch (err) {
            console.error('[GeoPixelcons++] \u274c Auto-screenshot hook failed:', err);
        }
    }

    console.log('[GeoPixelcons++] v' + VERSION + ' initialized. Features:', _featureStatus);
})();
