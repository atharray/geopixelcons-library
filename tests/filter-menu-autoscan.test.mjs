import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/legacy/features/ghost-plus-plus/gpp-scan.js', import.meta.url), 'utf8');
const start = source.indexOf('function gppTryAutoScan()');
const autoScanSource = source.slice(start, source.indexOf('// ── gpp-init.js render-function contract', start));

// A Scan button in a page whose document closes any open Filter or Enable menu
// when a click reaches it, which is what both menus' listeners do.
function autoScan({ disabled = false } = {}) {
    let scans = 0;
    let menuClosed = false;
    const button = {
        textContent: 'Scan progress',
        disabled,
        dispatchEvent(event) {
            assert.equal(event.type, 'click');
            scans++;
            if (event.bubbles) menuClosed = true;
        },
        click() { this.dispatchEvent({ type: 'click', bubbles: true }); },
    };
    const document = { getElementById: id => (id === 'gpp-progress-section' ? { querySelectorAll: () => [button] } : null) };
    class MouseEvent {
        constructor(type, init = {}) { this.type = type; this.bubbles = !!init.bubbles; }
    }
    new Function('document', 'MouseEvent', autoScanSource + '\ngppTryAutoScan();')(document, MouseEvent);
    return { scans, menuClosed };
}

test('the automatic scan starts without closing the menu that asked for it', () => {
    assert.deepEqual(autoScan(), { scans: 1, menuClosed: false });
});

test('the automatic scan leaves a disabled Scan button alone', () => {
    assert.deepEqual(autoScan({ disabled: true }), { scans: 0, menuClosed: false });
});
