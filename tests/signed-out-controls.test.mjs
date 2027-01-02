import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/legacy/core.js', import.meta.url), 'utf8');
const block = source.slice(
    source.indexOf('(function gpcPassPressesThroughRightColumn()'),
    source.indexOf('SHARED FLOATING-PANEL DRAG'),
);
const iife = block.slice(0, block.lastIndexOf('})();') + 5);

// Run the real style installer against a bare page.
function install() {
    const added = [];
    const document = {
        getElementById: id => added.find(el => el.id === id) || null,
        createElement: () => ({}),
        head: { appendChild: el => added.push(el) },
    };
    const run = new Function('document', iife);
    run(document);
    run(document);
    return added;
}

test('the empty part of the right column lets presses through to what is under it', () => {
    const [style, extra] = install();
    assert.equal(extra, undefined);
    const css = style.textContent.replace(/\s+/g, ' ');
    assert.match(css, /#controls-right \{ pointer-events: none; \}/);
    assert.match(css, /#controls-right > \* \{ pointer-events: auto; \}/);
});

test('an open top-left menu goes above the right column', () => {
    const css = install()[0].textContent.replace(/\s+/g, ' ');
    // GeoPixels++ gives the right column z-index 20.
    const [, z] = css.match(/#controls-left:has\(\.dropdown-menu:not\(\.hidden\)\) \{ z-index: (\d+); \}/);
    assert.ok(Number(z) > 20);
});
