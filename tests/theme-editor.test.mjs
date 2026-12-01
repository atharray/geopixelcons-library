import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../src/legacy/features/theme-editor.js', import.meta.url), 'utf8');
const helpers = source.slice(source.indexOf('    // ─── Storage Helpers'), source.indexOf('    // ─── Toast'));
const dark = { name: 'Dark Matter', layers: [{ id: 'highway_minor', type: 'line' }] };
const light = { layers: [{ id: 'road_minor', type: 'line' }] };
const midnight = { name: 'GeoPixels Midnight', layers: [{ id: 'landcover-glacier', type: 'fill' }] };

function fixture(initialConfig, slot = 'primary') {
    const storage = new Map([['userConfig', JSON.stringify(initialConfig)]]);
    const localStorage = {
        getItem: key => storage.get(key) ?? null,
        setItem: (key, value) => storage.set(key, value),
        removeItem: key => storage.delete(key),
    };
    const applied = [];
    const urls = [];
    const page = {
        readSavedStyleSlot: () => slot,
        loadUserConfig() { this.config = JSON.parse(storage.get('userConfig')); },
        resolveStyleId(which) { return this.config[which + 'Style'] || 'MapStyleMidnight'; },
        async applyStyleSlot(which, { force }) {
            assert.equal(which, slot);
            assert.equal(force, true);
            applied.push(this.resolveStyleId(slot) === 'custom' ? JSON.parse(storage.get('customTheme')) : midnight);
        },
    };
    page.loadUserConfig();
    const context = vm.createContext({
        localStorage, unsafeWindow: page, clearTimeout,
        async fetch(url) {
            urls.push(url);
            const id = new URL(url).searchParams.get('id');
            const style = { dark_matter: dark, '44ddhta': light }[id];
            return { ok: !!style, text: async () => JSON.stringify(style) };
        },
    });
    vm.runInContext("const TE_BASE_URL = 'https://geopixels.net', TE_ACTIVE_KEY = 'active', previewTimer = null;" + helpers, context);
    return { applied, page, storage, urls, context, apply: context.applyThemeToSlot };
}

test('apply a dark theme over Midnight, then restore the native slot default', async () => {
    const { applied, page, storage, apply } = fixture({ theme: 'custom', primaryStyle: null, secondaryStyle: '44ddhta', soundVolume: 55 });
    assert.equal(await apply({ base: 'dark', overrides: { 'highway_minor::line-color': 'red' } }), true);
    assert.deepEqual(applied[0].layers, [{ id: 'highway_minor', type: 'line', paint: { 'line-color': 'red' } }]);
    assert.deepEqual(page.config, { primaryStyle: 'custom', secondaryStyle: '44ddhta', soundVolume: 55 });
    assert.equal(await apply(null), true);
    assert.deepEqual(applied[1], midnight);
    assert.equal(page.config.primaryStyle, null);
    assert.equal(page.config.secondaryStyle, '44ddhta');
    assert.equal(storage.has('customTheme'), false);
});

test('reset only the secondary slot, retaining the shared custom style for primary', async () => {
    const { page, storage, apply, urls } = fixture({ primaryStyle: 'custom', secondaryStyle: null }, 'secondary');
    assert.equal(await apply({ base: 'light', overrides: {} }), true);
    assert.equal(urls[0], 'https://geopixels.net/style?id=44ddhta');
    assert.equal(page.config.secondaryStyle, 'custom');
    assert.equal(await apply(null), true);
    assert.deepEqual(page.config, { primaryStyle: 'custom', secondaryStyle: null });
    assert.deepEqual(JSON.parse(storage.get('customTheme')), light);
});

test('a delayed theme fetch cannot supersede a restore', async () => {
    const { applied, apply, context } = fixture({});
    let finishFetch;
    context.fetch = () => new Promise(resolve => { finishFetch = resolve; });
    const first = apply({ base: 'dark', overrides: {} });
    assert.equal(await apply(null), true);
    finishFetch({ ok: true, text: async () => JSON.stringify(dark) });
    assert.equal(await first, false);
    assert.deepEqual(applied, [midnight]);
});
