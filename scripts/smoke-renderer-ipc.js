const registerSmokeRendererIpc = function(ipcMain) {
    const handlers = {
        'get-font-scale': 1,
        'get-tree-label-mode': 'both',
        'get-xmlcodebook': null,
        'get-ddi-elements': {},
        'get-ddi-global-attributes': {},
        'get-monolang': false,
        'get-dataset-split': 0.5,
        'get-doc-split': 0.5,
        'get-meta-split': 0.3,
        'get-variable-names': [],
    };

    for (const [route, value] of Object.entries(handlers)) {
        ipcMain.handle(route, () => value);
    }

    for (const route of ['send-to', 'set-dataset-split', 'set-doc-split', 'set-meta-split']) {
        ipcMain.on(route, () => {});
    }
};

module.exports = {
    registerSmokeRendererIpc,
};
