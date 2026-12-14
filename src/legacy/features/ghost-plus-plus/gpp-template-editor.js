    // The draft owns its pixels. A stroke only snapshots the blocks it touches,
    // and swapping those blocks back gives us both undo and redo.
    function gppEditorDraft(template, core) {
        const { width, height } = template;
        const rgba = core.indexedToRgba(template.indices, template.indexType, template.palette);
        const pixels = new Uint32Array(rgba.buffer);
        const undo = [], redo = [];
        const block = 256;
        let historyBytes = 0, trimmed = false;
        let changes = new Map();
        let left = width, right = -1, top = height, bottom = -1;

        function paint(x, y, color) {
            const i = y * width + x;
            if (pixels[i] === color) return;
            const offset = i - i % block;
            if (!changes.has(offset)) changes.set(offset, pixels.slice(offset, offset + block));
            pixels[i] = color;
            left = Math.min(left, x);
            right = Math.max(right, x);
            top = Math.min(top, y);
            bottom = Math.max(bottom, y);
        }

        function swap(entry, reverse) {
            for (const [offset, before] of entry) {
                if (reverse) entry.set(offset, pixels.slice(offset, offset + block));
                pixels.set(before, offset);
            }
            left = top = 0;
            right = width - 1;
            bottom = height - 1;
        }

        function finish() {
            if (!changes.size) return;
            redo.length = 0;
            undo.push(changes);
            historyBytes += changes.size * block * 4;
            changes = new Map();
            while (undo.length > 1 && (historyBytes > 32 * 1024 * 1024 || undo.length > 100)) {
                trimmed = true;
                historyBytes -= undo.shift().size * block * 4;
            }
        }

        function travel(back) {
            const entry = (back ? undo : redo).pop();
            if (!entry) return;
            swap(entry, true);
            historyBytes += (back ? -1 : 1) * entry.size * block * 4;
            (back ? redo : undo).push(entry);
        }

        function revert() {
            if (changes.size) swap(changes, false);
            changes.clear();
        }

        // Walk horizontal spans, queuing just one seed per adjacent run.
        function fill(x, y, color) {
            const target = pixels[y * width + x];
            if (target === color) return;
            const stack = [y * width + x];
            while (stack.length) {
                const seed = stack.pop();
                if (pixels[seed] !== target) continue;
                const row = Math.floor(seed / width);
                let start = seed % width;
                while (start && pixels[row * width + start - 1] === target) start--;
                let above = false, below = false;
                for (let col = start; col < width; col++) {
                    const i = row * width + col;
                    if (pixels[i] !== target) break;
                    paint(col, row, color);
                    const up = pixels[i - width] === target;
                    const down = pixels[i + width] === target;
                    if (up && !above) stack.push(i - width);
                    if (down && !below) stack.push(i + width);
                    above = up;
                    below = down;
                }
            }
        }

        function draw(tool, from, to, size, color) {
            const half = Math.floor(size / 2);
            function stamp(x, y) {
                for (let row = Math.max(0, y - half); row < Math.min(height, y - half + size); row++) {
                    for (let col = Math.max(0, x - half); col < Math.min(width, x - half + size); col++) {
                        paint(col, row, color);
                    }
                }
            }
            function line(x, y, endX, endY) {
                const dx = endX - x, dy = endY - y;
                const steps = Math.max(Math.abs(dx), Math.abs(dy));
                stamp(x, y);
                for (let i = 1; i <= steps; i++) stamp(x + Math.round(dx * i / steps), y + Math.round(dy * i / steps));
            }
            if (tool === 'rectangle') {
                line(from.x, from.y, to.x, from.y);
                line(from.x, to.y, to.x, to.y);
                line(from.x, from.y, from.x, to.y);
                line(to.x, from.y, to.x, to.y);
            } else {
                line(from.x, from.y, to.x, to.y);
            }
        }

        function render(ctx, image) {
            if (right < left) return;
            ctx.putImageData(image, 0, 0, left, top, right - left + 1, bottom - top + 1);
            left = width; top = height; right = bottom = -1;
        }
        return {
            rgba, draw, fill, revert, finish, travel, render,
            get dirty() { return trimmed || !!undo.length; },
            get canUndo() { return !!undo.length; },
            get canRedo() { return !!redo.length; },
        };
    }

    async function gppEditorSave(template, rgba, core) {
        const { width, height } = template;
        const indexed = await core.indexRgbaAsync(rgba, width, height);
        if (indexed.quantized) throw new Error('Too many colors for a lossless save. Remove a color and try again.');
        if (!indexed.opaquePixelCount) throw new Error('Keep at least one visible pixel in the template.');
        if (!template.position && core.decodePositionHeader(rgba, width, height).position) {
            throw new Error('The first row matches a position header. Change the first row to avoid losing it.');
        }
        if (template.ephemeral || !gppState.templates.includes(template)) {
            throw new Error('This template is no longer in the library. Reopen it before editing.');
        }
        // Re-indexing follows first appearance. Keep disabled colors by RGB,
        // not their former slot, and enable any newly painted colors.
        const disabled = new Set();
        template.palette.forEach((rgb, i) => {
            if (!core.maskHas(template.mask, i)) disabled.add(rgb);
        });
        indexed.palette.forEach((rgb, i) => {
            if (disabled.has(rgb)) core.maskSet(indexed.mask, i, false);
        });
        const updated = { ...template, ...indexed };
        await gppState.persistTemplateCore(updated, template);
        Object.assign(template, indexed, { sourceBlob: updated.sourceBlob, groupNoiseData: null, scanSummary: null });
        gppClearTemplateErrors(template);
        gppRendererSchedule();
    }

    const GPP_EDITOR_ICONS = {
        pencil: 'M4 16 16 4a2.83 2.83 0 0 1 4 4L8 20l-5 1z M14 6l4 4',
        eraser: 'M3 13 14 2l8 8-11 11H8l-5-5z M8 8l8 8 M11 21h10',
        fill: 'M3 12 13 2l8 8-10 10z M6 2l7 7 M5 12h14 M20 15q-4 6 0 6t0-6z',
        picker: 'M14 6l4-4a3 3 0 0 1 4 4l-4 4 M11 5l8 8 M13 7 4 16l-1 5 5-1 9-9',
        line: 'M4 20 20 4',
        rectangle: 'M3 5h18v14H3z',
        pan: 'M12 2v20 M2 12h20 M9 5l3-3 3 3 M9 19l3 3 3-3 M5 9l-3 3 3 3 M19 9l3 3-3 3',
        undo: 'M9 4 3 10l6 6 M3 10h11a6 6 0 0 1 6 6v3',
        redo: 'M15 4l6 6-6 6 M21 10H10a6 6 0 0 0-6 6v3',
    };

    function gppEditorIcon(key) {
        return '<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="' + GPP_EDITOR_ICONS[key] + '"/></svg>';
    }

    function gppEditTemplateButton(template, onSaved) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'gpp-edit-template';
        button.title = 'Edit template';
        button.setAttribute('aria-label', button.title);
        button.innerHTML = gppEditorIcon('pencil');
        button.addEventListener('click', event => {
            event.stopPropagation();
            gppOpenTemplateEditor(template, onSaved);
        });
        return button;
    }

    function gppEditorMarkup() {
        return `<style>
            #gpp-template-editor {
                --edge: ${t2('#d6deeb', '#45475a')}; --soft: ${t2('#f4f7fb', '#292a3a')};
                --accent: ${t2('#1d4ed8', '#89b4fa')}; --ink: ${t2('#ffffff', '#182239')};
                --sub: ${t2('#52647e', '#bac2de')}; --tile: ${t2('#e2e8f0', '#45475a')};
                color: ${t2('#17233b', '#f5f5f5')}; background: ${t2('#ffffff', '#1e1e2e')};
                color-scheme: ${t2('light', 'dark')}; font: 13px/1.4 system-ui, sans-serif;
                width: min(1040px, 96vw); height: min(800px, 94dvh); max-width: none; max-height: none;
                display: flex; flex-direction: column; padding: 0; margin: auto; position: fixed; inset: 0;
                border-radius: 14px; border: 1px solid var(--edge); overflow: hidden;
                box-shadow: 0 18px 60px rgba(0,0,0,.34);
            }
            #gpp-template-editor::backdrop { background: rgba(0,0,0,.54); }
            #gpp-template-editor * { box-sizing: border-box; }
            #gpp-template-editor .ge-row { display: flex; align-items: center; gap: 8px; padding: 10px 14px; flex: none; }
            #gpp-template-editor .ge-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--sub); }
            #gpp-template-editor button, #gpp-template-editor input, #gpp-template-editor select {
                display: inline-flex; align-items: center; justify-content: center; gap: 6px; flex: none;
                color: inherit; background: var(--soft); border: 1px solid var(--edge);
                border-radius: 7px; height: 33px; min-width: 33px; padding: 0 9px; font: inherit;
                white-space: nowrap; cursor: pointer;
            }
            #gpp-template-editor button:hover:not(:disabled), #gpp-template-editor :focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
            #gpp-template-editor button:disabled { opacity: .46; cursor: default; }
            #gpp-template-editor button[aria-pressed=true], #gpp-template-editor .ge-save {
                border-color: var(--accent); color: var(--ink); background: var(--accent);
            }
            #gpp-template-editor .ge-tools { gap: 5px; border-top: 1px solid var(--edge); flex-wrap: wrap; }
            #gpp-template-editor .ge-size { margin-left: auto; display: flex; gap: 6px; align-items: center; color: var(--sub); }
            #gpp-template-editor .ge-colors { padding-top: 0; }
            #gpp-template-editor input[type=color] { padding: 2px; width: 42px; }
            #gpp-template-editor input[type=text] { width: 84px; font: 13px monospace; cursor: text; }
            #gpp-template-editor .ge-swatches { display: flex; gap: 5px; padding: 4px; overflow-x: auto; scrollbar-width: thin; }
            #gpp-template-editor .ge-swatches button { width: 25px; height: 25px; min-width: 0; border-radius: 6px; }
            #gpp-template-editor .ge-swatches [aria-pressed=true] { outline: 2px solid var(--accent); outline-offset: 1px; }
            #gpp-template-editor .ge-view {
                min-height: 0; flex: 1; overflow: auto; overscroll-behavior: contain; display: flex;
                background: ${t2('#e3e9f2', '#141421')}; border-block: 1px solid var(--edge);
            }
            #gpp-template-editor .ge-sheet {
                margin: auto; flex: none; position: relative; box-shadow: 0 1px 9px rgba(0,0,0,.2);
                background: repeating-conic-gradient(var(--tile) 0 25%, var(--soft) 0 50%) 0 0 / 20px 20px;
            }
            #gpp-template-editor canvas { display: block; width: 100%; height: 100%; max-width: none; touch-action: none; cursor: crosshair; image-rendering: pixelated; }
            #gpp-template-editor .ge-grid::after {
                content: ''; position: absolute; inset: 0; pointer-events: none;
                background-image: linear-gradient(to right, rgba(0,0,0,.22) 1px, transparent 1px), linear-gradient(to bottom, rgba(0,0,0,.22) 1px, transparent 1px);
                background-size: var(--pixel) var(--pixel);
            }
            #gpp-template-editor .ge-status { font-size: 12px; color: var(--sub); font-variant-numeric: tabular-nums; }
            #gpp-template-editor .ge-zoom { min-width: 49px; text-align: center; }
            #gpp-template-editor .ge-error { color: ${t2('#b91c1c', '#f38ba8')}; }
            #gpp-template-editor .ge-footer { border-top: 1px solid var(--edge); }
            #gpp-template-editor .ge-footer button { font-weight: 600; padding: 0 16px; }
            @media (max-width: 820px), (max-height: 540px) {
                #gpp-template-editor .ge-row { padding: 6px 8px; gap: 4px; }
                #gpp-template-editor .ge-tools { flex-wrap: nowrap; overflow-x: auto; }
                #gpp-template-editor .ge-tools span, #gpp-template-editor .ge-coords { display: none; }
                #gpp-template-editor .ge-tools button { padding: 0; }
                #gpp-template-editor .ge-status button { padding: 0 5px; }
                #gpp-template-editor .ge-size { font-size: 12px; }
            }
            @media (max-height: 450px) {
                #gpp-template-editor { height: 99dvh; }
                #gpp-template-editor .ge-row { padding-block: 2px; }
            }
        </style>
        <div class="ge-row">
            <strong id="gpp-editor-title" style="font-size:16px">Edit template</strong>
            <span class="ge-name"></span>
            <button class="ge-undo" aria-label="Undo" title="Undo (Ctrl+Z)">${gppEditorIcon('undo')}</button>
            <button class="ge-redo" aria-label="Redo" title="Redo (Ctrl+Y)">${gppEditorIcon('redo')}</button>
        </div>
        <div class="ge-row ge-tools">
            <label class="ge-size"><span>Size</span><select aria-label="Brush size">
                ${[1, 2, 3, 5, 8, 12, 16, 32].map(n => '<option value="' + n + '">' + n + ' px</option>').join('')}
            </select></label>
        </div>
        <div class="ge-row ge-colors">
            <input type="color" aria-label="Choose color">
            <input type="text" aria-label="Hex color" maxlength="7" spellcheck="false">
            <div class="ge-swatches" role="group" aria-label="Template and active colors"></div>
        </div>
        <div class="ge-view">
            <div class="ge-sheet"><canvas aria-label="Template pixels"></canvas></div>
        </div>
        <div class="ge-row ge-status">
            <span class="ge-dimensions"></span><span class="ge-coords"></span>
            <button class="ge-toggle" style="margin-left:auto" title="Show pixel grid at 8× or higher" aria-pressed="true">Grid</button>
            <button class="ge-out" aria-label="Zoom out">−</button>
            <span class="ge-zoom"></span>
            <button class="ge-in" aria-label="Zoom in">+</button>
            <button class="ge-fit">Fit</button>
        </div>
        <div class="ge-row ge-footer">
            <span class="ge-error" role="alert"></span>
            <button style="margin-left:auto" class="ge-cancel">Cancel</button>
            <button class="ge-save">Save changes</button>
        </div>`;
    }

    function gppOpenTemplateEditor(template, onSaved) {
        if (template.ephemeral || document.getElementById('gpp-template-editor')) return;
        const core = gppCreateCore();
        const { width, height } = template;
        const draft = gppEditorDraft(template, core);
        const dialog = document.createElement('dialog');
        dialog.id = 'gpp-template-editor';
        dialog.setAttribute('aria-labelledby', 'gpp-editor-title');
        dialog.innerHTML = gppEditorMarkup();
        const get = selector => dialog.querySelector(selector);
        get('.ge-name').textContent = template.name;
        get('.ge-dimensions').textContent = width + ' × ' + height;
        const canvas = get('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        const image = new ImageData(draft.rgba, width, height);
        ctx.putImageData(image, 0, 0);
        const undo = get('.ge-undo'), redo = get('.ge-redo'), save = get('.ge-save');
        const error = get('.ge-error');
        const view = get('.ge-view'), sheet = get('.ge-sheet');
        const picker = get('input[type=color]'), hex = get('input[type=text]');
        const size = get('select');
        const grid = get('.ge-toggle');
        let tool, stroke, saving = false, zoom = 1;

        function refresh() {
            draft.render(ctx, image);
            undo.disabled = !draft.canUndo;
            redo.disabled = !draft.canRedo;
            save.disabled = !draft.dirty || saving;
        }

        function selectTool(key) {
            tool = key;
            for (const btn of tools) btn.setAttribute('aria-pressed', String(btn.dataset.tool === key));
            canvas.style.cursor = key === 'pan' ? 'grab' : 'crosshair';
            size.disabled = ['pan', 'picker', 'fill'].includes(key);
        }
        const tools = Object.entries({
            pencil: 'Pencil', eraser: 'Eraser', fill: 'Fill', picker: 'Eyedropper',
            line: 'Line', rectangle: 'Rectangle', pan: 'Pan',
        }).map(([key, label]) => {
            const btn = document.createElement('button');
            btn.dataset.tool = key;
            btn.title = label;
            btn.setAttribute('aria-label', label);
            btn.innerHTML = gppEditorIcon(key) + '<span>' + label + '</span>';
            btn.onclick = () => selectTool(key);
            get('.ge-tools').insertBefore(btn, get('.ge-size'));
            return btn;
        });
        selectTool('pencil');

        const swatches = new Map();
        function choose(rgb) {
            const color = core.packedToHex(rgb);
            picker.value = color;
            hex.value = color;
            for (const [value, btn] of swatches) btn.setAttribute('aria-pressed', String(value === rgb));
            if (tool === 'picker' || tool === 'eraser') selectTool('pencil');
        }
        function swatch(rgb) {
            if (rgb === null || swatches.has(rgb)) return;
            const btn = document.createElement('button');
            btn.title = core.packedToHex(rgb);
            btn.setAttribute('aria-label', btn.title);
            btn.style.background = btn.title;
            btn.onclick = () => choose(rgb);
            get('.ge-swatches').appendChild(btn);
            swatches.set(rgb, btn);
        }
        // Keep very large photo palettes out of the DOM. The eyedropper
        // can sample any pixel, including colors outside this strip.
        template.palette.slice(0, 128).forEach(swatch);
        gppReadActiveColorOrder().slice(0, 128).forEach(value => swatch(core.hexToPacked(value)));
        choose(template.palette[0] ?? 0);
        picker.oninput = () => choose(core.hexToPacked(picker.value));
        hex.onchange = () => choose(core.hexToPacked(hex.value) ?? core.hexToPacked(picker.value));

        function scale(next, clientX, clientY) {
            if (stroke) return;
            const bounds = view.getBoundingClientRect();
            const old = sheet.getBoundingClientRect();
            const x = clientX ?? bounds.left + view.clientWidth / 2;
            const y = clientY ?? bounds.top + view.clientHeight / 2;
            const px = (x - old.left) / zoom, py = (y - old.top) / zoom;
            zoom = Math.min(96, Math.max(Math.min(0.125, view.clientWidth / width, view.clientHeight / height), next));
            sheet.style.width = width * zoom + 'px';
            sheet.style.height = height * zoom + 'px';
            sheet.style.setProperty('--pixel', zoom + 'px');
            sheet.classList.toggle('ge-grid', zoom >= 8 && grid.getAttribute('aria-pressed') === 'true');
            get('.ge-zoom').textContent = Math.round(zoom * 100) + '%';
            const rect = sheet.getBoundingClientRect();
            view.scrollLeft += rect.left + px * zoom - x;
            view.scrollTop += rect.top + py * zoom - y;
        }
        function fit() {
            const ratio = Math.min((view.clientWidth - 16) / width, (view.clientHeight - 16) / height);
            scale(ratio >= 1 ? Math.floor(ratio) : ratio);
        }
        get('.ge-in').onclick = () => scale(zoom * 2);
        get('.ge-out').onclick = () => scale(zoom / 2);
        get('.ge-fit').onclick = fit;
        grid.onclick = () => {
            grid.setAttribute('aria-pressed', String(grid.getAttribute('aria-pressed') !== 'true'));
            scale(zoom);
        };
        view.addEventListener('wheel', event => {
            event.preventDefault();
            event.stopPropagation();
            scale(zoom * (event.deltaY < 0 ? 2 : 0.5), event.clientX, event.clientY);
        }, { passive: false });

        function point(event) {
            const rect = canvas.getBoundingClientRect();
            const x = Math.floor((event.clientX - rect.left) * width / rect.width);
            const y = Math.floor((event.clientY - rect.top) * height / rect.height);
            return { x: Math.max(0, Math.min(width - 1, x)), y: Math.max(0, Math.min(height - 1, y)) };
        }

        function move(event) {
            const p = point(event);
            get('.ge-coords').textContent = 'X ' + p.x + '  Y ' + p.y;
            if (stroke?.id !== event.pointerId) return;
            const { key, start, last, color, size } = stroke;
            if (key === 'pan') {
                view.scrollLeft = stroke.left + stroke.x - event.clientX;
                view.scrollTop = stroke.top + stroke.y - event.clientY;
                return;
            }
            const shape = key === 'line' || key === 'rectangle';
            if (shape) draft.revert();
            draft.draw(key, shape ? start : last, p, size, color);
            stroke.last = p;
            draft.render(ctx, image);
        }

        canvas.oncontextmenu = event => event.preventDefault();
        canvas.onpointerdown = event => {
            if (saving || stroke || ![0, 1, 2].includes(event.button)) return;
            event.preventDefault();
            error.textContent = '';
            const p = point(event);
            const key = event.button === 1 ? 'pan' : event.button === 2 ? 'eraser' : tool;
            if (key === 'picker') {
                const i = 4 * (p.y * width + p.x);
                if (!draft.rgba[i + 3]) selectTool('eraser');
                else choose(core.packRgb(draft.rgba[i], draft.rgba[i + 1], draft.rgba[i + 2]));
                return;
            }
            const { r, g, b } = core.unpackRgb(core.hexToPacked(picker.value));
            const color = key === 'eraser' ? 0 : new Uint32Array(Uint8Array.of(r, g, b, 255).buffer)[0];
            if (key === 'fill') {
                draft.fill(p.x, p.y, color);
                draft.finish();
                refresh();
                return;
            }
            canvas.setPointerCapture(event.pointerId);
            stroke = {
                id: event.pointerId, key, color, size: Number(size.value), start: p, last: p,
                left: view.scrollLeft, top: view.scrollTop, x: event.clientX, y: event.clientY,
            };
            move(event);
        };
        canvas.onpointermove = move;
        canvas.onpointerup = event => {
            if (stroke?.id !== event.pointerId) return;
            move(event);
            stroke = null;
            draft.finish();
            refresh();
        };
        canvas.onpointercancel = canvas.onlostpointercapture = event => {
            if (stroke?.id !== event.pointerId) return;
            stroke = null;
            draft.revert();
            refresh();
        };

        function travel(back) {
            if (saving || stroke) return;
            error.textContent = '';
            draft.travel(back);
            refresh();
        }
        undo.onclick = () => travel(true);
        redo.onclick = () => travel(false);
        function close() {
            window.removeEventListener('keydown', handleKey, true);
            dialog.close();
            dialog.remove();
        }
        function cancel() {
            if (!saving && (!draft.dirty || window.confirm('Discard your unsaved template changes?'))) close();
        }
        function handleKey(event) {
            // Keep Ghost++ placement shortcuts and the underlying info modal inert.
            event.stopPropagation();
            const key = event.key.toLowerCase();
            if (key === 'escape') {
                event.preventDefault();
                cancel();
            } else if ((event.ctrlKey || event.metaKey) && event.target !== hex && (key === 'z' || key === 'y')) {
                event.preventDefault();
                travel(key === 'z' && !event.shiftKey);
            }
        }
        get('.ge-cancel').onclick = cancel;
        dialog.oncancel = event => { event.preventDefault(); cancel(); };
        dialog.onclick = event => {
            if (event.target !== dialog) return;
            const rect = dialog.getBoundingClientRect();
            if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) cancel();
        };
        save.onclick = async () => {
            if (stroke || saving || !draft.dirty) return;
            saving = true;
            save.disabled = true;
            save.textContent = 'Saving…';
            try {
                await gppEditorSave(template, draft.rgba, core);
            } catch (err) {
                error.textContent = err.message || 'Could not save. Try again.';
                saving = false;
                save.textContent = 'Save changes';
                refresh();
                return;
            }
            close();
            gppRequestUiRefresh();
            if (onSaved) onSaved();
        };

        refresh();
        document.body.appendChild(dialog);
        dialog.showModal();
        window.addEventListener('keydown', handleKey, true);
        fit();
    }
