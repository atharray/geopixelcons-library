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
    function stroke(tool, x, y, endX = x, endY = y) {
        control('[data-tool="' + tool + '"]').click();
        const canvas = control('canvas');
        const rect = canvas.getBoundingClientRect();
        // Synthetic pointer events have no browser-owned pointer to capture.
        canvas.setPointerCapture = () => {};
        function send(type, col, row) {
            canvas.dispatchEvent(new PointerEvent(type, {
                bubbles: true, pointerId: 4, pointerType: 'touch',
                clientX: rect.left + (col + 0.5) * rect.width / 9,
                clientY: rect.top + (row + 0.5) * rect.height / 5,
            }));
        }
        send('pointerdown', x, y);
        send('pointermove', endX, endY);
        send('pointerup', endX, endY);
    }
    function color(value) {
        const input = control('input[type=text]');
        input.value = value;
        input.dispatchEvent(new Event('change'));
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
        check(control('canvas').getBoundingClientRect().height > 0, 'Editor canvas collapsed');
        control('.ge-in').click();
        color('#e35132');
        stroke('rectangle', 0, 0, 4, 4);
        check(pixel(control('canvas'), 0, 3) === 0xe35132 && pixel(control('canvas'), 1, 1) === 0xabc123, 'Rectangle outline');
        stroke('picker', 0, 3);
        check(control('input[type=text]').value === '#E35132', 'Eyedropper');
        stroke('line', 0, 0, 4, 4);
        check(pixel(control('canvas'), 2, 2) === 0xe35132, 'Line interpolation');
        window.confirm = () => false;
        control('.ge-cancel').click();
        check(editor()?.open, 'Discard declined');
        window.confirm = () => true;
        control('.ge-cancel').click();
        check(!editor() && original.sourceBlob === file && original.palette.length === 2, 'Cancel changed template');

        q('.gpc-pmo-preview-frame .gpc-pmo-preview-info-btn').click();
        q(preview + '.gpp-edit-template').click();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        check(!editor() && q(preview.trim()), 'Escape closed the parent preview');
        q(preview + '.gpp-edit-template').click();
        color('#0055fa');
        stroke('fill', 0, 0);
        check(pixel(control('canvas'), 3, 4) === 0x0055fa && pixel(control('canvas'), 5, 0) === 0xabc123, 'Fill crossed boundary');
        stroke('eraser', 1, 1, 1, 4);
        control('.ge-undo').click();
        check(pixel(control('canvas'), 1, 3) === 0x0055fa, 'Undo stroke');
        control('.ge-redo').click();
        check(pixel(control('canvas'), 1, 3) === null, 'Redo erase');
        color('#ee6956');
        stroke('pencil', 0, 0, 3, 0);
        check(pixel(control('canvas'), 2, 0) === 0xee6956, 'Pencil left gaps');
        control('.ge-save').click();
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
        return 'Both pencil buttons, draft tools, cancel, preview refresh, PNG and color mask reload';
    } finally {
        window.confirm = confirm;
        if (editor()) {
            window.confirm = () => true;
            control('.ge-cancel').click();
            window.confirm = confirm;
        }
        gppPreviewModalClose();
        await gppState.deleteTemplate(gppState.templates.find(t => t.id === id) || original);
        await gppState.focusTemplate(oldFocus);
        gppRequestUiRefresh();
    }
}
