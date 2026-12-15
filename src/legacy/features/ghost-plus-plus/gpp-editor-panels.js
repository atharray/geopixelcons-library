    // A 20px gapless grid like PixelconTools. Keep only visible rows in
    // the DOM, including when a photo uses the entire 16-bit palette.
    // Sorting, the hex search and the hover tooltip follow Ghost++'s own
    // palette (gpp-palette.js) so both palettes behave the same way.
    const GPP_EDITOR_SORTS = [
        { value: 'default', text: 'Sort: Most used (default)' },
        { value: 'leastUsed', text: 'Sort: Least used' },
        { value: 'byColor', text: 'Sort: Color' },
        { value: 'byColorRev', text: 'Sort: Color reversed' },
    ];
    function gppEditorPalette(get, core, draft, choose, highlight) {
        const dialog = get('.ge-swatches').closest('dialog');
        const view = get('.ge-swatches');
        const search = get('.ge-search input'), use = get('.ge-use'), clear = get('.ge-clear-search');
        const sort = get('.ge-sort');
        const remember = (key, value) => { try { localStorage.setItem('gpp.editor.' + key, value); } catch (_) {} };
        const recall = key => { try { return localStorage.getItem('gpp.editor.' + key); } catch (_) { return null; } };
        for (const option of GPP_EDITOR_SORTS) sort.add(new Option(option.text, option.value));
        sort.value = GPP_EDITOR_SORTS.some(o => o.value === recall('paletteSort')) ? recall('paletteSort') : 'default';
        if (typeof gppInjectPaletteStyle === 'function') gppInjectPaletteStyle();
        let selected = null, hits = new Set(), version = 0, ownedCache = null;

        const count = rgb => draft.counts.get(rgb) || 0;
        const hexOf = rgb => core.packedToHex(rgb);
        function owned() {
            if (ownedCache) return ownedCache;
            const out = [], seen = new Set();
            for (const row of gppReadGamePalette()) {
                const rgb = core.hexToPacked(row?.hex);
                if (rgb === null || seen.has(rgb)) continue;
                seen.add(rgb);
                out.push(rgb);
            }
            return (ownedCache = out);
        }
        // Image and Owned report pixels in the composite; New / edited
        // reports pixels of that color on the edit layer.
        const defaults = { image: true, owned: false, edits: true };
        const sections = Array.from(view.querySelectorAll('.ge-section'), el => {
            const key = el.dataset.key;
            const stored = recall('section.' + key);
            el.open = stored === null ? defaults[key] : stored === '1';
            const section = {
                key, el, strip: el.querySelector('.ge-strip'), empty: el.querySelector('.ge-empty'),
                label: el.querySelector('.ge-n'), colors: [], signature: null,
                pixels: key === 'edits' ? rgb => draft.editCounts().get(rgb) || 0 : count,
                base() {
                    if (key === 'owned') return owned().slice();
                    if (key === 'edits') return Array.from(draft.editCounts().keys());
                    return Array.from(draft.counts.keys()).filter(rgb => count(rgb) > 0);
                },
                note: {
                    image: 'The image has no pixels yet.',
                    owned: 'No owned colors found.',
                    edits: 'Nothing painted yet.',
                }[key],
            };
            el.addEventListener('toggle', () => {
                remember('section.' + key, el.open ? '1' : '0');
                section.signature = null;
                render();
            });
            return section;
        });

        function terms() {
            return search.value.split(/[\s,]+/).map(t => t.toUpperCase()).filter(Boolean);
        }
        // The # is implied (shown left of the field), so keep only hex
        // digits and separators while typing or pasting.
        function clean() {
            const next = search.value.replace(/#/g, '').replace(/[^0-9a-f\s,]/gi, '').toUpperCase();
            if (next !== search.value) {
                const caret = Math.max(0, search.selectionStart - (search.value.length - next.length));
                search.value = next;
                search.setSelectionRange(caret, caret);
            }
        }
        // A single complete hex is a candidate paint color. Mark it New when
        // the composite image has no pixels of it yet.
        function candidate() {
            const list = terms();
            return list.length === 1 ? core.hexToPacked(list[0]) : null;
        }
        function syncSearchControls() {
            const rgb = candidate();
            clear.hidden = !search.value;
            use.hidden = rgb === null;
            if (rgb === null) return;
            const isNew = !count(rgb);
            use.querySelector('i').style.background = hexOf(rgb);
            use.querySelector('span').textContent = isNew ? 'New' : 'Use';
            use.classList.toggle('ge-new', isNew);
            use.title = (isNew ? 'Not on the canvas yet. ' : '') + 'Paint with ' + hexOf(rgb) + ' (Enter)';
            use.setAttribute('aria-label', use.title);
        }
        function rebuild() {
            const list = terms();
            hits = new Set();
            const order = sort.value;
            for (const section of sections) {
                const base = section.base(), n = section.pixels;
                const local = new Set();
                if (list.length) {
                    for (const rgb of base) {
                        const hex = hexOf(rgb).slice(1);
                        if (list.some(term => hex.includes(term))) { local.add(rgb); hits.add(rgb); }
                    }
                }
                base.sort((a, b) => {
                    if (local.size) {
                        const ha = local.has(a), hb = local.has(b);
                        if (ha !== hb) return ha ? -1 : 1;
                    }
                    switch (order) {
                        case 'leastUsed': return (n(a) - n(b)) || a - b;
                        case 'byColor': return a - b;
                        case 'byColorRev': return b - a;
                        default: return (n(b) - n(a)) || a - b;
                    }
                });
                section.colors = base;
                section.signature = null;
                section.label.textContent = '(' + base.length.toLocaleString() + (local.size ? ', ' + local.size + ' found' : '') + ')';
                section.empty.hidden = base.length > 0;
                section.empty.textContent = section.note;
            }
            version++;
            syncSearchControls();
        }
        function describe(section, rgb) {
            const n = section.pixels(rgb);
            return hexOf(rgb) + ' · ' + n.toLocaleString() + (n === 1 ? ' pixel' : ' pixels')
                + (section.key === 'edits' ? ' painted' : '');
        }
        function hideTip() {
            highlight(null);
            gppPaletteHideTooltip();
        }
        function renderSection(section, box) {
            const { strip, colors } = section;
            const columns = Math.max(1, Math.floor(strip.clientWidth / 20));
            strip.style.height = Math.ceil(colors.length / columns) * 20 + 'px';
            if (!section.el.open) {
                if (strip.firstChild) {
                    hideTip();
                    strip.replaceChildren();
                }
                section.signature = null;
                return;
            }
            // Draw only the rows that intersect the scroll viewport.
            const top = strip.getBoundingClientRect().top;
            const firstRow = Math.max(0, Math.floor((box.top - top) / 20) - 1);
            const lastRow = Math.ceil((box.bottom - top) / 20) + 1;
            const first = Math.min(colors.length, firstRow * columns);
            const end = Math.max(first, Math.min(colors.length, lastRow * columns));
            const key = [first, end, columns, version].join('/');
            if (section.signature !== key) {
                section.signature = key;
                hideTip();
                strip.replaceChildren();
                for (let i = first; i < end; i++) {
                    const rgb = colors[i];
                    const btn = document.createElement('button');
                    btn.dataset.rgb = rgb;
                    btn.style.background = hexOf(rgb);
                    btn.style.left = (i % columns) * 20 + 'px';
                    btn.style.top = Math.floor(i / columns) * 20 + 'px';
                    btn.onmouseenter = e => {
                        highlight(rgb);
                        gppPaletteShowTooltip(e, hexOf(rgb), { total: section.pixels(rgb) }, false, dialog);
                    };
                    btn.onmousemove = gppPaletteMoveTooltip;
                    btn.onmouseleave = hideTip;
                    btn.onclick = () => choose(rgb);
                    strip.appendChild(btn);
                }
            }
            for (const btn of strip.children) {
                const rgb = Number(btn.dataset.rgb);
                btn.setAttribute('aria-label', describe(section, rgb));
                btn.setAttribute('aria-pressed', String(rgb === selected));
                btn.classList.toggle('ge-hit', hits.has(rgb));
            }
        }
        function render() {
            const box = view.getBoundingClientRect();
            for (const section of sections) renderSection(section, box);
        }
        let renderedRevision;
        function update() {
            rebuild();
            renderedRevision = draft.revision;
            render();
        }
        sort.onchange = () => { remember('paletteSort', sort.value); update(); };
        search.oninput = () => {
            clean();
            update();
            // Respect the visible palettes if a color occurs in several.
            const matches = sections.filter(s => hits.has(s.colors[0]));
            const target = matches.find(s => s.el.open) || matches[0];
            if (target) {
                if (!target.el.open) target.el.open = true;
                view.scrollTop += target.el.getBoundingClientRect().top - view.getBoundingClientRect().top;
            }
        };
        clear.onclick = () => { search.value = ''; update(); search.focus(); };
        use.onclick = () => useSearch();
        function useSearch() {
            const rgb = candidate();
            if (rgb !== null) choose(rgb);
        }
        const observer = new ResizeObserver(render);
        observer.observe(view);
        view.onscroll = () => { hideTip(); render(); };
        update();
        return {
            select(rgb) { selected = rgb; render(); },
            refresh() {
                // Pan and resize do not change the colors or their sort order.
                if (draft.revision !== renderedRevision) update();
                else render();
            },
            useSearch,
            disconnect() {
                observer.disconnect();
                hideTip();
                // The shared tooltip must not keep a closed dialog and its pixel buffers alive.
                if (dialog.querySelector('#gpp-palette-tooltip')) gppPaletteEnsureTooltipEl();
            },
        };
    }

    // Windows 95 8-bit palette reconstruction, in original index order.
    // https://lospec.com/palette-list/windows-95-256-colours
    function gppEditorColorPanel(panel, initial, apply, dismiss) {
        const presets = `
            000000 800000 008000 808000 000080 800080 008080 C0C0C0 C0DCC0 A6CAF0 2A3FAA 2A3FFF 2A5F00 2A5F55 2A5FAA 2A5FFF
            2A7F00 2A7F55 2A7FAA 2A7FFF 2A9F00 2A9F55 2A9FAA 2A9FFF 2ABF00 2ABF55 2ABFAA 2ABFFF 2ADF00 2ADF55 2ADFAA 2ADFFF
            2AFF00 2AFF55 2AFFAA 2AFFFF 550000 550055 5500AA 5500FF 551F00 551F55 551FAA 551FFF 553F00 553F55 553FAA 553FFF
            555F00 555F55 555FAA 555FFF 557F00 557F55 557FAA 557FFF 559F00 559F55 559FAA 559FFF 55BF00 55BF55 55BFAA 55BFFF
            55DF00 55DF55 55DFAA 55DFFF 55FF00 55FF55 55FFAA 55FFFF 7F0000 7F0055 7F00AA 7F00FF 7F1F00 7F1F55 7F1FAA 7F1FFF
            7F3F00 7F3F55 7F3FAA 7F3FFF 7F5F00 7F5F55 7F5FAA 7F5FFF 7F7F00 7F7F55 7F7FAA 7F7FFF 7F9F00 7F9F55 7F9FAA 7F9FFF
            7FBF00 7FBF55 7FBFAA 7FBFFF 7FDF00 7FDF55 7FDFAA 7FDFFF 7FFF00 7FFF55 7FFFAA 7FFFFF AA0000 AA0055 AA00AA AA00FF
            AA1F00 AA1F55 AA1FAA AA1FFF AA3F00 AA3F55 AA3FAA AA3FFF AA5F00 AA5F55 AA5FAA AA5FFF AA7F00 AA7F55 AA7FAA AA7FFF
            AA9F00 AA9F55 AA9FAA AA9FFF AABF00 AABF55 AABFAA AABFFF AADF00 AADF55 AADFAA AADFFF AAFF00 AAFF55 AAFFAA AAFFFF
            D40000 D40055 D400AA D400FF D41F00 D41F55 D41FAA D41FFF D43F00 D43F55 D43FAA D43FFF D45F00 D45F55 D45FAA D45FFF
            D47F00 D47F55 D47FAA D47FFF D49F00 D49F55 D49FAA D49FFF D4BF00 D4BF55 D4BFAA D4BFFF D4DF00 D4DF55 D4DFAA D4DFFF
            D4FF00 D4FF55 D4FFAA D4FFFF FF0055 FF00AA FF1F00 FF1F55 FF1FAA FF1FFF FF3F00 FF3F55 FF3FAA FF3FFF FF5F00 FF5F55
            FF5FAA FF5FFF FF7F00 FF7F55 FF7FAA FF7FFF FF9F00 FF9F55 FF9FAA FF9FFF FFBF00 FFBF55 FFBFAA FFBFFF FFDF00 FFDF55
            FFDFAA FFDFFF FFFF55 FFFFAA CCCCFF FFCCFF 33FFFF 66FFFF 99FFFF CCFFFF 007F00 007F55 007FAA 007FFF 009F00 009F55
            009FAA 009FFF 00BF00 00BF55 00BFAA 00BFFF 00DF00 00DF55 00DFAA 00DFFF 00FF55 00FFAA 2A0000 2A0055 2A00AA 2A00FF
            2A1F00 2A1F55 2A1FAA 2A1FFF 2A3F00 2A3F55 FFFBF0 A0A0A4 808080 FF0000 00FF00 FFFF00 0000FF FF00FF 00FFFF FFFFFF
        `.trim().split(/\s+/);
        panel.classList.add('cp-dialog');
        panel.innerHTML = `
            <div class="cp-head"><strong>Choose paint color</strong>
                <span class="cp-sample"><i title="Current"></i><i title="New"></i></span>
            </div>
            <div class="cp-layout">
                <div>
                    <div class="cp-field" aria-label="Saturation and brightness"><i class="cp-dot"></i></div>
                    <input class="cp-hue" type="range" min="0" max="360" step="1" aria-label="Hue">
                    <div class="cp-fields">
                        <label class="cp-hex">Hex #<input spellcheck="false" autocomplete="off" aria-label="Hex color"></label>
                        ${['R','G','B'].map(c => '<label>' + c + '<input type="number" min="0" max="255" step="1" inputmode="numeric" aria-label="' + c + '"></label>').join('')}
                    </div>
                </div>
                <div><b>Windows 95</b> · 256 colors<div class="cp-presets" role="group" aria-label="Windows 95 colors"></div></div>
            </div>
            <div class="cp-actions"><button class="cp-cancel">Cancel</button><button class="cp-ok ge-primary">Use color</button></div>`;
        const field = panel.querySelector('.cp-field');
        const dot = panel.querySelector('.cp-dot');
        const hue = panel.querySelector('.cp-hue');
        const [hex, ...channels] = Array.from(panel.querySelectorAll('.cp-fields input'));
        const grid = panel.querySelector('.cp-presets');
        const ok = panel.querySelector('.cp-ok');
        const [before, after] = Array.from(panel.querySelectorAll('.cp-sample i'));
        before.style.background = initial;
        let h = 0, s = 0, v = 0, value = initial;
        const buttons = presets.map(code => {
            const btn = document.createElement('button');
            btn.title = '#' + code;
            btn.setAttribute('aria-label', btn.title);
            btn.style.background = btn.title;
            btn.onclick = () => setHex(code);
            grid.appendChild(btn);
            return btn;
        });
        let selected;
        function sync(rgb, editing = undefined) {
            value = '#' + rgb.map(n => n.toString(16).padStart(2, '0')).join('').toUpperCase();
            after.style.background = value;
            if (editing !== hex) hex.value = value.slice(1);
            channels.forEach((input, i) => { if (input !== editing) input.value = String(rgb[i]); });
            hue.value = String(h);
            field.style.backgroundColor = 'hsl(' + h + ' 100% 50%)';
            dot.style.left = s * 100 + '%';
            dot.style.top = (1 - v) * 100 + '%';
            ok.disabled = false;
            for (const input of [hex, ...channels]) input.removeAttribute('aria-invalid');
            const index = presets.indexOf(value.slice(1, 7));
            if (selected) { selected.tabIndex = -1; selected.removeAttribute('aria-pressed'); }
            selected = buttons[index];
            buttons[0].tabIndex = selected ? -1 : 0;
            if (selected) { selected.tabIndex = 0; selected.setAttribute('aria-pressed', 'true'); }
        }
        function fromRgb(rgb, editing = undefined) {
            const [r, g, b] = rgb;
            const max = Math.max(r, g, b), delta = max - Math.min(r, g, b);
            if (delta) {
                const sector = max === r ? (g - b) / delta : max === g ? 2 + (b - r) / delta : 4 + (r - g) / delta;
                h = (sector * 60 + 360) % 360;
            }
            s = max ? delta / max : 0;
            v = max / 255;
            sync(rgb, editing);
        }
        function setHex(code, editing = undefined) {
            const rgb = code.match(/../g).map(pair => parseInt(pair, 16));
            fromRgb(rgb, editing);
        }
        function fromHsv() {
            const rgb = [5, 3, 1].map(offset => {
                const k = (offset + h / 60) % 6;
                return Math.round(255 * v * (1 - s * Math.max(0, Math.min(k, 4 - k, 1))));
            });
            sync(rgb);
        }
        function pick(e) {
            const box = field.getBoundingClientRect();
            s = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width));
            v = 1 - Math.max(0, Math.min(1, (e.clientY - box.top) / box.height));
            fromHsv();
        }
        field.onpointerdown = e => {
            if (!e.isPrimary || e.button !== 0) return;
            field.setPointerCapture(e.pointerId);
            pick(e);
        };
        field.onpointermove = e => { if (field.hasPointerCapture(e.pointerId)) pick(e); };
        hue.oninput = () => { h = hue.valueAsNumber; fromHsv(); };
        hex.oninput = () => {
            const code = hex.value.trim().replace(/^#/, '').toUpperCase();
            if (hex.value !== code) hex.value = code;
            if (/^[A-F0-9]{6}$/.test(code)) setHex(code, hex);
            else { hex.setAttribute('aria-invalid', 'true'); ok.disabled = true; }
        };
        for (const input of channels) input.oninput = () => {
            for (const c of channels) c.setAttribute('aria-invalid', String(!/^\d{1,3}$/.test(c.value) || !c.validity.valid));
            ok.disabled = channels.some(c => c.getAttribute('aria-invalid') === 'true');
            if (!ok.disabled) fromRgb(channels.map(c => c.valueAsNumber), input);
        };
        for (const btn of buttons) btn.tabIndex = -1;
        setHex(initial.slice(1));
        hex.autofocus = true;
        ok.onclick = () => { apply(value); dismiss(); };
        panel.querySelector('.cp-cancel').onclick = dismiss;
    }

    // Template brushes use the site's center-relative coordinates (Y up).
    // Read native presets as defaults, but never change the live paint brush.
    function gppEditorBrushes(panel, brush, apply, dismiss) {
        panel.innerHTML = `
            <strong>Brushes</strong>
            <div class="ge-row">
                <label>Grid <select aria-label="Brush grid size"></select></label>
                <button class="ge-reset">Reset</button><button class="ge-clear">Clear</button>
            </div>
            <div>Tap or drag to toggle cells. The outlined cell is the pointer.</div>
            <div class="ge-brush-grid"></div>
            <div class="ge-row">
                <label>Preset <select aria-label="Brush preset"></select></label>
                <button class="ge-load">Load</button><button class="ge-store">Save preset</button>
            </div>
            <div class="ge-feedback" role="status">Presets are saved only in this editor.</div>
            <div class="ge-row"><button style="margin-left:auto" class="ge-back">Cancel</button>
                <button class="ge-primary ge-apply">Use brush</button></div>`;
        const get = s => panel.querySelector(s);
        const grid = get('.ge-brush-grid'), feedback = get('.ge-feedback');
        const [size, slot] = panel.querySelectorAll('select');
        for (let n = 3; n <= 21; n += 2) size.add(new Option(n + ' × ' + n, n));
        for (let i = 1; i <= 5; i++) slot.add(new Option(i, i - 1));
        let pattern, drag = null;
        const active = (btn, value) => {
            btn.setAttribute('aria-pressed', String(value));
            if (value) pattern.add(btn.dataset.point);
            else pattern.delete(btn.dataset.point);
            get('.ge-apply').disabled = get('.ge-store').disabled = !pattern.size;
        };
        function points() {
            return Array.from(pattern, key => {
                const [x, y] = key.split(',').map(Number);
                return { x, y };
            });
        }
        function load(n, offsets) {
            size.value = String(n);
            const center = Math.floor(n / 2);
            const selected = new Set(offsets.map(p => p.x + ',' + p.y));
            pattern = new Set();
            grid.replaceChildren();
            grid.style.gridTemplateColumns = 'repeat(' + n + ', 1fr)';
            grid.style.gridTemplateRows = 'repeat(' + n + ', 1fr)';
            for (let y = center; y >= -center; y--) {
                for (let x = -center; x <= center; x++) {
                    const btn = document.createElement('button');
                    btn.dataset.point = x + ',' + y;
                    btn.setAttribute('aria-label', 'Offset ' + x + ', ' + y);
                    if (!x && !y) btn.className = 'ge-origin';
                    active(btn, selected.has(btn.dataset.point));
                    btn.onclick = e => { if (!e.detail) active(btn, !pattern.has(btn.dataset.point)); };
                    grid.appendChild(btn);
                }
            }
        }
        grid.onpointerdown = event => {
            const cell = event.target;
            if (!cell.dataset.point || drag) return;
            grid.setPointerCapture(event.pointerId);
            drag = { id: event.pointerId, on: !pattern.has(cell.dataset.point) };
            active(cell, drag.on);
        };
        grid.onpointermove = event => {
            if (drag?.id !== event.pointerId) return;
            const cell = document.elementFromPoint(event.clientX, event.clientY);
            if (cell?.parentNode === grid) active(cell, drag.on);
        };
        grid.onlostpointercapture = grid.onpointerup = grid.onpointercancel = () => { drag = null; };
        size.onchange = () => load(+size.value, points());
        get('.ge-reset').onclick = () => load(+size.value, [{ x: 0, y: 0 }]);
        get('.ge-clear').onclick = () => load(+size.value, []);
        const key = () => 'gpp.editor.brush.' + slot.value;
        get('.ge-store').onclick = () => {
            try {
                localStorage.setItem(key(), JSON.stringify({ size: +size.value, points: points() }));
                feedback.textContent = 'Saved preset ' + (+slot.value + 1);
            } catch (_) { feedback.textContent = 'Could not save this preset.'; }
        };
        get('.ge-load').onclick = () => {
            try {
                const stored = JSON.parse(localStorage.getItem(key()));
                const config = JSON.parse(localStorage.getItem('userConfig') || '{}');
                const offsets = stored?.points ?? config.brushes?.[slot.value] ?? [{ x: 0, y: 0 }];
                const n = stored?.size ?? config.brushSize ?? 5;
                if (!Array.isArray(offsets) || !offsets.length || !Number.isInteger(n) || n > 21 || n < 1) throw new Error();
                load(Math.max(3, n | 1), offsets);
                feedback.textContent = 'Loaded preset ' + (+slot.value + 1);
            } catch (_) { feedback.textContent = 'Could not load this preset.'; }
        };
        get('.ge-back').onclick = dismiss;
        get('.ge-apply').onclick = () => { apply({ size: +size.value, points: points() }); dismiss(); };
        load(brush.size, brush.points);
    }

    function gppEditorReview(panel, draft, template, core, confirm, dismiss) {
        const rows = draft.summary();
        let total = 0;
        for (const n of draft.counts.values()) if (n) total++;
        panel.innerHTML = `
            <strong>Save template changes?</strong>
            <div class="ge-review-name"></div>
            <div class="ge-row"><b>${draft.changed.toLocaleString()} ${draft.changed === 1 ? 'pixel' : 'pixels'} changed</b>
                <span style="margin-left:auto">Total colors &nbsp; ${template.palette.length} → ${total}</span></div>
            <div class="ge-table"><table>
                <thead><tr><th>Color</th><th>Before</th><th class="ge-remove">Removed</th><th class="ge-add">Added</th><th>After</th></tr></thead>
                <tbody></tbody>
            </table></div>
            <div class="ge-row"><button style="margin-left:auto" class="ge-back">Keep editing</button>
                <button class="ge-confirm ge-primary">Confirm save</button></div>`;
        panel.querySelector('.ge-review-name').textContent = template.name;
        const body = panel.querySelector('tbody');
        let cursor = 0;
        // Append in batches as the user scrolls through large change sets.
        function more() {
            const end = Math.min(cursor + 100, rows.length);
            for (; cursor < end; cursor++) {
                const { rgb, added, removed, after } = rows[cursor];
                const before = after + removed - added;
                const hex = core.packedToHex(rgb);
                const tr = body.insertRow();
                const color = tr.insertCell();
                color.innerHTML = '<i style="background:' + hex + '"></i>' + hex;
                color.className = !before ? 'ge-add' : !after ? 'ge-remove' : '';
                color.title = !before ? 'New color' : !after ? 'Deleted color' : 'Updated color';
                tr.insertCell().textContent = before.toLocaleString();
                const minus = tr.insertCell(), plus = tr.insertCell();
                minus.className = 'ge-remove';
                plus.className = 'ge-add';
                minus.textContent = removed ? '−' + removed.toLocaleString() : '—';
                plus.textContent = added ? '+' + added.toLocaleString() : '—';
                tr.insertCell().textContent = after.toLocaleString();
            }
        }
        more();
        const scroller = panel.querySelector('.ge-table');
        scroller.onscroll = () => {
            if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 200) more();
        };
        panel.querySelector('.ge-back').onclick = dismiss;
        panel.querySelector('.ge-confirm').onclick = () => { dismiss(); confirm(); };
    }

    // Show the final composite over the real map. Only this local object
    // moves. The renderer omits the original while the preview is open.
    function gppEditorMapPreview(dialog, template, image, exit) {
        const map = gppGetMap(), turf = gppGetTurf(), grid = gppReadGridConstants();
        if (!map || !turf) throw new Error('Map is not ready yet.');
        const container = map.getContainer();
        const camera = { zoom: map.getZoom(), center: map.getCenter() };
        const layer = document.createElement('div');
        layer.className = 'ge-map';
        layer.innerHTML = `<canvas></canvas><div class="ge-row ge-map-bar">
            <span>Drag to preview · Position won’t be saved</span>
            <button class="ge-minus" aria-label="Zoom map out">−</button>
            <button class="ge-plus" aria-label="Zoom map in">+</button>
            <button class="ge-center">Center</button>
            <button class="ge-primary ge-return">Back to editor</button>
        </div>`;
        const canvas = layer.querySelector('canvas');
        canvas.width = template.width;
        canvas.height = template.height;
        canvas.getContext('2d').putImageData(image, 0, 0);
        const bounds = () => container.getBoundingClientRect();
        const cell = (x, y) => gppMapClientPointToGrid(map, turf, grid, x, y);
        function centered() {
            const box = bounds();
            const center = cell(box.left + box.width / 2, box.top + box.height / 2);
            if (!center) throw new Error('Could not locate the map center.');
            return { gridX: center.gridX - Math.floor(template.width / 2), gridY: center.gridY + Math.floor(template.height / 2) };
        }
        const preview = { width: template.width, height: template.height, position: template.position ? { ...template.position } : centered() };
        function project() {
            const rect = gppRendererProjectTemplate(map, turf, grid, preview);
            if (!rect) return;
            const box = bounds();
            canvas.style.left = box.left + rect.x + 'px';
            canvas.style.top = box.top + rect.y + 'px';
            canvas.style.width = rect.width + 'px';
            canvas.style.height = rect.height + 'px';
            return rect;
        }
        function zoom(delta) {
            map.jumpTo({ zoom: Math.max(grid.minZoom, map.getZoom() + delta), center: map.getCenter() });
            project();
        }
        let drag;
        let pinch;
        gppEditorGestures(layer, layer, (x, y) => {
            drag = null;
            layer.style.cursor = '';
            const box = bounds();
            pinch = { zoom: map.getZoom(), location: map.unproject([x - box.left, y - box.top]) };
        }, (x, y, ratio) => {
            // Keep the map point under the midpoint, leaving preview.position alone.
            zoom(pinch.zoom + Math.log2(ratio) - map.getZoom());
            const box = bounds(), point = map.project(pinch.location);
            const center = map.unproject([box.width / 2 + point.x - (x - box.left),
                box.height / 2 + point.y - (y - box.top)]);
            map.jumpTo({ center });
            project();
        });
        layer.oncontextmenu = e => e.preventDefault();
        layer.onpointerdown = e => {
            if (e.target !== layer || drag) return;
            const start = cell(e.clientX, e.clientY);
            if (!start) return;
            layer.setPointerCapture(e.pointerId);
            drag = { id: e.pointerId, start, position: preview.position };
            layer.style.cursor = 'grabbing';
        };
        layer.onpointermove = e => {
            if (drag?.id !== e.pointerId) return;
            const end = cell(e.clientX, e.clientY);
            if (!end) return;
            preview.position = {
                gridX: drag.position.gridX + end.gridX - drag.start.gridX,
                gridY: drag.position.gridY + end.gridY - drag.start.gridY,
            };
            project();
        };
        layer.onpointerup = layer.onpointercancel = layer.onlostpointercapture = () => {
            drag = null;
            layer.style.cursor = '';
        };
        layer.onwheel = e => { e.preventDefault(); if (!drag) zoom(gppEditorWheelStep(e)); };
        layer.querySelector('.ge-minus').onclick = () => zoom(-GPP_EDITOR_STEP);
        layer.querySelector('.ge-plus').onclick = () => zoom(GPP_EDITOR_STEP);
        layer.querySelector('.ge-center').onclick = () => { preview.position = centered(); project(); };
        layer.querySelector('.ge-return').onclick = exit;
        function restore() {
            map.off('move', project);
            window.removeEventListener('resize', project);
            gppEditorPreviewId = null;
            layer.remove();
            dialog.classList.remove('ge-previewing');
            gppRendererSchedule();
            map.jumpTo(camera);
            dialog.querySelector('.ge-preview').focus();
        }
        try {
            dialog.appendChild(layer);
            dialog.classList.add('ge-previewing');
            gppEditorPreviewId = template.id;
            gppRendererSchedule();
            map.on('move', project);
            window.addEventListener('resize', project);
            const center = gppLibraryComputeTemplateCenterGrid(preview);
            const target = turf.toWgs84([center.gridX * grid.gridSize + grid.offsetMetersX, center.gridY * grid.gridSize + grid.offsetMetersY]);
            map.jumpTo({ center: target, zoom: Math.max(camera.zoom, grid.minZoom) });
            const rect = project();
            if (!rect || rect.width <= 0 || rect.height <= 0) throw new Error('Could not project the template.');
            const ratio = Math.min(bounds().width / rect.width, bounds().height / rect.height);
            if (ratio < 1.1 || ratio > 4) zoom(Math.log2(ratio * 0.7));
            layer.querySelector('.ge-return').focus();
            return restore;
        } catch (err) {
            restore();
            throw err;
        }
    }
