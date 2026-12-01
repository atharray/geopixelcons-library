import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const feature = readFileSync(new URL('../src/legacy/features/start-shift-lock.js', import.meta.url), 'utf8');

test('random art keeps its endpoint and respects the native lock after keyboard resets', async () => {
    const events = new EventTarget();
    const page = vm.createContext({
        addEventListener: events.addEventListener.bind(events),
        document: new EventTarget(),
    });
    vm.runInContext(`
        const window = globalThis;
        let shiftDown = false;
        function toggleShiftDown() { shiftDown = !shiftDown; }
        async function FindRandomArt(endpoint = '/FindRandomPixel') {
            return shiftDown ? 'previous' : endpoint;
        }
    `, page);
    const status = {};
    vm.runInNewContext(feature, {
        _settings: { startShiftLock: true },
        _featureStatus: status,
        document: {
            createElement: () => ({ remove() {} }),
            head: { appendChild: script => vm.runInContext(script.textContent, page) },
        },
    });
    assert.equal(status.startShiftLock, 'ok');
    assert.equal(vm.runInContext('shiftDown', page), true);
    const eventEndpoint = '/FindRandomEventPixel';
    assert.equal(await page.FindRandomArt(eventEndpoint), eventEndpoint);
    assert.equal(vm.runInContext('shiftDown', page), true);

    // The site's blur and keyup handlers write the lexical flag directly.
    vm.runInContext('shiftDown = false', page);
    events.dispatchEvent(new Event('blur'));
    assert.equal(await page.FindRandomArt(eventEndpoint), eventEndpoint);
    assert.equal(vm.runInContext('shiftDown', page), false);

    vm.runInContext('shiftDown = true', page); // physical Shift with button lock off
    assert.equal(await page.FindRandomArt(), 'previous');
});
