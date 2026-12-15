import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const core = readFileSync(new URL('../src/legacy/core.js', import.meta.url), 'utf8');
const source = core.slice(core.indexOf('function recentReleases('), core.indexOf('function showChangelog('));
const key = 'gpc-announcement-version';

function fixture(last, disabled = false) {
    const prefs = { [key]: last, 'gpc-announcements-disabled': disabled };
    const shown = [];
    const context = {
        VERSION: '2.11.0',
        CHANGELOG: [
            { version: '2.11.0', date: '2026-05-31' },
            { version: '2.10.1', date: '2026-05-31' },
            { version: '2.10.0', date: '2026-02-28' },
            { version: '2.9.1', date: '2026-02-27' },
        ],
        Date: class extends Date {
            constructor(...args) { super(...(args.length ? args : ['2026-05-31T14:00:00Z'])); }
        },
        navigator: {},
        GM_getValue: (name, fallback) => prefs[name] ?? fallback,
        GM_setValue: (name, value) => { prefs[name] = value; },
        showChangelog: (announcement, rows) => {
            assert.equal(announcement, true);
            shown.push(rows.map(r => r.version));
        },
    };
    vm.runInNewContext(source, context);
    return { prefs, shown, run: context.showUpdateAnnouncement };
}

test('first use shows just the latest release once, including after a missing or invalid preference', () => {
    for (const last of [undefined, '', 'invalid']) {
        const f = fixture(last);
        f.run();
        f.run();
        assert.deepEqual(f.shown, [['2.11.0']]);
    }
});

test('missed announcements exclude seen versions and include same-day releases newest first', () => {
    const f = fixture('2.10.0');
    f.run();
    f.run();
    assert.deepEqual(f.shown, [['2.11.0', '2.10.1']]);
});

test('older versions absent from history get three calendar months inclusive, clamped to month end', () => {
    const f = fixture('2.9.0');
    f.run();
    assert.deepEqual(f.shown, [['2.11.0', '2.10.1', '2.10.0']]);
});

test('opt-out, repeat visits and downgrades leave the saved version alone', () => {
    for (const [last, disabled] of [['2.9.0', true], ['2.11.0', false], ['3.0.0', false]]) {
        const f = fixture(last, disabled);
        f.run();
        assert.deepEqual(f.shown, []);
        assert.equal(f.prefs[key], last);
    }
});
