import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/legacy/features/hide-paint-menu.js', import.meta.url), 'utf8');
const updateStateSource = source.slice(
    source.indexOf('const updateState = () => {'),
    source.indexOf('// --- 5. DRAG LOGIC ---'),
);
// Every stylesheet rule that applies while the menu is folded, as [selector, declarations].
const foldRules = [...source.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{};`]*\.gpc-pmc-collapsed[^{}`]*)\{([^{}]*)\}/g)]
    .map(([, selector, body]) => [selector.replace(/\s+/g, ' ').trim(), body.replace(/\s+/g, ' ').trim()]);

// Run the real updateState against bare stand-ins for the elements it styles.
function render({ isTop, isCollapsed, dragOffsetX = 0 }) {
    const element = () => ({ style: {}, innerHTML: '' });
    const classes = new Set();
    const bottomControls = { style: {}, classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) } };
    const run = new Function(
        'bottomControls', 'isTop', 'isCollapsed', 'dragOffsetX', 'getSwapParent', 'topBar',
        'toggleBtn', 'dragBar', 'resetBtn', 'flipBtn', 'paintMenuScale', 'document',
        updateStateSource + '\nupdateState();',
    );
    run(bottomControls, isTop, isCollapsed, dragOffsetX, () => null, element(),
        element(), element(), element(), element(), null, { getElementById: () => null });
    return { style: bottomControls.style, classes };
}

for (const isTop of [false, true]) {
    test(`folding never moves the panel when docked ${isTop ? 'top' : 'bottom'}`, () => {
        const open = render({ isTop, isCollapsed: false, dragOffsetX: 40 });
        const folded = render({ isTop, isCollapsed: true, dragOffsetX: 40 });
        assert.deepEqual(folded.style, open.style);
        assert.equal(folded.style.transform, 'translateX(calc(-50% + 40px))');
        assert.equal(folded.classes.has('gpc-pmc-collapsed'), true);
        assert.equal(open.classes.has('gpc-pmc-collapsed'), false);
    });
}

test('folding hides the palette with no event, when there is no layer row', () => {
    assert.ok(foldRules.length >= 3, 'fold rules not found');
    for (const [selector] of foldRules) {
        assert.doesNotMatch(selector, /data-gpc-layer-charge|nth-child/, 'a fold rule depends on event layers');
    }
    const hide = foldRules.find(([selector]) => selector.includes('.gpc-pmc-scale-content > :not('));
    assert.ok(hide, 'no rule hides the menu contents');
    assert.match(hide[1], /display: none !important/);
    for (const kept of ['#gpc-paint-menu-toolbar', '#paintLayerBar', '#commitBtn', '#commitBtnMobile', '#paintLayerOptionsMobile']) {
        assert.ok(hide[0].includes(kept), `${kept} is not kept on screen`);
    }
});

test('folding never un-hides a layer row the site has hidden', () => {
    const shows = foldRules.filter(([, body]) => /display: (?!none)/.test(body));
    assert.deepEqual(shows.map(([selector]) => selector), [
        '#bottomControls.gpc-pmc-collapsed .gpc-pmc-scale-content > #gpc-native-top-bar.gpc-hidden',
    ]);
});
