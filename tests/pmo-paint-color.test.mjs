import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const read = (path) => readFileSync(new URL('../src/legacy/features/' + path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const painting = read('mobile-painting.js');
const bridge = read('ghost-plus-plus/gpp-bridge.js');

// A top-level (four-space indented) function of the legacy program, or ''.
const functionSource = (source, name) => source.match(new RegExp(`^    function ${name}\\([\\s\\S]*?^    }$`, 'm'))?.[0] ?? '';

// The parts of js/index.js that decide the paint color: the palette, its
// swatches, changeColor, and what every user-data sync does with them.
const SITE = `
    let Colors = ['#FFFFFF', '#FF0000', '#000000', '#00000000'];
    let activeColors = [1, 0];
    let pixelColor = '#FF0000';
    let swatches = [];
    let rebuilds = 0;
    function changeColor(color) { pixelColor = color; }
    function SetColors() {
        rebuilds++;
        swatches = activeColors.map(i => ({ id: Colors[i], click: () => changeColor(Colors[i]) }));
    }
    function userDataSync() {
        SetColors();
        if (activeColors.includes(Colors.indexOf(pixelColor))) changeColor(pixelColor);
        else changeColor(Colors[activeColors[0]]);
    }
    SetColors();
`;

function paintingMenu() {
    const site = vm.createContext({ console });
    vm.runInContext(SITE, site);
    const page = (code) => vm.runInContext(code, site);
    const context = vm.createContext({
        document: {
            getElementById: (id) => page('swatches').find((swatch) => swatch.id === id) ?? null,
            querySelectorAll: () => page('swatches'),
            createElement: () => ({ textContent: '', remove() {} }),
            head: { appendChild: (script) => page(script.textContent) },
        },
        pageWindow: () => ({ changeColor: (color) => page(`changeColor(${JSON.stringify(color)})`) }),
    });
    vm.runInContext(functionSource(bridge, 'gppActivatePaintColor') + '\n' + functionSource(painting, 'selectNativePaintColor'), context);
    return { page, select: (hex) => context.selectNativePaintColor(hex) };
}

test('a color picked from outside the active palette survives the next user-data sync', () => {
    for (const hex of ['#00000000', '#000000']) {
        const { page, select } = paintingMenu();
        assert.equal(select(hex), true);
        page('userDataSync()');
        assert.equal(page('pixelColor'), hex, `${hex} was swapped for the first active color`);
        assert.deepEqual([...page('activeColors')], [1, 0, page('Colors').indexOf(hex)]);
    }
});

test('picking an active color leaves the palette alone', () => {
    const { page, select } = paintingMenu();
    const rebuilds = page('rebuilds');
    assert.equal(select('#ffffff'), true);
    assert.equal(page('pixelColor'), '#FFFFFF');
    assert.deepEqual([...page('activeColors')], [1, 0]);
    assert.equal(page('rebuilds'), rebuilds);
});

test('a color the player does not own is never added to the palette', () => {
    const { page, select } = paintingMenu();
    select('#123456');
    assert.deepEqual([...page('activeColors')], [1, 0]);
});
