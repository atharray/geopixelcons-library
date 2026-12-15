// Runs inside the Ghost++ fixture with its real canvas and IndexedDB stores.
export async function checkTemplateEditor() {
    const check = (ok, message) => { if (!ok) throw new Error(message); };
    const core = gppCreateCore();
    const oldFocus = gppState.focusedTemplateId;
    const confirm = window.confirm;
    const q = selector => document.querySelector(selector);
    const editor = () => q('#gpp-template-editor');
    const control = selector => editor().querySelector(selector);
    const frame = '.gpp-lib-current-canvas-wrap ';
    const preview = '#gpc-pmo-preview-modal .gpc-preview-modal-box ';
    const src = document.createElement('canvas');
    src.width = 9; src.height = 5;
    const ctx = src.getContext('2d');
    ctx.fillStyle = '#abc123';
    ctx.fillRect(0, 0, 9, 5);
    ctx.fillStyle = '#703080';
    ctx.fillRect(4, 0, 1, 5);
    const file = new File([await new Promise(resolve => src.toBlob(resolve))], 'editor.png', { type: 'image/png' });
    const original = await gppState.ingestImageFile(file);
    const id = original.id;
    original.position = { gridX: -30, gridY: 40 };
    original.lastPaintLayer = 'Christmas';
    original.opacity = 0.81;
    core.maskSet(original.mask, original.palette.indexOf(0xabc123), false);
    await gppState.persistTemplateState(original);
    function stroke(tool, x, y, endX = x, endY = y, button = 0) {
        control('[data-tool="' + tool + '"]').click();
        const canvas = control('canvas');
        const rect = canvas.getBoundingClientRect();
        // Synthetic pointer events have no browser-owned pointer to capture.
        canvas.setPointerCapture = () => {};
        function send(type, col, row) {
            canvas.dispatchEvent(new PointerEvent(type, {
                bubbles: true, pointerId: 4, pointerType: button ? 'mouse' : 'touch', button,
                clientX: rect.left + (col + 0.5) * rect.width / 9,
                clientY: rect.top + (row + 0.5) * rect.height / 5,
            }));
        }
        send('pointerdown', x, y);
        send('pointermove', endX, endY);
        send('pointerup', endX, endY);
    }
    // Type into the palette search (the # is implied) and press Enter.
    function color(value) {
        const input = control('.ge-search input');
        input.value = value;
        input.dispatchEvent(new Event('input'));
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    }
    const paint = () => control('.ge-ink output').textContent;
    const section = key => control('.ge-section[data-key="' + key + '"]');
    // Grids draw only visible rows, so bring the section into view first.
    function swatch(rgb, key = 'image') {
        const view = control('.ge-swatches');
        view.scrollTop += section(key).getBoundingClientRect().top - view.getBoundingClientRect().top;
        view.dispatchEvent(new Event('scroll'));
        return section(key).querySelector('[data-rgb="' + rgb + '"]');
    }
    function expand(key, open) {
        section(key).open = open;
        section(key).dispatchEvent(new Event('toggle'));
    }
    function pixel(canvas, x, y) {
        const [r, g, b, a] = canvas.getContext('2d').getImageData(x, y, 1, 1).data;
        return a ? core.packRgb(r, g, b) : null;
    }
    try {
        gppRequestUiRefresh();
        const edit = q(frame + '.gpp-edit-template');
        check(edit && edit.title === 'Edit template', 'Missing Ghost++ pencil');
        edit.click();
        check(editor()?.open && !q('#gpp-lib-fullview-overlay'), 'Editor did not open independently');
        const bounds = editor().getBoundingClientRect();
        check(bounds.width >= innerWidth - 25 && bounds.height >= innerHeight - 25
            && bounds.left >= 0 && bounds.top >= 0 && bounds.right <= innerWidth + 1 && bounds.bottom <= innerHeight + 1,
            'Editor should fill the available viewport without clipping');
        check(control('canvas').getBoundingClientRect().height > 0, 'Editor canvas collapsed');
        const surface = control('.ge-view').getBoundingClientRect();
        const side = matchMedia('(min-width: 961px) and (min-height: 541px)').matches;
        const status = control('.ge-status').getBoundingClientRect();
        check(status.top >= surface.bottom - 1 && Math.abs(status.right - bounds.right) <= 2
            && Math.abs(status.bottom - bounds.bottom) <= 2, 'Zoom controls should sit at bottom right');
        for (const selector of ['.ge-colors', '.ge-swatches', '.ge-footer']) {
            const rect = control(selector).getBoundingClientRect();
            check(side ? rect.right <= surface.left + 1 : rect.top >= surface.bottom - 1,
                selector + ' overlaps the editor surface');
        }
        const canvas = control('canvas');
        check(control('[data-tool=pan]').getAttribute('aria-pressed') === 'true' && canvas.style.cursor === 'grab', 'Editor must open in Pan mode');
        const originalPixels = canvas.toDataURL();
        const bg = control('.ge-background');
        check(bg.value === 'transparent', 'Default background should be checkered');
        for (const value of ['white', 'black', 'transparent']) {
            bg.value = value;
            bg.dispatchEvent(new Event('change'));
            const checkerVisible = getComputedStyle(control('.ge-checker')).display !== 'none';
            check(checkerVisible === (value === 'transparent'), 'Wrong checker visibility for ' + value);
            if (!checkerVisible) check(control('.ge-sheet').style.backgroundColor === value, 'Missing solid backdrop');
            check(canvas.toDataURL() === originalPixels && control('.ge-save').disabled && control('.ge-undo').disabled,
                'Background changed template pixels or history');
        }
        const zoom = () => Number.parseFloat(control('.ge-zoom').textContent);
        control('.ge-out').click();
        const before = zoom();
        control('.ge-in').click();
        check(zoom() > before && zoom() < before * 1.2, 'Zoom step too coarse');
        canvas.setPointerCapture = () => {};
        function touch(type, id, x) {
            const rect = control('.ge-view').getBoundingClientRect();
            canvas.dispatchEvent(new PointerEvent('pointer' + type, {
                pointerId: id, pointerType: 'touch', bubbles: true,
                clientX: rect.left + rect.width / 2 + x, clientY: rect.top + rect.height / 2,
            }));
        }
        control('[data-tool="eraser"]').click();
        const startZoom = zoom();
        touch('down', 11, -20);
        touch('down', 12, 20);
        touch('move', 11, -10);
        touch('move', 12, 10);
        check(Math.abs(zoom() - startZoom / 2) <= 1, 'Pinch did not scale continuously');
        touch('up', 12, 10);
        touch('move', 11, 20);
        touch('up', 11, 20);
        check(control('.ge-undo').disabled && pixel(canvas, 4, 2) === 0x703080, 'Pinch modified the draft');
        control('.ge-fit').click();
        control('[data-tool="pencil"]').click();
        const search = control('.ge-search input');
        const initialPaint = paint();
        control('.ge-picker').click();
        const pickerPanel = control('.cp-dialog');
        check(!pickerPanel.matches(':modal') && (!side || pickerPanel.getBoundingClientRect().right <= surface.left + 1),
            'Paint picker should open on the left without a backdrop');
        const presetButtons = [...editor().querySelectorAll('.cp-presets button')];
        check(new Set(presetButtons.map(btn => btn.title)).size === 256, 'Windows 95 preset count');
        const hexColor = control('.cp-hex input');
        const red = control('.cp-fields [aria-label="R"]');
        const enter = (input, value) => { input.value = value; input.dispatchEvent(new Event('input')); };
        presetButtons[255].click();
        check(hexColor.value === 'FFFFFF' && red.value === '255', 'Preset did not sync RGB and hex');
        enter(hexColor, '#2a3faa');
        check(red.value === '42' && hexColor.value === '2A3FAA', 'Hex paste did not update RGB');
        enter(red, '256');
        check(control('.cp-ok').disabled, 'Invalid RGB allowed');
        enter(red, '0');
        check(hexColor.value === '003FAA' && !control('.cp-ok').disabled, 'RGB edit did not update hex');
        control('.cp-cancel').click();
        check(paint() === initialPaint && !control('.cp-dialog'), 'Picker cancel changed paint');
        control('.ge-picker').click();
        enter(control('.cp-hex input'), 'abc123');
        control('.cp-ok').click();
        check(paint() === '#ABC123' && control('.ge-undo').disabled, 'Choosing paint modified the draft');
        control('.ge-picker').click();
        enter(control('.cp-hex input'), initialPaint);
        control('.cp-ok').click();
        search.value = '#ab c1';
        search.dispatchEvent(new Event('input'));
        expand('image', true);
        check(search.value === 'AB C1' && section('image').querySelector('.ge-strip').firstChild.dataset.rgb === String(0xabc123)
            && swatch(0xabc123).classList.contains('ge-hit') && control('.ge-use').hidden, 'Search strips # and bubbles hits');
        search.value = 'e35132';
        search.dispatchEvent(new Event('input'));
        check(!control('.ge-use').hidden && control('.ge-use').textContent.includes('New'), 'New color indicator');
        check(paint() === initialPaint, 'Typing changed the paint color before selection');
        search.value = 'abc123';
        search.dispatchEvent(new Event('input'));
        check(control('.ge-use').textContent.includes('Use'), 'Existing color marked new');
        control('.ge-sort').value = 'leastUsed';
        control('.ge-sort').dispatchEvent(new Event('change'));
        control('.ge-clear-search').click();
        check(!search.value && section('image').querySelector('.ge-strip').firstChild.dataset.rgb === String(0x703080), 'Least used sort');
        control('.ge-sort').value = 'default';
        control('.ge-sort').dispatchEvent(new Event('change'));
        expand('owned', true);
        check(swatch(0xff0000, 'owned') && !swatch(0x703080, 'owned') && !swatch(0xff0000), 'Owned colors palette');
        expand('owned', false);
        check(!swatch(0xff0000, 'owned'), 'Collapsed section still drew swatches');
        expand('edits', true);
        check(!section('edits').querySelector('.ge-empty').hidden, 'Edits section should start empty');
        swatch(0x703080).dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
        swatch(0x703080).dispatchEvent(new MouseEvent('mouseenter', { clientX: 50, clientY: 50 }));
        const tip = editor().querySelector('#gpp-palette-tooltip');
        check(tip && tip.style.display === 'block' && tip.textContent.includes('5 px'), 'Palette hover tooltip');
        const overlayAt = (x, y) => control('.ge-highlight').getContext('2d').getImageData(x, y, 1, 1).data.join(',');
        check(control('.ge-highlight').style.opacity === '1' && overlayAt(4, 2) === '0,255,255,160'
            && overlayAt(0, 0) === '0,0,0,120', 'Image hover should match Pixelator RGBA');
        check(pixel(canvas, 4, 2) === 0x703080 && paint() === initialPaint && control('.ge-undo').disabled,
            'Hover modified the image, paint selection or history');
        swatch(0x703080).dispatchEvent(new MouseEvent('mouseleave'));
        check(tip.style.display === 'none' && control('.ge-highlight').style.opacity === '0', 'Hover stayed open');
        // The same color can be in Image, Owned and Edits. Searching from
        // Owned should not expand a deliberately collapsed Image section.
        expand('owned', true);
        swatch(0xff0000, 'owned').click();
        stroke('pencil', 0, 0);
        swatch(0xff0000, 'owned').dispatchEvent(new MouseEvent('mouseenter'));
        check(overlayAt(0, 0) === '0,255,255,160' && overlayAt(4, 2) === '0,0,0,120', 'Owned hover missed draft');
        control('.ge-swatches').dispatchEvent(new Event('scroll'));
        check(control('.ge-highlight').style.opacity === '0', 'Scroll left stale highlight');
        expand('image', false);
        search.value = '#ff0000';
        search.dispatchEvent(new Event('input'));
        check(!section('image').open && swatch(0xff0000, 'owned').classList.contains('ge-hit'),
            'Search reopened a hidden palette despite an open match');
        expand('image', true);
        expand('owned', false);
        control('.ge-undo').click();
        check(control('.ge-use').textContent.includes('New'), 'Undo left a stale canvas color in search');
        color('#e35132');
        check(paint() === '#E35132', 'Search did not set paint color');
        stroke('rectangle', 0, 0, 4, 4);
        check(pixel(control('canvas'), 0, 3) === 0xe35132 && pixel(control('canvas'), 1, 1) === 0xabc123, 'Rectangle outline');
        control('[data-for="rectangle"]').click();
        check(!control('.ge-filled').checked && !control('.ge-popup').hidden, 'Fill should default off');
        control('.ge-filled').click();
        stroke('rectangle', 4, 4, 0, 0);
        check(pixel(control('canvas'), 2, 2) === 0xe35132, 'Reverse filled rectangle');
        control('.ge-undo').click();
        stroke('picker', 0, 3);
        check(paint() === '#E35132', 'Eyedropper');
        stroke('line', 0, 0, 4, 4);
        check(pixel(control('canvas'), 2, 2) === 0xe35132, 'Line interpolation');
        control('[data-tool="pencil"]').click();
        control('[data-for="pencil"]').click();
        control('.ge-brushes').click();
        control('.ge-clear').click();
        control('[data-point="1,1"]').click();
        control('.ge-store').click();
        control('.ge-reset').click();
        control('.ge-load').click();
        control('.ge-apply').click();
        const area = canvas.getBoundingClientRect();
        const hover = (x, y, pointerType) => canvas.dispatchEvent(new PointerEvent('pointermove', {
            bubbles: true, pointerType, clientX: area.left + area.width * (x + 0.5) / 9,
            clientY: area.top + area.height * (y + 0.5) / 5,
        }));
        const previewPath = control('.ge-footprint path');
        const beforeHover = canvas.toDataURL();
        hover(6, 2, 'mouse');
        check(previewPath.parentNode.style.display === 'block' && previewPath.getAttribute('transform') === 'translate(6 2)'
            && previewPath.getAttribute('d').includes('M1 -1h1v1h-1z') && previewPath.getAttribute('fill') === '#e35132'
            && canvas.toDataURL() === beforeHover, 'Pencil hover must preview the brush without painting');
        hover(4, 2, 'mouse');
        canvas.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 100,
            clientX: area.left + area.width / 2, clientY: area.top + area.height / 2 }));
        check(previewPath.parentNode.style.display === 'block' && previewPath.getAttribute('transform') === 'translate(4 2)'
            && canvas.toDataURL() === beforeHover, 'Wheel zoom lost the stationary brush preview or painted');
        canvas.dispatchEvent(new PointerEvent('pointerleave'));
        check(previewPath.parentNode.style.display === 'none', 'Brush preview survived pointer leave');
        hover(6, 2, 'touch');
        check(previewPath.parentNode.style.display === 'none', 'Touch left a brush preview');
        stroke('pencil', 6, 2);
        check(pixel(control('canvas'), 7, 1) === 0xe35132 && pixel(control('canvas'), 6, 2) === 0xabc123, 'Brush offset or preset');
        stroke('pencil', 6, 2, 3, 2, 2);
        check(pixel(control('canvas'), 6, 2) === 0xabc123, 'Right drag modified the image');
        window.confirm = () => false;
        control('.ge-cancel').click();
        check(editor()?.open, 'Discard declined');
        window.confirm = () => true;
        control('.ge-cancel').click();
        check(!editor() && original.sourceBlob === file && original.palette.length === 2, 'Cancel changed template');
        check(tip.parentNode === document.body && tip.style.display === 'none', 'Tooltip retained the closed editor');

        const shortcut = q('.gpc-pmo-preview-frame .gpp-edit-template');
        check(shortcut && shortcut.title === 'Edit template', 'Missing bottom controls pencil');
        shortcut.click();
        check(editor()?.open && !q(preview.trim()), 'Shortcut should bypass the larger preview');
        control('.ge-cancel').click();
        q('.gpc-pmo-preview-frame .gpc-pmo-preview-info-btn').click();
        q(preview + '.gpp-edit-template').click();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        check(!editor() && q(preview.trim()), 'Escape closed the parent preview');
        q(preview + '.gpp-edit-template').click();
        color('#0055fa');
        stroke('fill', 0, 0);
        check(pixel(control('canvas'), 3, 4) === 0x0055fa && pixel(control('canvas'), 5, 0) === 0xabc123, 'Fill crossed boundary');
        stroke('eraser', 1, 1, 1, 4);
        control('.ge-background').value = 'white';
        control('.ge-background').dispatchEvent(new Event('change'));
        control('.ge-undo').click();
        check(pixel(control('canvas'), 1, 3) === 0x0055fa, 'Undo stroke');
        control('.ge-redo').click();
        check(pixel(control('canvas'), 1, 3) === null, 'Redo erase');
        swatch(0x0055fa, 'edits').dispatchEvent(new MouseEvent('mouseenter'));
        check(overlayAt(0, 0) === '0,255,255,160' && overlayAt(1, 3) === '0,0,0,0', 'Edits hover shaded transparency');
        swatch(0x0055fa, 'edits').dispatchEvent(new MouseEvent('mouseleave'));
        color('#ee6956');
        stroke('pencil', 0, 0, 3, 0);
        check(pixel(control('canvas'), 2, 0) === 0xee6956, 'Pencil left gaps');
        check(swatch(0xee6956).getAttribute('aria-label').includes('4 pixels'), 'New color count');
        check(swatch(0xabc123).getAttribute('aria-label').includes('20 pixels'), 'Old color count');
        // The edit layer lists every painted color, including existing ones.
        check(swatch(0xee6956, 'edits').getAttribute('aria-label').includes('4 pixels painted')
            && swatch(0x0055fa, 'edits') && !swatch(0xabc123, 'edits') && !swatch(0x703080, 'edits'), 'Edits section colors');
        color('#703080');
        stroke('pencil', 8, 4);
        check(swatch(0x703080, 'edits')?.getAttribute('aria-label').includes('1 pixel painted'), 'Existing color missing from edits');
        control('.ge-undo').click();
        check(!swatch(0x703080, 'edits'), 'Undo left color in edits');
        control('.ge-original').click();
        check(pixel(control('canvas'), 7, 1) === null && pixel(control('canvas'), 0, 0) === 0xee6956, 'Edits only');
        control('.ge-edits').click();
        check(pixel(control('canvas'), 1, 3) === 0xabc123, 'Hiding edits did not reverse erase');
        control('.ge-edits').click();
        control('.ge-mask').click();
        check(pixel(control('canvas'), 2, 0) === 0x00ff00 && pixel(control('canvas'), 1, 3) === 0xff0000
            && pixel(control('canvas'), 7, 1) === 0xffffff, 'Edit mask');
        control('.ge-preview').click();
        const mapLayer = control('.ge-map');
        check(mapLayer && pixel(mapLayer.querySelector('canvas'), 2, 0) === 0xee6956, 'Map preview must use composite');
        mapLayer.setPointerCapture = () => {};
        const left = mapLayer.querySelector('canvas').style.left;
        mapLayer.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 3, clientX: 100, clientY: 100 }));
        mapLayer.dispatchEvent(new PointerEvent('pointermove', { pointerId: 3, clientX: 200, clientY: 100 }));
        check(mapLayer.querySelector('canvas').style.left !== left && original.position.gridX === -30, 'Preview drag leaked into placement');
        control('.ge-return').click();
        check(!control('.ge-map') && !gppEditorPreviewId && control('.ge-mask').checked, 'Return to draft');
        control('.ge-save').click();
        const review = control('.ge-sub');
        check(review.open && original.sourceBlob === file && review.textContent.includes('2 → 4'), 'Save skipped review or wrong totals');
        const reviewRow = hex => [...review.querySelectorAll('tbody tr')].find(tr => tr.cells[0].textContent === hex);
        check(reviewRow('#ABC123').cells[2].textContent === '−20' && reviewRow('#EE6956').cells[3].textContent === '+4', 'Review counts');
        control('.ge-back').click();
        check(!control('.ge-sub') && original.sourceBlob === file, 'Back should keep editing');
        control('.ge-save').click();
        control('.ge-confirm').click();
        await waitFor(() => !editor() || control('.ge-error').textContent);
        check(!editor(), 'Save failed: ' + editor()?.querySelector('.ge-error').textContent);
        for (const selector of [frame, preview, '.gpc-pmo-preview-frame ']) {
            check(pixel(q(selector + 'canvas'), 2, 0) === 0xee6956, 'Stale preview in ' + selector);
        }
        check(q('#gpc-preview-modal-colors-textarea').value.includes('#EE6956'), 'Preview palette stale');
        gppPreviewModalClose();
        const items = await gppState.reloadLibrary();
        const saved = items.find(t => t.id === id);
        check(saved && gppState.focusedTemplateId === id && saved.width === 9 && saved.height === 5, 'Identity or dimensions lost');
        check(saved.position.gridX === -30 && saved.lastPaintLayer === 'Christmas' && saved.opacity === 0.81, 'Placement or state lost');
        check(saved.opaquePixelCount === 41 && saved.indices[28] === core.emptyValue(saved.indexType), 'Transparency did not persist');
        check(saved.palette[saved.indices[2]] === 0xee6956 && saved.counts[saved.indices[2]] === 4, 'Wrong color or totals');
        const disabled = saved.palette.indexOf(0xabc123);
        check(disabled > 0 && !core.maskHas(saved.mask, disabled)
            && core.maskHas(saved.mask, saved.palette.indexOf(0x703080))
            && core.maskHas(saved.mask, saved.palette.indexOf(0x0055fa)), 'Disabled color did not follow its RGB');
        // An edit that matches another history entry must never absorb it.
        ctx.fillStyle = '#315273';
        ctx.fillRect(0, 0, 9, 5);
        const otherBlob = await new Promise(resolve => src.toBlob(resolve));
        const other = await gppLegacyAddImage(otherBlob, 'other', false);
        try {
            let refused = false;
            try {
                await gppEditorSave(saved, ctx.getImageData(0, 0, 9, 5).data, core);
            } catch (err) {
                refused = err.message.includes('already has these pixels');
            }
            const rows = await gppLegacyListImages();
            check(refused && rows.find(r => r.id === other.id)?.name === 'other'
                && rows.find(r => r.id === saved.legacySourceId)?.name === 'editor'
                && saved.palette[saved.indices[2]] === 0xee6956, 'Duplicate edit damaged an entry');
        } finally {
            await gppLegacyDeleteImage(other.id);
        }
        return 'Both pencils, fills, brushes, layers, mask, draggable preview, color review, cancel and reload';
    } finally {
        window.confirm = confirm;
        if (editor()) {
            window.confirm = () => true;
            control('.ge-return')?.click();
            control('.ge-back')?.click();
            control('.ge-cancel').click();
            window.confirm = confirm;
        }
        gppPreviewModalClose();
        await gppState.deleteTemplate(gppState.templates.find(t => t.id === id) || original);
        await gppState.focusTemplate(oldFocus);
        gppRequestUiRefresh();
    }
}
