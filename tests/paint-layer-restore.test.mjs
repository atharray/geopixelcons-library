import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const runtime = readFileSync(new URL('../src/legacy/features/ghost-plus-plus/gpp-runtime.js', import.meta.url), 'utf8')
    .replace(/\r\n/g, '\n');

// A top-level (four-space indented) function of the legacy program, or ''.
const functionSource = (name) => runtime.match(new RegExp(`^    function ${name}\\([\\s\\S]*?^    }$`, 'm'))?.[0] ?? '';

// The native paint picker: one radio per paintable layer, checked = where painting goes.
function picker(layers, selected, { disabled = [] } = {}) {
    let current = selected;
    const clicks = [];
    const notices = [];
    const options = layers.map(name => ({
        textContent: name,
        disabled: disabled.includes(name),
        getAttribute: () => String(current === name),
        click() { clicks.push(name); current = name; },
    }));
    const context = vm.createContext({
        document: { querySelectorAll: () => options, getElementById: () => null },
        window: { showAlert: (title, body) => notices.push(body) },
    });
    vm.runInContext([
        ...runtime.match(/^    (?:const|let) gpp(?:PaintOptionSelector|ClosedLayer\w+) = .*$/gm),
        functionSource('gppCurrentPaintLayerName'),
        functionSource('gppWarnPaintLayerClosed'),
        functionSource('gppRestorePaintLayer'),
    ].join('\n'), context);
    const restore = (template) => context.gppRestorePaintLayer(template);
    const select = (name) => { current = name; };
    return { restore, select, clicks, notices, current: () => current };
}

test('a saved layer that closed leaves another event selected and says so', () => {
    const page = picker(['World', 'Spring'], 'Spring');
    const template = { lastPaintLayer: 'Christmas' };
    page.restore(template);
    assert.equal(page.current(), 'Spring');
    assert.deepEqual(page.clicks, []);
    assert.equal(template.lastPaintLayer, 'Christmas');
    assert.deepEqual(page.notices, ['Christmas is closed to painting. You are painting on Spring.']);
});

test('a saved layer that closed says painting goes to World when no event is live', () => {
    const page = picker(['World'], 'World');
    page.restore({ lastPaintLayer: 'Christmas' });
    assert.deepEqual(page.clicks, []);
    assert.deepEqual(page.notices, ['Christmas is closed to painting. You are painting on World.']);
});

test('each saved and current layer pair is said once per page load', () => {
    const page = picker(['World', 'Spring'], 'World');
    const first = { lastPaintLayer: 'Christmas' };
    page.restore(first);
    page.restore({ lastPaintLayer: 'Christmas' });
    page.restore(first);
    assert.deepEqual(page.notices, ['Christmas is closed to painting. You are painting on World.']);
    page.select('Spring');
    page.restore(first);
    page.restore(first);
    assert.deepEqual(page.notices.slice(1), ['Christmas is closed to painting. You are painting on Spring.']);
    assert.deepEqual(page.clicks, []);
});

test('nothing is said before the site has built its layer picker', () => {
    const page = picker([], null);
    page.restore({ lastPaintLayer: 'Christmas' });
    assert.deepEqual(page.notices, []);
    assert.deepEqual(page.clicks, []);
});

test('a disabled saved layer is not clicked', () => {
    const page = picker(['World', 'Christmas'], 'World', { disabled: ['Christmas'] });
    page.restore({ lastPaintLayer: 'Christmas' });
    assert.deepEqual(page.clicks, []);
    assert.equal(page.notices.length, 1);
});

test('a paintable saved layer is restored without a notice', () => {
    const page = picker(['World', 'Spring'], 'World');
    page.restore({ lastPaintLayer: 'Spring' });
    page.restore({ lastPaintLayer: 'Spring' });
    page.restore({});
    assert.deepEqual(page.clicks, ['Spring']);
    assert.deepEqual(page.notices, []);
});
