import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const feature = readFileSync(new URL('../src/legacy/features/start-shift-lock.js', import.meta.url), 'utf8');

function install(startLocked, early = false) {
    const events = new EventTarget();
    const doc = Object.assign(new EventTarget(), { querySelector: () => null, readyState: 'loading' });
    const page = vm.createContext({
        addEventListener: events.addEventListener.bind(events),
        document: doc,
    });
    const site = `
        const window = globalThis;
        let shiftDown = false;
        let panHeld = true;
        function toggleShiftDown() { shiftDown = !shiftDown; }
        function resetKeyboardState() { shiftDown = false; panHeld = false; }
        window.addEventListener('blur', resetKeyboardState);
        async function FindRandomArt(endpoint = '/FindRandomPixel') {
            return shiftDown ? 'previous' : endpoint;
        }
    `;
    if (!early) vm.runInContext(site, page);
    const status = {};
    vm.runInNewContext(feature, {
        _settings: { startShiftLock: startLocked },
        _featureStatus: status,
        document: {
            createElement: () => ({ remove() {} }),
            head: { appendChild: script => vm.runInContext(script.textContent, page) },
        },
    });
    if (early) {
        vm.runInContext(site, page);
        doc.readyState = 'interactive';
        doc.dispatchEvent(new Event('DOMContentLoaded'));
    }
    assert.equal(status.startShiftLock, 'ok');
    return { page, events, doc, read: expr => vm.runInContext(expr, page) };
}

for (const startLocked of [true, false]) {
    test('window return, shortcut setup and key release preserve button choice with startup lock ' + startLocked, () => {
        const { page, events, doc, read } = install(startLocked);
        assert.equal(read('shiftDown'), startLocked);
        if (!startLocked) page.toggleShiftDown();
        events.dispatchEvent(new Event('blur'));
        events.dispatchEvent(new Event('focus'));
        assert.equal(read('shiftDown'), true);
        assert.equal(read('panHeld'), false);
        page.resetKeyboardState();
        assert.equal(read('shiftDown'), true);
        read('shiftDown = false');
        doc.dispatchEvent(new Event('visibilitychange'));
        assert.equal(read('shiftDown'), true);
        read('shiftDown = false');
        events.dispatchEvent(new Event('keyup'));
        assert.equal(read('shiftDown'), true);

        page.toggleShiftDown();
        read('shiftDown = true'); // physical Shift, with the button unlocked
        events.dispatchEvent(new Event('blur'));
        events.dispatchEvent(new Event('focus'));
        assert.equal(read('shiftDown'), false);
    });
}

test('startup before the site scripts still locks, and Random Art preserves physical Shift behavior', async () => {
    const { page, read } = install(true, true);
    page.resetKeyboardState();
    assert.equal(read('shiftDown'), true);
    const eventEndpoint = '/FindRandomEventPixel';
    assert.equal(await page.FindRandomArt(eventEndpoint), eventEndpoint);
    assert.equal(read('shiftDown'), true);
    page.toggleShiftDown();
    read('shiftDown = true');
    assert.equal(await page.FindRandomArt(), 'previous');
});
