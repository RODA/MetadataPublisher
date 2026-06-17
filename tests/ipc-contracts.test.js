const assert = require('node:assert/strict');
const test = require('node:test');

const { IpcEvent, IpcInvoke, IpcSend } = require('../dist/transport/ipcRoutes');

const sortedValues = (routes) => Object.values(routes).slice().sort();

test('keeps invoke route surface explicit', () => {
    assert.deepEqual(sortedValues(IpcInvoke), [
        'apply-codebook-command',
        'apply-variable-doc-command',
        'ddi-get-element',
        'ddi-insert-element',
        'ddi-search-elements',
        'describe-variable',
        'describe-variable-stats',
        'get-about-info',
        'get-dataset-split',
        'get-ddi-elements',
        'get-ddi-global-attributes',
        'get-ddi-tree',
        'get-doc-split',
        'get-font-scale',
        'get-meta-split',
        'get-monolang',
        'get-tree-label-mode',
        'get-variable-categories-from-fragment',
        'get-variable-meta-batch',
        'get-variable-metadata',
        'get-variable-names',
        'get-variable-xml-fragment',
        'get-xmlcodebook',
        'load-dropped-file',
        'prime-variable-fragments-batch',
        'set-font-scale',
        'set-variable-order',
        'update-variable-categories',
        'update-variable-doc-state',
        'update-variable-meta',
    ]);
});

test('keeps send and event route surfaces explicit', () => {
    assert.deepEqual(sortedValues(IpcSend), [
        'send-to',
        'set-dataset-split',
        'set-doc-split',
        'set-meta-split',
    ]);

    assert.deepEqual(sortedValues(IpcEvent), [
        'fontScaleChanged',
        'i18nLanguageChanged',
        'monolangChanged',
        'pickerOptions',
        'treeLabelModeChanged',
    ]);
});

test('keeps IPC channel names unique', () => {
    const channels = [
        ...Object.values(IpcInvoke),
        ...Object.values(IpcSend),
        ...Object.values(IpcEvent),
    ];

    assert.equal(new Set(channels).size, channels.length);
});
