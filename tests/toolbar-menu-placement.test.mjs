import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/legacy/features/mobile-painting.js', import.meta.url), 'utf8');
const placeSource = source.slice(
    source.indexOf('function placeControlsRowMenu(menu)'),
    source.indexOf('// The size observer covers'),
);

// An open 190px-wide menu that sits, by default, above its button and starts at
// the button's left edge, as the stylesheet places it.
function place({ viewWidth = 390, viewHeight = 844, buttonLeft, buttonTop, height = 170, scale = 1, phone = true }) {
    const style = { left: '', top: '', bottom: '', maxHeight: '', overflowY: '' };
    const anchor = { top: buttonTop, bottom: buttonTop + 28 };
    const menu = {
        style,
        offsetWidth: 190,
        offsetHeight: height,
        clientHeight: height,
        scrollHeight: height,
        parentElement: { getBoundingClientRect: () => anchor },
        contains: () => false,
        getBoundingClientRect: () => ({ left: buttonLeft, width: 190 * scale }),
    };
    const window = { innerHeight: viewHeight, matchMedia: () => ({ matches: !phone }) };
    const document = { documentElement: { clientWidth: viewWidth }, activeElement: null };
    new Function('menu', 'window', 'document', placeSource + '\nplaceControlsRowMenu(menu);')(menu, window, document);
    return style;
}

test('a menu past the right edge of a phone is moved back inside', () => {
    assert.equal(place({ buttonLeft: 272, buttonTop: 664 }).left, '-76px');
    assert.equal(place({ buttonLeft: 272, buttonTop: 664, scale: 1.25 }).left, `${(390 - 4 - 237.5 - 272) / 1.25}px`);
});

test('a menu that already fits is left where it was', () => {
    assert.deepEqual(place({ buttonLeft: 58, buttonTop: 664 }), { left: '', top: '', bottom: '', maxHeight: '', overflowY: '' });
});

test('with the paint menu docked at the top, the menu opens downward', () => {
    const style = place({ buttonLeft: 58, buttonTop: 120 });
    assert.equal(style.top, 'calc(100% + 4px)');
    assert.equal(style.bottom, 'auto');
    assert.equal(style.maxHeight, '');
});

test('a menu that fits neither way scrolls in the larger space', () => {
    const style = place({ viewHeight: 320, buttonLeft: 58, buttonTop: 180, height: 250 });
    assert.equal(style.maxHeight, '172px');
    assert.equal(style.overflowY, 'auto');
});

test('desktop placement is not touched', () => {
    assert.deepEqual(place({ viewWidth: 1300, buttonLeft: 1250, buttonTop: 40, phone: false }),
        { left: '', top: '', bottom: '', maxHeight: '', overflowY: '' });
});
