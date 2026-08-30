/** Verifies route coverage and runtime expectations of typed IPC contracts. */

const assert = require('node:assert/strict');
const test = require('node:test');

const { IpcEvent, IpcInvoke, IpcSend } = require('../dist/transport/ipcRoutes');
const {
    installAppClientTransport,
    invokeMain,
    invokeTypedMain,
    onMain,
    sendMain,
} = require('../dist/transport/appClient');

const sortedValues = (routes) => Object.values(routes).slice().sort();

test('keeps invoke route surface explicit', () => {
    assert.deepEqual(sortedValues(IpcInvoke), [
        'add-dataset-column',
        'apply-codebook-command',
        'apply-variable-doc-command',
        'confirm-document-language-reviews',
        'ddi-get-element',
        'ddi-insert-element',
        'ddi-search-elements',
        'describe-variable',
        'describe-variable-stats',
        'get-about-info',
        'get-dataset-content',
        'get-dataset-split',
        'get-ddi-elements',
        'get-ddi-global-attributes',
        'get-ddi-tree',
        'get-doc-split',
        'get-document-language',
        'get-font-scale',
        'get-meta-split',
        'get-monolang',
        'get-tree-label-mode',
        'get-variable-categories-from-fragment',
        'get-variable-language-projection',
        'get-variable-meta-batch',
        'get-variable-metadata',
        'get-variable-names',
        'get-variable-xml-fragment',
        'get-xmlcodebook',
        'insert-row',
        'load-dropped-file',
        'prime-variable-fragments-batch',
        'remove-dataset-column',
        'remove-row',
        'set-document-language',
        'set-font-scale',
        'set-variable-order',
        'sort-rows',
        'update-dataset-cell',
        'update-row-name',
        'update-variable-categories',
        'update-variable-doc-state',
        'update-variable-meta',
    ]);
});

test('keeps send and event route surfaces explicit', () => {
    assert.deepEqual(sortedValues(IpcSend), [
        'app-update-action',
        'send-to',
        'set-dataset-split',
        'set-doc-split',
        'set-meta-split',
    ]);

    assert.deepEqual(sortedValues(IpcEvent), [
        'app-update-state',
        'documentLanguageChanged',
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

test('app client reports missing transport before installation', () => {
    assert.throws(
        () => invokeTypedMain(IpcInvoke.getAboutInfo),
        /Application client transport has not been installed/
    );
    assert.throws(
        () => sendMain(IpcSend.sendTo, 'main'),
        /Application client transport has not been installed/
    );
});

test('app client delegates typed invokes, raw invokes, sends, and event subscriptions', async () => {
    const calls = [];
    const unsubscribe = () => calls.push({ kind: 'unsubscribe' });

    installAppClientTransport({
        invokeMain: async (route, ...args) => {
            calls.push({ kind: 'invokeMain', route, args });
            return { raw: true };
        },
        invokeTypedMain: async (route, ...args) => {
            calls.push({ kind: 'invokeTypedMain', route, args });
            return { version: '1.0.0', authorName: 'Tester', authorUrl: 'https://example.test' };
        },
        sendMain: (route, ...args) => {
            calls.push({ kind: 'sendMain', route, args });
        },
        onMain: (route, listener) => {
            calls.push({ kind: 'onMain', route });
            listener({ sender: 'main' }, 'payload');
            return unsubscribe;
        },
    });

    assert.deepEqual(await invokeTypedMain(IpcInvoke.getAboutInfo), {
        version: '1.0.0',
        authorName: 'Tester',
        authorUrl: 'https://example.test',
    });
    assert.deepEqual(await invokeMain(IpcInvoke.getXmlCodebook, 'unused'), { raw: true });
    sendMain(IpcSend.sendTo, 'metadata');

    const eventPayloads = [];
    const off = onMain(IpcEvent.monolangChanged, (_event, payload) => {
        eventPayloads.push(payload);
    });
    off();

    assert.deepEqual(eventPayloads, ['payload']);
    assert.deepEqual(calls, [
        { kind: 'invokeTypedMain', route: IpcInvoke.getAboutInfo, args: [] },
        { kind: 'invokeMain', route: IpcInvoke.getXmlCodebook, args: ['unused'] },
        { kind: 'sendMain', route: IpcSend.sendTo, args: ['metadata'] },
        { kind: 'onMain', route: IpcEvent.monolangChanged },
        { kind: 'unsubscribe' },
    ]);
});
