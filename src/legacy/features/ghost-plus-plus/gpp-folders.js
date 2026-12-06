    // A separate record keeps folder moves independent of pixel data, paint-layer
    // writes and template reordering. Existing installations need no DB upgrade.
    const GPP_DIRECTORY_ID = 'library-folders-v1';
    function gppEmptyDirectory() {
        return { id: GPP_DIRECTORY_ID, folders: new Map(), parents: new Map() };
    }
    let gppDirectory = gppEmptyDirectory();

    function gppEditDirectory(edit) {
        return new Promise((resolve, reject) => {
            const tx = gppDatabase.transaction(GPP_STATE_STORE, 'readwrite');
            const store = tx.objectStore(GPP_STATE_STORE);
            const read = store.get(GPP_DIRECTORY_ID);
            let directory, result, error;
            read.onsuccess = () => {
                directory = read.result || gppEmptyDirectory();
                try {
                    result = edit(directory);
                    if (directory.folders.size) store.put(directory);
                    else store.delete(GPP_DIRECTORY_ID);
                } catch (err) {
                    error = err;
                    tx.abort();
                }
            };
            tx.onabort = () => reject(error || tx.error);
            tx.oncomplete = () => { gppDirectory = directory; resolve(result); };
        });
    }

    function gppFolderChain(id, directory = gppDirectory) {
        const chain = [];
        for (let folder = directory.folders.get(id); folder; folder = directory.folders.get(folder.parentId)) {
            chain.push(folder);
        }
        return chain.reverse();
    }

    function gppFolderName(name) {
        if (typeof name !== 'string' || !name.trim() || name.trim().length > 200) {
            throw new Error('Use a folder name between 1 and 200 characters.');
        }
        return name.trim();
    }

    function gppCheckFolderDestination(directory, id) {
        if (id !== null && !directory.folders.has(id)) throw new Error('This folder no longer exists.');
    }

    function gppCheckFolderName(directory, name, parentId, exceptId) {
        for (const folder of directory.folders.values()) {
            if (folder.parentId === parentId && folder.name === name && folder.id !== exceptId) {
                throw new Error('A folder with that name already exists here.');
            }
        }
    }

    function gppAddFolder(directory, name, parentId) {
        const id = 'folder_' + (crypto.randomUUID?.() || gppMakeTemplateId());
        directory.folders.set(id, { id, name, parentId });
        return id;
    }

    function gppCreateFolder(name, parentId) {
        return gppEditDirectory(directory => {
            const trimmed = gppFolderName(name);
            gppCheckFolderDestination(directory, parentId);
            gppCheckFolderName(directory, trimmed, parentId);
            return gppAddFolder(directory, trimmed, parentId);
        });
    }

    function gppRenameFolder(id, name) {
        return gppEditDirectory(directory => {
            const folder = directory.folders.get(id);
            if (!folder) throw new Error('This folder no longer exists.');
            const trimmed = gppFolderName(name);
            gppCheckFolderName(directory, trimmed, folder.parentId, id);
            folder.name = trimmed;
        });
    }

    function gppMoveItems(ids, targetId) {
        return gppEditDirectory(directory => {
            gppCheckFolderDestination(directory, targetId);
            const targets = gppFolderChain(targetId, directory);
            if (targets.some(folder => ids.has(folder.id))) throw new Error('Choose a folder outside the selection.');
            const templateIds = new Set(gppTemplates.map(t => t.id));
            for (const id of ids) {
                const folder = directory.folders.get(id);
                if (folder) {
                    if (gppFolderChain(folder.parentId, directory).some(f => ids.has(f.id))) continue;
                    gppCheckFolderName(directory, folder.name, targetId, id);
                    folder.parentId = targetId;
                } else if (templateIds.has(id)) {
                    if (gppFolderChain(directory.parents.get(id), directory).some(f => ids.has(f.id))) continue;
                    if (targetId === null) directory.parents.delete(id);
                    else directory.parents.set(id, targetId);
                } else {
                    throw new Error('A selected item no longer exists.');
                }
            }
        });
    }

    function gppFolderSelection(ids) {
        const folders = [...gppDirectory.folders.values()].filter(folder =>
            gppFolderChain(folder.id).some(parent => ids.has(parent.id)));
        const folderIds = new Set(folders.map(folder => folder.id));
        const templates = gppTemplates.filter(t => ids.has(t.id) || folderIds.has(gppDirectory.parents.get(t.id)));
        return { folders, templates };
    }

    function gppCheckedPath(path) {
        if (!Array.isArray(path)) throw new Error('Invalid folder path in this backup.');
        return path.map(gppFolderName);
    }

    function gppRemoveEmptyFolders(ids) {
        return gppEditDirectory(directory => {
            if ([...directory.parents.values()].some(id => ids.has(id)) ||
                [...directory.folders.values()].some(f => ids.has(f.parentId) && !ids.has(f.id))) {
                throw new Error('The folder contents changed. Review the selection and try again.');
            }
            for (const id of ids) directory.folders.delete(id);
        });
    }

    function gppRestoreFolderPath(directory, path) {
        let parentId = null;
        for (const name of path) {
            const found = [...directory.folders.values()].find(f => f.parentId === parentId && f.name === name);
            parentId = found ? found.id : gppAddFolder(directory, name, parentId);
        }
        return parentId;
    }

    function gppExportFolderPath(template, directory = gppDirectory) {
        return gppFolderChain(directory.parents.get(template.id), directory).map(f => f.name);
    }

    async function gppRestoreTemplateFolder(id, path, oldId) {
        if (path === undefined && (!oldId || oldId === id)) return;
        await gppEditDirectory(directory => {
            let parentId = directory.parents.get(oldId || id);
            if (path !== undefined) parentId = gppRestoreFolderPath(directory, gppCheckedPath(path));
            if (oldId && oldId !== id) directory.parents.delete(oldId);
            if (parentId) directory.parents.set(id, parentId);
            else directory.parents.delete(id);
        });
    }
