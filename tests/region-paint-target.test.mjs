import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const footer = readFileSync(new URL('../src/legacy/footer.js', import.meta.url), 'utf8');
const screenshot = readFileSync(new URL('../src/legacy/features/region-screenshot.js', import.meta.url), 'utf8');
const highscore = readFileSync(new URL('../src/legacy/features/regions-highscore.js', import.meta.url), 'utf8');

test('auto-screenshots follow acknowledged World and event commits, including a later target switch', async () => {
    const captures = [];
    let result = 'Ok';
    const window = { fetch: async () => new Response(result) };
    const coords = { minX: 0, maxX: 3, minY: -1, maxY: 2 };
    vm.runInNewContext('(function () {' + footer, {
        window, _settings: { regionScreenshot: true },
        isAutoScreenshotEnabled: () => true, loadCachedCoords: () => coords,
        _regionScreenshot: { silentDownload: (bounds, id) => captures.push([bounds, id]) },
        setTimeout: callback => callback(), VERSION: 'test', _featureStatus: {},
    });
    const commit = async (endpoint, eventId) => {
        const res = await window.fetch('/' + endpoint, { body: JSON.stringify({ EventId: eventId }) });
        assert.equal(await res.text(), result);
    };
    await commit('PlacePixelsEvent', 4);
    await commit('PlacePixels', undefined);
    result = 'Event ended';
    await commit('PlacePixelsEvent', 4);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(captures, [[coords, 4], [coords, 0]]);
});

test('both region tools retain the starting event across asynchronous cache misses', async () => {
    const bounds = { minX: 0, maxX: 1, minY: 0, maxY: 0 };
    const makeContext = () => {
        let selected = 7;
        const requests = [];
        const canvas = { getContext: () => ({ clearRect() {}, save() {}, translate() {}, scale() {}, drawImage() {}, restore() {} }) };
        return {
            requests, context: {
                getBlockedUserOpacities: () => new Map(), isJanitorViewActive: () => false,
                OffscreenCanvas: function () { return canvas; }, document: { createElement: () => canvas },
                TILE_SIZE: 1, gppReadScanEventId: () => selected,
                gppReadScanTileCache: id => {
                    assert.equal(id, 7);
                    return new Map();
                },
                setTimeout: callback => { selected = 0; callback(); },
                fetchTileColorBitmap: async (x, y, id) => { requests.push(id); return {}; },
                gppContribFetchTileUserBitmap: async (x, y, size, id) => { requests.push(id); return null; },
            },
        };
    };
    for (const [source, name, end] of [
        [screenshot, 'renderRegionToCanvas', '// ---- API tile fetch'],
        [highscore, 'computeRegionPixels', '// ==================== LEADERBOARD'],
    ]) {
        const { context, requests } = makeContext();
        const start = source.indexOf('async function ' + name + '(');
        const fn = vm.runInNewContext('(' + source.slice(start, source.indexOf(end, start)).trim() + ')', context);
        await fn(bounds);
        assert.deepEqual(requests, [7, 7]);
    }
});

test('an uncached event tile applies newest-first paint and erase, retaining the eraser as owner', async () => {
    const start = screenshot.indexOf('    async function fetchTileColorBitmap(');
    const end = screenshot.indexOf('    // ==================== ADJUST BOUNDS', start);
    const ops = [];
    const context = {
        TILE_SIZE: 2,
        gppFetchLayerTileInfo: async () => ({ Type: 'empty', Deltas: [[0, 0, -1, 20], [0, 0, 255, 10]] }),
        OffscreenCanvas: class {
            getContext() {
                return {
                    clearRect: () => ops.push('clear'),
                    fillRect() { ops.push(this.fillStyle); },
                };
            }
        },
        createImageBitmap: async () => ({}),
    };
    const decode = vm.runInNewContext(screenshot.slice(start, end) + '\nfetchTileColorBitmap;', context);
    const result = await decode(0, 0, 4);
    assert.ok(result.colorBitmap && result.userBitmap);
    assert.deepEqual(ops, ['rgb(0,0,255)', 'clear', 'rgb(0,0,10)', 'rgb(0,0,20)']);
});
