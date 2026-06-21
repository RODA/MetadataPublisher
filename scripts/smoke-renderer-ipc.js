/** Registers deterministic host responses shared by renderer smoke harnesses. */

const registerSmokeRendererIpc = function(ipcMain, options = {}) {
    const omittedRoutes = new Set(Array.isArray(options.omitRoutes) ? options.omitRoutes : []);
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
        if (omittedRoutes.has(route)) continue;
        ipcMain.handle(route, () => value);
    }

    for (const route of ['send-to', 'set-dataset-split', 'set-doc-split', 'set-meta-split']) {
        if (route === 'send-to' && options.forwardSendTo === true) {
            ipcMain.on(route, (event, _target, channel, ...args) => {
                event.sender.send(channel, ...args);
            });
        } else {
            ipcMain.on(route, () => {});
        }
    }
};

module.exports = {
    registerSmokeRendererIpc,
};
