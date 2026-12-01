import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

function installBridge(page, feature, flag) {
    const file = new URL('../src/legacy/features/' + feature + '.js', import.meta.url);
    const source = readFileSync(file, 'utf8').match(/script\.textContent = `([\s\S]*?)`;/)[1];
    vm.runInContext(source.replaceAll('${BRIDGE_FLAG}', flag), page);
}

const key = '0,0';
function newTarget(ownerId) {
    const bitmap = data => ({ width: 1, height: 1, data });
    return {
        layer: { opacity: 1, setTile(key, source) { return [...source.data]; } },
        cache: new Map([[key, {
            colorBitmap: bitmap([100, 125, 150, 255]),
            userBitmap: bitmap([0, 0, ownerId, 255]),
        }]]),
        texState: new Map([[key, { timestamp: 12 }]]),
    };
}

function createCanvas() {
    const canvas = {};
    const ctx = {
        clearRect() {},
        drawImage(bitmap) { canvas.data = [...bitmap.data]; },
        getImageData() { return { data: canvas.data }; },
        putImageData(image) { canvas.data = image.data; },
    };
    canvas.getContext = () => ctx;
    return canvas;
}

function makePage(withEvents) {
    const base = newTarget(1);
    const page = vm.createContext({
        document: { createElement: createCanvas },
        pixelTileLayer: base.layer, tileImageCache: base.cache, tileTextureState: base.texState,
        queuedPixels: new Map([[key, {}]]),
    });
    page.window = page;
    if (withEvents) {
        page.eventLayers = new Map([[4, newTarget(2)]]);
        page.getPaintTarget = () => page.selected ? page.eventLayers.get(page.selected) : base;
        page.reconcileEventLayers = () => page.eventLayers.set(4, newTarget(2));
    }
    installBridge(page, 'ext-canvas-toggle', '__gpcCanvasToggleBridge');
    installBridge(page, 'ext-blocked-users', '__gpcBlockedUsersBridge');
    return { page, base };
}

test('visibility, blocked textures and queued ownership follow event layer recreation', () => {
    const { page, base } = makePage(true);
    const block = page.__gpcBlockedUsers;
    const visibility = page.__gpcCanvasToggle;
    const render = target => target.layer.setTile(key, target.cache.get(key).colorBitmap);
    const event = page.eventLayers.get(4);

    assert.equal(visibility.set(0.35), true);
    block.setUsers([{ id: 2, alpha: 0 }]);
    assert.equal(base.layer.opacity, 0.35);
    assert.equal(event.layer.opacity, 0.35);
    assert.equal(base.texState.get(key).timestamp, -1);
    assert.equal(event.texState.get(key).timestamp, -1);
    assert.deepEqual(render(base), [100, 125, 150, 255]);
    assert.deepEqual(render(event), [0, 0, 0, 0]);
    assert.equal(event.cache.get(key).colorBitmap.data[3], 255);
    assert.equal(block.getBlockedQueuedPixels().count, 0);
    page.selected = 4;
    assert.equal(block.getBlockedQueuedPixels().count, 1);
    page.eventLayers.clear();
    assert.equal(block.getBlockedQueuedPixels().unavailable, 1);
    page.reconcileEventLayers();
    const replacement = page.eventLayers.get(4);
    assert.equal(replacement.layer.opacity, 0.35);
    assert.deepEqual(render(replacement), [0, 0, 0, 0]);
    visibility.set(1);
    block.setUsers([]);
    assert.equal(replacement.layer.opacity, 1);
    assert.deepEqual(render(replacement), [100, 125, 150, 255]);
});

test('uses World ownership and opacity when the event APIs are absent', () => {
    const { page, base } = makePage(false);
    page.__gpcCanvasToggle.set(0);
    assert.equal(base.layer.opacity, 0);
    page.__gpcBlockedUsers.setUsers([{ id: 1, alpha: 0.5 }]);
    assert.equal(page.__gpcBlockedUsers.getBlockedQueuedPixels().count, 1);
    assert.equal(base.layer.setTile(key, base.cache.get(key).colorBitmap)[3], 127);
});
