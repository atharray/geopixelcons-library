    // A 20px gapless grid like PixelconTools. Keep only visible rows in
    // the DOM, including when a photo uses the entire 16-bit palette.
    function gppEditorPalette(get, core, template, draft, choose) {
        const view = get('.ge-swatches'), strip = get('.ge-strip'), label = get('.ge-count');
        const colors = Array.from(template.palette);
        const known = new Set(colors);
        function include(rgb) {
            if (rgb === null || known.has(rgb)) return;
            colors.push(rgb);
            known.add(rgb);
        }
        gppReadActiveColorOrder().forEach(hex => include(core.hexToPacked(hex)));
        let selected = null, hovered = null, signature;
        function describe(rgb) {
            const n = draft.counts.get(rgb) || 0;
            return core.packedToHex(rgb) + ' · ' + n.toLocaleString() + (n === 1 ? ' pixel' : ' pixels');
        }
        function show(rgb) {
            hovered = rgb;
            label.textContent = describe(rgb ?? selected);
        }
        function render() {
            const columns = Math.max(1, Math.floor(strip.clientWidth / 20));
            const rows = Math.ceil(colors.length / columns);
            strip.style.height = rows * 20 + 'px';
            const first = Math.max(0, Math.floor(view.scrollTop / 20) - 1) * columns;
            const end = Math.min(colors.length, first + (Math.ceil(view.clientHeight / 20) + 3) * columns);
            const key = [first, end, columns].join('/');
            if (signature !== key) {
                signature = key;
                strip.replaceChildren();
                hovered = null;
                for (let i = first; i < end; i++) {
                    const rgb = colors[i];
                    const btn = document.createElement('button');
                    btn.dataset.rgb = rgb;
                    btn.style.background = core.packedToHex(rgb);
                    btn.style.left = (i % columns) * 20 + 'px';
                    btn.style.top = Math.floor(i / columns) * 20 + 'px';
                    btn.onmouseenter = btn.onfocus = () => show(rgb);
                    btn.onmouseleave = btn.onblur = () => show(null);
                    btn.onclick = () => choose(rgb);
                    strip.appendChild(btn);
                }
            }
            for (const btn of strip.children) {
                const rgb = Number(btn.dataset.rgb);
                btn.title = describe(rgb);
                btn.setAttribute('aria-label', btn.title);
                btn.setAttribute('aria-pressed', String(rgb === selected));
            }
            show(hovered);
        }
        const observer = new ResizeObserver(render);
        observer.observe(strip);
        view.onscroll = render;
        return {
            select(rgb) { selected = rgb; render(); },
            refresh() {
                if (draft.counts.has(selected)) include(selected);
                render();
            },
            disconnect() { observer.disconnect(); },
        };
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
        layer.onwheel = e => { e.preventDefault(); if (!drag) zoom(e.deltaY < 0 ? 1 : -1); };
        layer.querySelector('.ge-minus').onclick = () => zoom(-1);
        layer.querySelector('.ge-plus').onclick = () => zoom(1);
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
