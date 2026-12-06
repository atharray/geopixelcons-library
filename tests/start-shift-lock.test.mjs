import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const feature = readFileSync(new URL('../src/legacy/features/start-shift-lock.js', import.meta.url), 'utf8');
const inputs = ['toggleShiftDown', 'resetKeyboardState', 'handleKeyUp', 'handleVisibilityChange', 'setupShortcutListeners', 'initMap', 'FindRandomArt'];

function fixture({ startLocked = false, alreadyLocked = false, loading = false } = {}) {
    const events = new EventTarget();
    const listeners = [];
    const button = {
        title: alreadyLocked ? 'Release Shift Lock' : 'Enable Shift Lock',
        clicks: 0, getAttribute: () => null,
        click() { this.clicks++; page.toggleShiftDown(); },
    };
    const doc = Object.assign(new EventTarget(), {
        readyState: loading ? 'loading' : 'complete',
        getElementById: id => id === 'shiftLockBtn' ? button : null,
    });
    const page = vm.createContext({
        document: doc, button, crypto: webcrypto, TextEncoder, AbortController,
        addEventListener(name, listener, options) { listeners.push(name); events.addEventListener(name, listener, options); },
    });
    const read = source => vm.runInContext(source, page);
    read(`
        const window = globalThis;
        let shiftDown = ${alreadyLocked}, panHeld = true;
        function toggleShiftDown() {
            shiftDown = !shiftDown;
            button.title = shiftDown ? 'Release Shift Lock' : 'Enable Shift Lock';
        }
        function resetKeyboardState() { shiftDown = false; panHeld = false; }
        function handleKeyUp() { shiftDown = false; }
        function handleVisibilityChange() { if (document.hidden) resetKeyboardState(); }
        function setupShortcutListeners() { resetKeyboardState(); }
        function initMap() { return shiftDown; }
        function FindRandomArt(endpoint = '/FindRandomPixel') { return shiftDown ? 'previous' : endpoint; }
    `);
    // Substitute the digest of this short native client for the archived site
    // fingerprints in positive tests. The actual Web Crypto check still runs.
    const fixtureDigest = createHash('sha256').update(inputs.map(name => page[name].toString()).join('\n')).digest('hex');
    let injected;
    const installer = vm.runInNewContext(feature + '\ngpcInstallShiftLock', {
        _settings: { startShiftLock: startLocked }, _featureStatus: {},
        document: {
            createElement: () => ({ remove() {} }),
            head: { appendChild(script) { injected = script.textContent; } },
        },
    });
    const install = () => read(`(${installer})(${startLocked},[${JSON.stringify(fixtureDigest)}])`);
    const installProduction = () => read(injected);
    return { page, events, doc, button, listeners, read, install, installProduction };
}

for (const startLocked of [false, true]) {
    test('confirmed affected client repairs only a lost button lock, startup preference ' + startLocked, async () => {
        const { page, events, doc, button, read, install } = fixture({ startLocked });
        const { toggleShiftDown, resetKeyboardState } = page;
        await install();
        assert.equal(button.clicks, Number(startLocked));
        assert.equal(page.toggleShiftDown, toggleShiftDown);
        assert.equal(page.resetKeyboardState, resetKeyboardState);
        if (!startLocked) button.click();
        page.resetKeyboardState();
        assert.equal(read('panHeld'), false);
        events.dispatchEvent(new Event('focus'));
        assert.equal(read('shiftDown'), true);
        page.handleKeyUp();
        events.dispatchEvent(new Event('keyup'));
        assert.equal(read('shiftDown'), true);
        page.resetKeyboardState();
        doc.dispatchEvent(new Event('visibilitychange'));
        assert.equal(read('shiftDown'), true);
        page.setupShortcutListeners();
        events.dispatchEvent(new Event('pointerdown'));
        assert.equal(page.initMap(), true);
        if (startLocked) {
            assert.equal(page.FindRandomArt('/FindRandomEventPixel'), '/FindRandomEventPixel');
            assert.equal(read('shiftDown'), true);
        }
        assert.equal(button.clicks, 1);
        button.click();
        read('shiftDown = true'); // physically held while unlocked
        assert.equal(page.FindRandomArt(), 'previous');
        page.resetKeyboardState();
        events.dispatchEvent(new Event('focus'));
        assert.equal(page.initMap(), false);
    });
}

test('a fixed native padlock stays in control, including when already locked at startup', async () => {
    for (const alreadyLocked of [false, true]) {
        const { page, events, button, listeners, read, install } = fixture({ startLocked: true, alreadyLocked });
        read(`
            let nativeLock = ${alreadyLocked};
            shiftDown = false;
            function toggleShiftDown() {
                nativeLock = !nativeLock;
                button.title = nativeLock ? 'Release Shift Lock' : 'Enable Shift Lock';
            }
            function initMap() { return nativeLock || shiftDown; }
        `);
        const original = inputs.map(name => page[name]);
        await install();
        assert.equal(button.clicks, Number(!alreadyLocked));
        assert.deepEqual(inputs.map(name => page[name]), original);
        assert.deepEqual(listeners, []);
        page.resetKeyboardState();
        assert.equal(page.initMap(), true);
        assert.equal(read('shiftDown'), false);
        button.click();
        for (const event of ['focus', 'keyup', 'pointerdown']) events.dispatchEvent(new Event(event));
        assert.equal(page.initMap(), false);
    }
});

test('changing only the drawing or keyboard handler makes the workaround stand down', async () => {
    for (const name of inputs) {
        const { page, button, listeners, install } = fixture();
        page[name] = function updatedNativeHandler() {};
        const original = inputs.map(key => page[key]);
        await install();
        assert.deepEqual(inputs.map(key => page[key]), original, name);
        assert.deepEqual(listeners, [], name);
        assert.equal(button.clicks, 0);
    }
});

test('a native handler replacement on an open page retires the workaround', async () => {
    const { page, events, read, install } = fixture({ startLocked: true });
    const { initMap, FindRandomArt } = page;
    await install();
    assert.notEqual(page.FindRandomArt, FindRandomArt);
    page.initMap = () => true; // A new implementation now owns drag state.
    page.resetKeyboardState();
    events.dispatchEvent(new Event('focus'));
    assert.equal(read('shiftDown'), false);
    assert.equal(page.FindRandomArt, FindRandomArt);
    page.initMap = initMap;
    events.dispatchEvent(new Event('pointerdown'));
    assert.equal(read('shiftDown'), false);
});

test('production startup can use an unfamiliar accessible native button once the page is ready', async () => {
    const { page, doc, button, listeners, installProduction } = fixture({ startLocked: true, loading: true });
    delete page.toggleShiftDown;
    button.title = '';
    button.getAttribute = name => name === 'aria-pressed' ? 'false' : null;
    button.click = () => { button.clicks++; };
    await installProduction();
    assert.equal(button.clicks, 0);
    doc.readyState = 'interactive';
    doc.dispatchEvent(new Event('DOMContentLoaded'));
    doc.dispatchEvent(new Event('DOMContentLoaded'));
    assert.equal(button.clicks, 1);
    assert.deepEqual(listeners, []);
});

test('an unknown button state or unavailable fingerprint leaves the page alone', async () => {
    const { page, button, listeners, installProduction } = fixture({ startLocked: true });
    button.title = 'New padlock UI';
    page.crypto = undefined;
    const find = page.FindRandomArt;
    await installProduction();
    assert.equal(button.clicks, 0);
    assert.equal(page.FindRandomArt, find);
    assert.deepEqual(listeners, []);
});
