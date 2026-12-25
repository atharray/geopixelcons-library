    // The draft owns its pixels. A stroke only snapshots the blocks it touches,
    // and swapping those blocks back gives us both undo and redo.
    function gppEditorWord(rgb, alpha = 255) {
        return new Uint32Array(Uint8Array.of(rgb >> 16, rgb >> 8, rgb, alpha).buffer)[0];
    }

    function gppEditorDraft(template, core) {
        const { width, height } = template;
        const rgba = core.indexedToRgba(template.indices, template.indexType, template.palette);
        const pixels = new Uint32Array(rgba.buffer);
        const undo = [], redo = [];
        const block = 256;
        const original = pixels.slice();
        const counts = new Map();
        const rgbByWord = new Map();
        function register(rgb) {
            const word = gppEditorWord(rgb);
            rgbByWord.set(word, rgb);
            return word;
        }
        template.palette.forEach((rgb, i) => {
            register(rgb);
            counts.set(rgb, template.counts[i]);
        });
        let historyBytes = 0, changed = 0, revision = 0;
        function replace(i, value) {
            const old = pixels[i];
            if (old === value) return;
            if (old) {
                const rgb = rgbByWord.get(old);
                counts.set(rgb, counts.get(rgb) - 1);
            }
            if (value) {
                const rgb = rgbByWord.get(value);
                counts.set(rgb, (counts.get(rgb) || 0) + 1);
            }
            changed += Number(original[i] === old) - Number(original[i] === value);
            pixels[i] = value;
        }
        let changes = new Map();
        let left = width, right = -1, top = height, bottom = -1;

        function paint(x, y, color) {
            const i = y * width + x;
            if (pixels[i] === color) return;
            const offset = i - i % block;
            if (!changes.has(offset)) changes.set(offset, pixels.slice(offset, offset + block));
            replace(i, color);
            left = Math.min(left, x);
            right = Math.max(right, x);
            top = Math.min(top, y);
            bottom = Math.max(bottom, y);
        }

        function swap(entry, reverse) {
            for (const [offset, before] of entry) {
                if (reverse) entry.set(offset, pixels.slice(offset, offset + block));
                for (let i = 0; i < before.length; i++) replace(offset + i, before[i]);
            }
            left = top = 0;
            right = width - 1;
            bottom = height - 1;
        }

        function finish() {
            if (!changes.size) return;
            revision++;
            redo.length = 0;
            undo.push(changes);
            historyBytes += changes.size * block * 4;
            changes = new Map();
            while (undo.length > 1 && (historyBytes > 32 * 1024 * 1024 || undo.length > 100)) {
                historyBytes -= undo.shift().size * block * 4;
            }
        }

        function travel(back) {
            const entry = (back ? undo : redo).pop();
            if (!entry) return;
            revision++;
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

        function draw(tool, from, to, brush, color, filled) {
            function stamp(x, y) {
                if (tool !== 'pencil') return paint(x, y, color);
                for (const offset of brush) {
                    const col = x + offset.x, row = y - offset.y;
                    if (col >= 0 && col < width && row >= 0 && row < height) paint(col, row, color);
                }
            }
            function line(x, y, endX, endY) {
                const dx = endX - x, dy = endY - y;
                const steps = Math.max(Math.abs(dx), Math.abs(dy));
                stamp(x, y);
                for (let i = 1; i <= steps; i++) stamp(x + Math.round(dx * i / steps), y + Math.round(dy * i / steps));
            }
            if (tool === 'rectangle' && filled) {
                for (let row = Math.min(from.y, to.y); row <= Math.max(from.y, to.y); row++) {
                    line(from.x, row, to.x, row);
                }
            } else if (tool === 'rectangle') {
                line(from.x, from.y, to.x, from.y);
                line(from.x, to.y, to.x, to.y);
                line(from.x, from.y, from.x, to.y);
                line(to.x, from.y, to.x, to.y);
            } else {
                line(from.x, from.y, to.x, to.y);
            }
        }

        const image = new ImageData(rgba, width, height);
        const green = gppEditorWord(0x00ff00), red = gppEditorWord(0xff0000);
        let alternate, display;
        function render(ctx, mode, reset = false) {
            if (reset) {
                left = top = 0;
                right = width - 1;
                bottom = height - 1;
            }
            if (right < left) return;
            if (mode !== 'composite') {
                if (!alternate) {
                    alternate = new ImageData(width, height);
                    display = new Uint32Array(alternate.data.buffer);
                }
                for (let y = top; y <= bottom; y++) {
                    for (let i = y * width + left; i <= y * width + right; i++) {
                        const same = original[i] === pixels[i];
                        if (mode === 'mask') display[i] = same ? 0xffffffff : pixels[i] ? green : red;
                        else if (mode === 'original') display[i] = original[i];
                        else display[i] = same ? 0 : pixels[i];
                    }
                }
            }
            ctx.putImageData(mode === 'composite' ? image : alternate, 0, 0, left, top, right - left + 1, bottom - top + 1);
            left = width; top = height; right = bottom = -1;
        }

        // Pixelator's overlay is separate from draft pixels, history and exports.
        // Mask colors are annotations, so match the underlying composite there.
        function highlight(output, rgb, mode) {
            const source = mode === 'original' || mode === 'edits' ? display : pixels;
            const match = gppEditorWord(rgb);
            const cyan = gppEditorWord(0x00ffff, 160), dim = gppEditorWord(0, 120);
            for (let i = 0; i < source.length; i++) {
                output[i] = !source[i] ? 0 : source[i] === match ? cyan : dim;
            }
        }

        // Count both directions. Swapping two colors can leave both totals unchanged.
        function summary() {
            const rows = new Map();
            function row(word) {
                const rgb = rgbByWord.get(word);
                if (!rows.has(rgb)) rows.set(rgb, { rgb, added: 0, removed: 0, after: counts.get(rgb) });
                return rows.get(rgb);
            }
            for (let i = 0; i < pixels.length; i++) {
                if (original[i] === pixels[i]) continue;
                if (original[i]) row(original[i]).removed++;
                if (pixels[i]) row(pixels[i]).added++;
            }
            return Array.from(rows.values());
        }
        // Colors on the edit layer: every painted pixel that differs from the
        // original, whether or not the color already existed in the image.
        let editCache = null, editRevision = -1;
        function editCounts() {
            if (editRevision === revision && editCache) return editCache;
            const out = new Map();
            for (let i = 0; i < pixels.length; i++) {
                const word = pixels[i];
                if (!word || original[i] === word) continue;
                const rgb = rgbByWord.get(word);
                out.set(rgb, (out.get(rgb) || 0) + 1);
            }
            editCache = out;
            editRevision = revision;
            return out;
        }
        return {
            rgba, image, counts, register, draw, fill, revert, finish, travel, render, highlight, summary, editCounts,
            get dirty() { return changed !== 0; },
            get changed() { return changed; },
            get revision() { return revision; },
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
                --panel: ${t2('#ffffff', '#1e1e2e')}; --good: ${t2('#08743b', '#86efac')}; --bad: ${t2('#b91c1c', '#fca5a5')};
                --edge: ${t2('#d6deeb', '#45475a')}; --soft: ${t2('#f4f7fb', '#292a3a')};
                --accent: ${t2('#1d4ed8', '#89b4fa')}; --ink: ${t2('#ffffff', '#182239')};
                --sub: ${t2('#52647e', '#bac2de')}; --tile: ${t2('#e2e8f0', '#45475a')};
                color: ${t2('#17233b', '#f5f5f5')}; background: ${t2('#ffffff', '#1e1e2e')};
                color-scheme: ${t2('light', 'dark')}; font: 13px/1.4 system-ui, sans-serif;
                box-sizing: border-box; max-width: none; max-height: none;
                width: calc(100vw - 24px); height: calc(100dvh - 24px);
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
            #gpp-template-editor .ge-tools { position: relative; }
            /* Split button: the selected tool and its options arrow read as one
               pill, divided by a thin vertical rule. */
            #gpp-template-editor .ge-tools .ge-split { border-top-right-radius: 0; border-bottom-right-radius: 0; border-right: 0; }
            #gpp-template-editor .ge-more {
                padding: 0; min-width: 26px; margin-left: -5px; font-size: 11px;
                border-top-left-radius: 0; border-bottom-left-radius: 0; border-left: 0;
                border-color: var(--accent); color: var(--ink); background: var(--accent);
                box-shadow: inset 1px 0 0 color-mix(in srgb, var(--ink) 45%, transparent);
            }
            #gpp-template-editor .ge-more[aria-expanded=true] { background: color-mix(in srgb, var(--accent) 78%, black); }
            #gpp-template-editor .ge-tools .ge-split:hover:not(:disabled),
            #gpp-template-editor .ge-more:hover:not(:disabled) { outline: 0; filter: brightness(1.08); }
            #gpp-template-editor .ge-tools .ge-split:focus-visible,
            #gpp-template-editor .ge-more:focus-visible { outline-offset: -3px; }
            #gpp-template-editor [hidden] { display: none !important; }
            #gpp-template-editor .ge-popup {
                position: absolute; z-index: 2; padding: 8px; border-radius: 9px;
                background: var(--panel); border: 1px solid var(--edge); box-shadow: 0 4px 16px rgba(0,0,0,.22);
            }
            #gpp-template-editor label { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; cursor: pointer; }
            #gpp-template-editor input[type=checkbox] { display: inline-block; width: 16px; height: 16px; min-width: 0; margin: 0; padding: 0; accent-color: var(--accent); }
            #gpp-template-editor .ge-layers { margin-left: auto; display: flex; align-items: center; gap: 12px; }
            #gpp-template-editor .ge-background { padding-inline: 4px; }
            #gpp-template-editor .ge-colors { border-top: 1px solid var(--edge); padding-block: 6px; flex-wrap: wrap; }
            #gpp-template-editor .ge-ink { display: flex; align-items: center; gap: 6px; font-weight: 600; }
            #gpp-template-editor .ge-ink output { font: 13px ui-monospace, monospace; }
            #gpp-template-editor .ge-picker { width: 34px; box-shadow: inset 0 0 0 3px var(--soft); }
            #gpp-template-editor .ge-search {
                display: flex; flex: 1 1 170px; align-items: center; height: 33px; min-width: 0;
                padding: 0 5px 0 9px; border-radius: 7px; border: 1px solid var(--edge);
                background: var(--soft); color: var(--sub); font: 13px ui-monospace, monospace;
            }
            #gpp-template-editor .ge-search:focus-within { border-color: var(--accent); }
            #gpp-template-editor .ge-search input {
                flex: 1; min-width: 0; width: 0; height: 100%; padding: 0 3px; border: 0; outline: none;
                background: transparent; color: ${t2('#17233b', '#f5f5f5')}; cursor: text;
            }
            #gpp-template-editor .ge-search button { height: 24px; font: 12px system-ui; padding: 0 6px; min-width: 22px; }
            #gpp-template-editor .ge-search .ge-use { color: var(--accent); background: var(--panel); }
            #gpp-template-editor .ge-use { display: inline-flex; align-items: center; gap: 4px; }
            #gpp-template-editor .ge-use[hidden] { display: none; }
            #gpp-template-editor .ge-use i { display: inline-block; height: 12px; width: 12px; border: 1px solid var(--edge); border-radius: 2px; }
            #gpp-template-editor .ge-use.ge-new { color: ${t2('#b45309', '#f9e2af')}; border-color: currentColor; font-weight: 700; }
            #gpp-template-editor .ge-clear-search { border: 0; }
            #gpp-template-editor .ge-source-controls { display: flex; align-items: center; gap: 8px; }
            #gpp-template-editor .ge-empty { padding: 2px 4px 4px; color: var(--sub); }
            #gpp-template-editor .ge-section > summary {
                cursor: pointer; padding: 2px 4px; font-weight: 600; font-size: 12px; user-select: none;
                position: sticky; top: -4px; z-index: 2; background: var(--soft);
            }
            #gpp-template-editor .ge-section > summary .ge-n { font-weight: 400; color: var(--sub); margin-left: 4px; }
            #gpp-template-editor .ge-section + .ge-section { margin-top: 2px; border-top: 1px solid var(--edge); }
            #gpp-template-editor .ge-swatches {
                flex: none; margin: 0 12px 9px; padding: 4px; overflow: auto; overscroll-behavior: contain;
                background: var(--soft); max-height: min(24dvh, 190px); scrollbar-width: thin; border-radius: 6px;
            }
            #gpp-template-editor .ge-strip { position: relative; }
            #gpp-template-editor .ge-strip button {
                position: absolute; width: 20px; height: 20px; min-width: 0; padding: 0; border: 0; border-radius: 0;
            }
            #gpp-template-editor .ge-strip [aria-pressed=true] { box-shadow: inset 0 0 0 2px white, inset 0 0 0 3px black; }
            #gpp-template-editor .ge-strip .ge-hit { box-shadow: inset 0 0 0 2px gold, inset 0 0 0 3px black; }
            #gpp-template-editor .ge-strip .ge-hit[aria-pressed=true] { box-shadow: inset 0 0 0 2px white, inset 0 0 0 3px black, 0 0 0 1px gold; }
            #gpp-template-editor .ge-strip button:is(:hover,:focus-visible) {
                z-index: 1; transform: scale(1.35); outline: 1px solid var(--panel); outline-offset: -1px;
            }
            #gpp-template-editor .ge-view {
                touch-action: none;
                min-height: 0; flex: 1; overflow: auto; overscroll-behavior: contain; display: flex;
                background: ${t2('#e3e9f2', '#141421')}; border-block: 1px solid var(--edge);
            }
            #gpp-template-editor .ge-sheet {
                margin: auto; flex: none; position: relative; box-shadow: 0 1px 9px rgba(0,0,0,.2);
                background: var(--soft); isolation: isolate;
            }
            #gpp-template-editor canvas { display: block; width: 100%; height: 100%; max-width: none; touch-action: none; cursor: crosshair; image-rendering: pixelated; }
            #gpp-template-editor canvas.ge-checker { position: absolute; inset: 0; z-index: -1; pointer-events: none; }
            #gpp-template-editor canvas.ge-highlight {
                position: absolute; inset: 0; pointer-events: none; opacity: 0; transition: opacity 100ms;
            }
            #gpp-template-editor .ge-grid::after {
                content: ''; position: absolute; inset: 0; pointer-events: none;
                background-image: linear-gradient(to right, rgba(0,0,0,.22) 1px, transparent 1px), linear-gradient(to bottom, rgba(0,0,0,.22) 1px, transparent 1px);
                background-size: var(--pixel) var(--pixel);
            }
            #gpp-template-editor .ge-status { font-size: 12px; color: var(--sub); font-variant-numeric: tabular-nums; }
            #gpp-template-editor .ge-zoom { min-width: 49px; text-align: center; }
            #gpp-template-editor .ge-error { color: ${t2('#b91c1c', '#f38ba8')}; }
            #gpp-template-editor .ge-footer { border-top: 1px solid var(--edge); flex-wrap: wrap; }
            #gpp-template-editor .ge-error:not(:empty) { order: -1; width: 100%; }
            #gpp-template-editor .ge-stats { color: var(--sub); }
            #gpp-template-editor .ge-review-name { overflow-wrap: anywhere; }
            #gpp-template-editor .ge-footer button { font-weight: 600; padding: 0 16px; }
            #gpp-template-editor .ge-sub {
                position: fixed; inset: 0; margin: auto; width: min(94vw, 480px); max-height: 90dvh;
                background: var(--panel); color: inherit; border: 1px solid var(--edge); padding: 16px;
                box-shadow: 0 12px 48px rgba(0,0,0,.35); border-radius: 12px; font: inherit;
            }
            #gpp-template-editor .ge-sub::backdrop { background: rgba(0,0,0,.48); }
            #gpp-template-editor .ge-sub .ge-row { padding-inline: 0; flex-wrap: wrap; }
            #gpp-template-editor .cp-dialog {
                position: absolute; inset: 6px auto auto 6px; margin: 0; z-index: 10;
                width: min(390px, 96%); max-height: calc(100% - 12px); overflow: auto;
            }
            #gpp-template-editor .cp-layout { display: grid; grid-template-columns: 1fr; gap: 12px; }
            #gpp-template-editor .cp-layout > div { min-width: 0; }
            #gpp-template-editor .cp-head, #gpp-template-editor .cp-actions { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
            #gpp-template-editor .cp-head { margin-bottom: 12px; }
            #gpp-template-editor .cp-actions { justify-content: flex-end; margin-top: 6px; position: sticky; bottom: 0; padding: 6px 0; background: var(--panel); z-index: 2; }
            #gpp-template-editor .cp-sample { width: 88px; height: 32px; display: flex; border: 1px solid var(--edge); overflow: hidden; border-radius: 6px; }
            #gpp-template-editor .cp-sample i { flex: 1; }
            #gpp-template-editor .cp-field {
                height: clamp(105px, 15dvh, 150px); position: relative; cursor: crosshair; touch-action: none;
                border-radius: 6px; background-image: linear-gradient(transparent, black), linear-gradient(to right, white, transparent);
            }
            #gpp-template-editor .cp-dot {
                position: absolute; width: 13px; height: 13px; border: 2px solid white; border-radius: 50%;
                transform: translate(-50%, -50%); box-shadow: 0 0 0 1px black, inset 0 0 0 1px black; pointer-events: none;
            }
            #gpp-template-editor .cp-dialog .cp-hue {
                display: block; appearance: none; width: 100%; height: 16px; margin: 14px 0; padding: 0;
                border-radius: 8px; border: 0; touch-action: none;
                background: linear-gradient(to right, red, yellow, lime, cyan, blue, magenta, red);
            }
            #gpp-template-editor .cp-hue::-webkit-slider-thumb { appearance: none; width: 10px; height: 21px; background: transparent; border-radius: 4px; border: 2px solid white; box-shadow: 0 0 0 1px black; }
            #gpp-template-editor .cp-hue::-moz-range-thumb { width: 7px; height: 18px; background: transparent; border: 2px solid white; box-shadow: 0 0 0 1px black; }
            #gpp-template-editor .cp-fields { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 7px; }
            #gpp-template-editor .cp-fields label { display: flex; align-items: center; gap: 5px; color: var(--sub); }
            #gpp-template-editor .cp-fields input { flex: 1; min-width: 0; width: 0; font: 13px ui-monospace, monospace; padding-inline: 5px; }
            #gpp-template-editor .cp-fields input[type=number] { appearance: textfield; }
            #gpp-template-editor .cp-fields input::-webkit-inner-spin-button { appearance: none; }
            #gpp-template-editor .cp-fields input[aria-invalid=true] { border-color: var(--bad); }
            #gpp-template-editor .cp-hex { grid-column: 1 / -1; }
            #gpp-template-editor .cp-presets { display: grid; grid-template-columns: repeat(16,minmax(0,1fr)); margin-top: 8px; }
            #gpp-template-editor .cp-presets button { border: 0; border-radius: 0; min-width: 0; padding: 0; width: 100%; height: auto; aspect-ratio: 1; }
            #gpp-template-editor .cp-presets button:is(:hover,:focus-visible,[aria-pressed=true]) { outline: 2px solid white; outline-offset: -3px; box-shadow: inset 0 0 0 1px black, inset 0 0 0 4px black; z-index: 1; }
            #gpp-template-editor .cp-dialog { padding: 12px; }
            #gpp-template-editor .ge-status { order: 1; }
            #gpp-template-editor strong { font-size: 16px; font-weight: 650; }
            #gpp-template-editor .ge-brush-grid {
                display: grid; margin: 10px auto; gap: 1px; width: min(100%, 40dvh, 300px); aspect-ratio: 1;
                background: var(--edge); padding: 1px; touch-action: none; user-select: none;
            }
            #gpp-template-editor .ge-brush-grid button { background: var(--soft); height: auto; border: 0; min-width: 0; padding: 0; border-radius: 0; }
            #gpp-template-editor .ge-brush-grid [aria-pressed=true] { background: var(--accent); }
            #gpp-template-editor .ge-brush-grid .ge-origin { box-shadow: inset 0 0 0 2px var(--bad); }
            #gpp-template-editor .ge-primary { background: var(--accent); color: var(--ink); }
            #gpp-template-editor .ge-table { max-height: 52dvh; overflow: auto; margin: 12px 0; }
            #gpp-template-editor table { width: 100%; font-size: 12px; border-collapse: collapse; font-variant-numeric: tabular-nums; }
            #gpp-template-editor :is(td,th) { padding: 6px 3px; text-align: right; border-bottom: 1px solid var(--edge); }
            #gpp-template-editor :is(td,th):first-child { text-align: left; white-space: nowrap; }
            #gpp-template-editor th { background: var(--soft); position: sticky; top: 0; z-index: 1; }
            #gpp-template-editor td i { display: inline-block; width: 13px; height: 13px; vertical-align: middle; margin-right: 5px; border: 1px solid var(--edge); }
            #gpp-template-editor .ge-add { color: var(--good); }
            #gpp-template-editor .ge-remove { color: var(--bad); }
            #gpp-template-editor.ge-previewing { width: 100vw; height: 100dvh; border: 0; border-radius: 0; background: transparent; box-shadow: none; }
            #gpp-template-editor.ge-previewing::backdrop { background: transparent; }
            #gpp-template-editor.ge-previewing > :not(.ge-map) { visibility: hidden; }
            body:has(#gpp-template-editor.ge-previewing) :is(#gpp-modal, #gpc-pmo-preview-modal, #bottomControls) { visibility: hidden !important; }
            #gpp-template-editor .ge-map { position: absolute; inset: 0; overflow: hidden; cursor: grab; touch-action: none; }
            #gpp-template-editor .ge-map canvas { position: absolute; pointer-events: none; max-height: none; }
            #gpp-template-editor .ge-map-bar {
                position: absolute; bottom: 18px; left: 50%; transform: translateX(-50%); width: max-content;
                max-width: 96%; background: var(--panel); box-shadow: 0 4px 24px rgba(0,0,0,.28); border-radius: 12px;
                cursor: default; flex-wrap: wrap; justify-content: center;
            }
            #gpp-template-editor .ge-sidebar { display: contents; }
            #gpp-template-editor .ge-toggle, #gpp-template-editor .ge-cancel { margin-left: auto; }
            @media (min-width: 961px) and (min-height: 541px) {
                #gpp-template-editor {
                    display: grid;
                    grid-template-columns: clamp(330px, 26vw, 440px) minmax(0, 1fr);
                    grid-template-rows: auto auto minmax(0, 1fr) auto;
                }
                #gpp-template-editor .ge-header, #gpp-template-editor .ge-tools { grid-column: 1 / -1; }
                #gpp-template-editor .ge-view { grid-area: 3 / 2; border-bottom: 0; }
                #gpp-template-editor .ge-sidebar {
                    grid-area: 3 / 1 / -1; display: flex; flex-direction: column; min-height: 0;
                    border-top: 1px solid var(--edge); border-right: 1px solid var(--edge);
                    overflow-y: auto;
                }
                #gpp-template-editor .ge-status { grid-area: 4 / 2; justify-content: flex-end; border-top: 1px solid var(--edge); }
                #gpp-template-editor .ge-coords { min-width: 100px; text-align: right; }
                #gpp-template-editor .ge-status .ge-toggle { margin-left: 8px; }
                #gpp-template-editor .cp-dialog { grid-area: 3 / 1 / -1 / 2; inset: 0; width: 100%; max-height: 100%; }
                #gpp-template-editor .ge-colors { padding-block: 10px; }
                #gpp-template-editor .ge-source-controls { flex: 1; }
                #gpp-template-editor .ge-sort { width: 100%; min-width: 0; }
                #gpp-template-editor .ge-search { order: 1; flex-basis: 100%; }
                #gpp-template-editor .ge-swatches { flex: 1 0 80px; max-height: none; }
                #gpp-template-editor .ge-footer { display: grid; grid-template-columns: 1fr 1fr; }
                #gpp-template-editor .ge-footer .ge-cancel { margin-left: 0; }
                #gpp-template-editor .ge-error { grid-column: 1 / -1; overflow-wrap: anywhere; }
                #gpp-template-editor .ge-error:empty { display: none; }
                #gpp-template-editor .ge-stats { text-align: right; }
                #gpp-template-editor .ge-footer button { padding-inline: 6px; }
            }
            @media (max-width: 960px), (max-height: 540px) {
                #gpp-template-editor .ge-row { padding: 6px 8px; gap: 4px; }
                #gpp-template-editor .ge-tools { flex-wrap: nowrap; overflow-x: auto; }
                #gpp-template-editor .ge-tools span, #gpp-template-editor .ge-coords { display: none; }
                #gpp-template-editor .ge-tools button { padding: 0; }
                #gpp-template-editor .ge-status button { padding: 0 5px; }
                #gpp-template-editor .ge-ink span { display: none; }
                #gpp-template-editor .ge-source-controls { gap: 4px; }
                #gpp-template-editor .ge-layers { font-size: 12px; gap: 7px; }
                #gpp-template-editor .ge-swatches { margin: 0 6px 5px; }
                #gpp-template-editor .ge-footer button { padding: 0 9px; }
            }
            @media (max-width: 680px), (max-height: 540px) {
                #gpp-template-editor { width: 100vw; height: 100dvh; border: 0; border-radius: 0; }
            }
            @media (max-width: 680px) {
                #gpp-template-editor .ge-source-controls { width: 100%; justify-content: space-between; }
                #gpp-template-editor .ge-colors { font-size: 12px; }
                #gpp-template-editor .ge-search { flex-basis: 145px; }
                #gpp-template-editor .ge-layers { width: 100%; justify-content: center; padding-block: 3px; }
                #gpp-template-editor .ge-tools { flex-wrap: wrap; justify-content: center; }
                #gpp-template-editor .ge-header strong { white-space: nowrap; }
                #gpp-template-editor .ge-dimensions { font-size: 11px; }
                #gpp-template-editor .ge-background { height: 27px; padding-inline: 1px; }
                #gpp-template-editor .ge-map-bar span { width: 100%; text-align: center; }
                #gpp-template-editor .ge-stats { display: none; }
                #gpp-template-editor .ge-footer { font-size: 12px; }
            }
            @media (max-height: 450px) {
                #gpp-template-editor .ge-swatches { max-height: 72px; }
                #gpp-template-editor .ge-stats { display: none; }
                #gpp-template-editor .ge-source-controls { width: auto; }
                #gpp-template-editor .ge-colors { flex-wrap: nowrap; overflow-x: auto; }
                #gpp-template-editor .ge-search { min-width: 156px; }
                #gpp-template-editor .ge-row { padding-block: 2px; }
            }
        </style>
        <div class="ge-row ge-header">
            <strong id="gpp-editor-title" style="font-size:16px">Edit template</strong>
            <span class="ge-name"></span>
            <button class="ge-undo" aria-label="Undo" title="Undo (Ctrl+Z)">${gppEditorIcon('undo')}</button>
            <button class="ge-redo" aria-label="Redo" title="Redo (Ctrl+Y)">${gppEditorIcon('redo')}</button>
        </div>
        <div class="ge-row ge-tools">
            <div class="ge-layers">
                <label><input type="checkbox" class="ge-original" checked>Original</label>
                <label><input type="checkbox" class="ge-edits" checked>Edits</label>
                <label title="Green for painted, red for erased, white for unchanged"><input type="checkbox" class="ge-mask">Mask</label>
                <select class="ge-background" aria-label="Canvas background" title="Canvas background (view only)">
                    <option value="transparent">Transparent</option>
                    <option value="white">White</option>
                    <option value="black">Black</option>
                </select>
            </div>
        </div>
        <div class="ge-popup" hidden>
            <button class="ge-brushes">Brushes…</button>
            <label><input type="checkbox" class="ge-filled">Fill</label>
        </div>
        <div class="ge-view">
            <div class="ge-sheet">
                <canvas aria-label="Template pixels"></canvas>
                <canvas class="ge-checker" aria-hidden="true"></canvas>
                <canvas class="ge-highlight" aria-hidden="true"></canvas>
            </div>
        </div>
        <div class="ge-row ge-status">
            <span class="ge-dimensions"></span><span class="ge-coords"></span>
            <button class="ge-toggle" title="Show pixel grid at 8× or higher" aria-pressed="true">Grid</button>
            <button class="ge-out" aria-label="Zoom out">−</button>
            <span class="ge-zoom"></span>
            <button class="ge-in" aria-label="Zoom in">+</button>
            <button class="ge-fit">Fit</button>
        </div>
        <div class="ge-sidebar">
        <div class="ge-row ge-colors">
            <div class="ge-ink"><span>Paint</span><button class="ge-picker" aria-haspopup="dialog" aria-label="Choose paint color"></button>
                <output aria-label="Selected paint color"></output>
            </div>
            <div class="ge-search">
                <span aria-hidden="true">#</span>
                <input type="text" aria-label="Search palette by hex" placeholder="Search hex" spellcheck="false" autocomplete="off">
                <button class="ge-use" hidden><i></i><span></span></button>
                <button class="ge-clear-search" aria-label="Clear search" hidden>×</button>
            </div>
            <div class="ge-source-controls">
                <select class="ge-sort" aria-label="Sort palette"></select>
            </div>
        </div>
        <div class="ge-swatches" role="group" aria-label="Palette">
            <details class="ge-section" data-key="image"><summary>Image palette<span class="ge-n"></span></summary>
                <div class="ge-strip"></div><div class="ge-empty" hidden></div></details>
            <details class="ge-section" data-key="owned"><summary>Owned palette<span class="ge-n"></span></summary>
                <div class="ge-strip"></div><div class="ge-empty" hidden></div></details>
            <details class="ge-section" data-key="edits"><summary>New / edited colors<span class="ge-n"></span></summary>
                <div class="ge-strip"></div><div class="ge-empty" hidden></div></details>
        </div>
        <div class="ge-row ge-footer">
            <button class="ge-preview">Canvas preview</button>
            <span class="ge-stats"></span>
            <span class="ge-error" role="alert"></span>
            <button class="ge-cancel">Cancel</button>
            <button class="ge-save">Save changes</button>
        </div>
        </div>`;
    }

    // Six steps per doubling. Small trackpad deltas give finer control.
    const GPP_EDITOR_STEP = 1 / 6;
    function gppEditorWheelStep(event) {
        const units = event.deltaMode === 1 ? 3 : event.deltaMode === 2 ? 1 : 100;
        return -Math.max(-1, Math.min(1, event.deltaY / units)) * GPP_EDITOR_STEP;
    }

    // Once a second finger lands, consume all input until both lift.
    function gppEditorGestures(surface, capture, start, change) {
        const fingers = new Map();
        let navigating = false, distance;
        function handle(e) {
            if (e.pointerType !== 'touch') return;
            const id = e.pointerId;
            if (e.type === 'pointerdown') {
                if (e.target.closest('.ge-map-bar')) return;
                capture.setPointerCapture(id);
                fingers.set(id, e);
                if (fingers.size === 2) navigating = true;
            } else if (!fingers.has(id)) return;
            else if (e.type === 'pointermove') fingers.set(id, e);
            else fingers.delete(id);
            if (!navigating) return;
            e.stopImmediatePropagation();
            if (e.cancelable) e.preventDefault();
            if (!fingers.size) navigating = false;
            if (fingers.size !== 2) return;
            const [a, b] = fingers.values();
            const x = (a.clientX + b.clientX) / 2, y = (a.clientY + b.clientY) / 2;
            const span = Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY));
            if (e.type !== 'pointermove') {
                distance = span;
                start(x, y);
            } else change(x, y, span / distance);
        }
        for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture']) {
            surface.addEventListener(type, handle, true);
        }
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
        // Match the image's intrinsic resolution so the two canvases sample
        // the same cells even at fractional zoom and on high-DPI displays.
        const checker = get('.ge-checker');
        checker.width = width;
        checker.height = height;
        const bg = checker.getContext('2d');
        const tiles = bg.createImageData(width, height);
        const cells = new Uint32Array(tiles.data.buffer);
        const a = gppEditorWord(t2(0xe2e8f0, 0x45475a)), b = gppEditorWord(t2(0xf4f7fb, 0x292a3a));
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) cells[y * width + x] = (x + y) % 2 ? a : b;
        }
        bg.putImageData(tiles, 0, 0);
        draft.render(ctx, 'composite', true);
        const undo = get('.ge-undo'), redo = get('.ge-redo'), save = get('.ge-save');
        const error = get('.ge-error');
        const view = get('.ge-view'), sheet = get('.ge-sheet');
        // The backdrop lives below the pixel canvas and never enters the draft.
        const background = get('.ge-background');
        background.onchange = () => {
            const transparent = background.value === 'transparent';
            checker.style.display = transparent ? '' : 'none';
            sheet.style.backgroundColor = transparent ? '' : background.value;
        };
        const picker = get('.ge-picker'), hex = get('input[type=text]');
        const grid = get('.ge-toggle'), popup = get('.ge-popup');
        const original = get('.ge-original'), edits = get('.ge-edits'), mask = get('.ge-mask');
        const filled = get('.ge-filled');
        let brush = { size: 5, points: [{ x: 0, y: 0 }] };
        let tool, stroke, panel, restorePreview, saving = false, zoom = 1;

        function mode() {
            if (mask.checked) return 'mask';
            return !edits.checked ? 'original' : original.checked ? 'composite' : 'edits';
        }
        function refresh() {
            draft.render(ctx, mode());
            palette.refresh();
            undo.disabled = !draft.canUndo;
            redo.disabled = !draft.canRedo;
            save.disabled = !draft.dirty || saving;
            get('.ge-stats').textContent = draft.changed ? draft.changed.toLocaleString() + ' changed' : '';
        }
        for (const input of [original, edits, mask]) {
            input.onchange = () => {
                if (!edits.checked && !original.checked) (input === edits ? original : edits).checked = true;
                original.disabled = edits.disabled = mask.checked;
                draft.render(ctx, mode(), true);
                error.textContent = '';
                canvas.style.cursor = tool === 'pan' || mode() === 'original' ? 'grab' : 'crosshair';
            };
        }

        function dismiss() {
            if (!panel) return;
            panel.close();
            panel.remove();
            panel = null;
        }
        function openPanel(name, setup) {
            if (panel || stroke || saving) return;
            panel = document.createElement('dialog');
            panel.className = 'ge-sub';
            panel.setAttribute('aria-label', name);
            dialog.appendChild(panel);
            setup(panel);
            panel.oncancel = e => { e.preventDefault(); dismiss(); };
            panel.onclick = event => {
                if (event.target !== panel) return;
                const rect = panel.getBoundingClientRect();
                if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dismiss();
            };
            if (panel.classList.contains('cp-dialog')) panel.show();
            else panel.showModal();
        }

        function endPreview() {
            const restore = restorePreview;
            restorePreview = null;
            restore?.();
        }
        get('.ge-preview').onclick = () => {
            if (saving || stroke || restorePreview) return;
            try { restorePreview = gppEditorMapPreview(dialog, template, draft.image, endPreview); }
            catch (err) { error.textContent = err.message; }
        };

        function hideOptions() {
            popup.hidden = true;
            for (const arrow of dialog.querySelectorAll('.ge-more')) arrow.setAttribute('aria-expanded', 'false');
        }
        dialog.addEventListener('pointerdown', e => {
            if (!popup.hidden && !e.target.closest('.ge-popup, .ge-more')) hideOptions();
        });
        function selectTool(key) {
            tool = key;
            hideOptions();
            for (const btn of tools) {
                btn.setAttribute('aria-pressed', String(btn.dataset.tool === key));
                btn.classList.toggle('ge-split', btn.dataset.tool === key && (key === 'pencil' || key === 'rectangle'));
            }
            for (const btn of dialog.querySelectorAll('.ge-more')) btn.hidden = btn.dataset.for !== key;
            canvas.style.cursor = key === 'pan' || mode() === 'original' ? 'grab' : 'crosshair';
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
            const layers = get('.ge-layers');
            layers.before(btn);
            if (key === 'pencil' || key === 'rectangle') {
                const arrow = document.createElement('button');
                arrow.className = 'ge-more';
                arrow.dataset.for = key;
                arrow.setAttribute('aria-label', label + ' options');
                arrow.textContent = '▾';
                arrow.onclick = () => {
                    if (!popup.hidden) return hideOptions();
                    get('.ge-brushes').hidden = key !== 'pencil';
                    filled.parentNode.hidden = key !== 'rectangle';
                    popup.hidden = false;
                    arrow.setAttribute('aria-expanded', 'true');
                    const rect = arrow.getBoundingClientRect(), box = dialog.getBoundingClientRect();
                    popup.style.top = rect.bottom - box.top + 3 + 'px';
                    popup.style.left = Math.min(rect.left - box.left, box.width - popup.offsetWidth - 6) + 'px';
                };
                layers.before(arrow);
            }
            return btn;
        });
        get('.ge-brushes').onclick = () => {
            hideOptions();
            openPanel('Brushes', el => gppEditorBrushes(el, brush, next => { brush = next; }, dismiss));
        };
        selectTool('pan');

        const overlay = get('.ge-highlight');
        let highlightImage, highlightWords;
        function highlight(rgb) {
            if (rgb === null) {
                overlay.style.opacity = '0';
                return;
            }
            if (!highlightImage) {
                overlay.width = width;
                overlay.height = height;
                highlightImage = new ImageData(width, height);
                highlightWords = new Uint32Array(highlightImage.data.buffer);
            }
            draft.highlight(highlightWords, rgb, mode());
            overlay.getContext('2d').putImageData(highlightImage, 0, 0);
            overlay.style.opacity = '1';
        }
        const palette = gppEditorPalette(get, core, draft, choose, highlight);
        function choose(rgb) {
            const color = core.packedToHex(rgb);
            picker.value = color.toLowerCase();
            picker.style.background = color;
            get('.ge-ink output').textContent = color;
            palette.select(rgb);
            if (tool === 'picker' || tool === 'eraser') selectTool('pencil');
        }
        choose(template.palette[0] ?? 0);
        picker.onclick = () => {
            if (panel) return dismiss();
            openPanel('Choose paint color', el =>
                gppEditorColorPanel(el, picker.value, value => choose(core.hexToPacked(value)), dismiss));
        };
        dialog.addEventListener('pointerdown', event => {
            if (!panel?.classList.contains('cp-dialog') || panel.contains(event.target) || picker.contains(event.target)) return;
            dismiss();
            if (view.contains(event.target)) event.stopPropagation();
        }, true);

        let fitting = true;
        function scale(next, clientX, clientY, anchor) {
            if (stroke) return;
            fitting = false;
            const bounds = view.getBoundingClientRect();
            const old = sheet.getBoundingClientRect();
            const x = clientX ?? bounds.left + view.clientWidth / 2;
            const y = clientY ?? bounds.top + view.clientHeight / 2;
            const px = anchor?.px ?? (x - old.left) / zoom, py = anchor?.py ?? (y - old.top) / zoom;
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
            if (stroke || !view.clientHeight || !view.clientWidth) return;
            const ratio = Math.min((view.clientWidth - 16) / width, (view.clientHeight - 16) / height);
            scale(ratio);
            fitting = true;
        }
        const viewResize = new ResizeObserver(() => {
            if (fitting && !restorePreview) fit();
        });
        get('.ge-in').onclick = () => scale(zoom * 2 ** GPP_EDITOR_STEP);
        get('.ge-out').onclick = () => scale(zoom / 2 ** GPP_EDITOR_STEP);
        get('.ge-fit').onclick = fit;
        grid.onclick = () => {
            grid.setAttribute('aria-pressed', String(grid.getAttribute('aria-pressed') !== 'true'));
            sheet.classList.toggle('ge-grid', zoom >= 8 && grid.getAttribute('aria-pressed') === 'true');
        };
        view.addEventListener('wheel', event => {
            event.preventDefault();
            event.stopPropagation();
            scale(zoom * 2 ** gppEditorWheelStep(event), event.clientX, event.clientY);
        }, { passive: false });

        // Keep hover separate from the draft. Brush offsets use positive Y upwards.
        const footprint = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        const stamp = document.createElementNS(footprint.namespaceURI, 'path');
        footprint.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
        footprint.setAttribute('preserveAspectRatio', 'none');
        footprint.setAttribute('aria-hidden', 'true');
        footprint.classList.add('ge-footprint');
        footprint.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:hidden;display:none';
        stamp.setAttribute('vector-effect', 'non-scaling-stroke');
        stamp.setAttribute('stroke-width', '1');
        stamp.setAttribute('shape-rendering', 'crispEdges');
        footprint.appendChild(stamp);
        sheet.appendChild(footprint);
        let shownBrush;
        let hoverPointer = null;
        function clearStamp() {
            hoverPointer = null;
            footprint.style.display = 'none';
        }
        function previewStamp(event, p) {
            if (event.target !== canvas || event.pointerType === 'touch' || event.buttons || stroke ||
                    tool !== 'pencil' || mode() === 'original' || saving || panel) return clearStamp();
            hoverPointer = event;
            if (shownBrush !== brush) {
                stamp.setAttribute('d', brush.points.map(({ x, y }) => 'M' + x + ' ' + (-y) + 'h1v1h-1z').join(''));
                shownBrush = brush;
            }
            stamp.setAttribute('transform', 'translate(' + p.x + ' ' + p.y + ')');
            stamp.setAttribute('fill', picker.value);
            const rgb = parseInt(picker.value.slice(1), 16);
            const light = (rgb >> 16) * 299 + ((rgb >> 8) & 255) * 587 + (rgb & 255) * 114 > 128000;
            stamp.setAttribute('stroke', zoom < 5 ? 'none' : light ? 'rgba(0,0,0,.6)' : 'rgba(255,255,255,.75)');
            footprint.style.display = 'block';
        }
        canvas.onpointerleave = clearStamp;
        view.addEventListener('pointerdown', clearStamp, true);
        function refreshStamp() {
            if (!hoverPointer) return;
            const { clientX, clientY } = hoverPointer;
            if (document.elementFromPoint(clientX, clientY) !== canvas) return clearStamp();
            move(hoverPointer);
        }
        view.addEventListener('wheel', refreshStamp);
        view.addEventListener('scroll', refreshStamp);

        function point(event) {
            const rect = canvas.getBoundingClientRect();
            const x = Math.floor((event.clientX - rect.left) * width / rect.width);
            const y = Math.floor((event.clientY - rect.top) * height / rect.height);
            return { x: Math.max(0, Math.min(width - 1, x)), y: Math.max(0, Math.min(height - 1, y)) };
        }

        function move(event) {
            const p = point(event);
            get('.ge-coords').textContent = 'X ' + p.x + '  Y ' + p.y;
            if (!stroke) return previewStamp(event, p);
            if (stroke.id !== event.pointerId) return;
            const { key, start, last, color } = stroke;
            if (key === 'fill' || key === 'picker') return;
            if (key === 'pan') {
                view.scrollLeft = stroke.left + stroke.x - event.clientX;
                view.scrollTop = stroke.top + stroke.y - event.clientY;
                return;
            }
            const shape = key === 'line' || key === 'rectangle';
            if (shape) draft.revert();
            draft.draw(key, shape ? start : last, p, brush.points, color, filled.checked);
            stroke.last = p;
            draft.render(ctx, mode());
        }

        let anchor;
        gppEditorGestures(view, canvas, (x, y) => {
            if (stroke) {
                stroke = null;
                draft.revert();
                refresh();
            }
            const rect = canvas.getBoundingClientRect();
            anchor = { px: (x - rect.left) / zoom, py: (y - rect.top) / zoom, zoom };
        }, (x, y, ratio) => scale(anchor.zoom * ratio, x, y, anchor));
        view.oncontextmenu = event => event.preventDefault();
        view.onpointerdown = event => {
            if (saving || stroke || ![0, 1, 2].includes(event.button)) return;
            if (event.target !== canvas && event.button === 0 && tool !== 'pan') return;
            event.preventDefault();
            error.textContent = '';
            const p = point(event);
            const key = event.button !== 0 || mode() === 'original' ? 'pan' : tool;
            const color = key === 'eraser' ? 0 : draft.register(core.hexToPacked(picker.value));
            canvas.setPointerCapture(event.pointerId);
            stroke = {
                id: event.pointerId, key, color, start: p, last: p,
                left: view.scrollLeft, top: view.scrollTop, x: event.clientX, y: event.clientY,
            };
            move(event);
        };
        view.onpointermove = move;
        view.onpointerup = event => {
            if (stroke?.id !== event.pointerId) return;
            // Defer single-tap tools until the gesture is known.
            const { key, start, color } = stroke;
            if (key === 'picker') {
                const i = 4 * (start.y * width + start.x);
                if (!draft.rgba[i + 3]) selectTool('eraser');
                else choose(core.packRgb(draft.rgba[i], draft.rgba[i + 1], draft.rgba[i + 2]));
            } else if (key === 'fill') draft.fill(start.x, start.y, color);
            else move(event);
            stroke = null;
            draft.finish();
            refresh();
        };
        view.onpointercancel = view.onlostpointercapture = event => {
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
            viewResize.disconnect();
            palette.disconnect();
            dialog.close();
            dialog.remove();
        }
        function cancel() {
            if (panel) return dismiss();
            if (restorePreview) return endPreview();
            if (!popup.hidden) return hideOptions();
            if (!saving && (!draft.dirty || window.confirm('Discard your unsaved template changes?'))) close();
        }
        function handleKey(event) {
            // Keep Ghost++ placement shortcuts and the underlying info modal inert.
            event.stopPropagation();
            const key = event.key.toLowerCase();
            if (panel && event.target instanceof Element && event.target.closest('.cp-dialog')) {
                if (key === 'enter' && event.target.matches('.cp-fields input') && !event.isComposing) {
                    event.preventDefault();
                    panel.querySelector('.cp-ok')?.click();
                    return;
                }
                if (event.target.closest('.cp-presets') && key.startsWith('arrow')) {
                    event.preventDefault();
                    const buttons = Array.from(panel.querySelectorAll('.cp-presets button'));
                    const step = key === 'arrowup' ? -16 : key === 'arrowdown' ? 16 : key === 'arrowleft' ? -1 : 1;
                    buttons[buttons.indexOf(event.target) + step]?.focus();
                    return;
                }
            }
            if (event.target === hex && key === 'enter' && !event.isComposing) {
                event.preventDefault();
                palette.useSearch();
            } else if (key === 'escape') {
                event.preventDefault();
                cancel();
            } else if (!panel && !restorePreview && (event.ctrlKey || event.metaKey) && event.target !== hex && (key === 'z' || key === 'y')) {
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
        save.onclick = () => {
            if (!draft.dirty) return;
            openPanel('Review changes', el => gppEditorReview(el, draft, template, core, commit, dismiss));
        };
        async function commit() {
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
        }

        document.body.appendChild(dialog);
        dialog.showModal();
        refresh();
        palette.refresh(); // reflow when the first pass introduces a scrollbar
        window.addEventListener('keydown', handleKey, true);
        fit();
        viewResize.observe(view);
    }
