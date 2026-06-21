/** Verifies IPC failure reporting while the metadata backend boots. */

const assert = require('node:assert/strict');
const test = require('node:test');

const {
    registerDroppedFileIpc,
} = require('../dist/host/electron/droppedFileIpc');
const {
    registerSendToRouterIpc,
} = require('../dist/host/electron/sendToRouterIpc');
const { IpcInvoke, IpcSend } = require('../dist/transport/ipcRoutes');

const makeIpcMain = () => {
    const handlers = new Map();
    const listeners = new Map();
    return {
        handlers,
        listeners,
        handle: (route, handler) => handlers.set(route, handler),
        on: (route, listener) => listeners.set(route, listener),
    };
};

test('dropped-file load reports backend boot failure explicitly', async () => {
    const ipcMain = makeIpcMain();
    const sent = [];
    let loadCalled = false;

    registerDroppedFileIpc({
        ipcMain,
        backendBoot: {
            isBooting: () => true,
            ensureBoot: async () => {
                throw new Error('synthetic boot failure');
            },
        },
        codebookActions: {
            loadCodebookFile: async () => {
                loadCalled = true;
            },
        },
        dropTempDir: '/tmp',
        getMainWindow: () => null,
        safeSend: (_win, channel, ...args) => sent.push([channel, ...args]),
        t: (key) => key,
    });

    const result = await ipcMain.handlers.get(IpcInvoke.loadDroppedFile)(
        {},
        'study.xml',
        new Uint8Array([60, 47, 62])
    );

    assert.deepEqual(result, {
        ok: false,
        reason: 'backend-boot-failed',
        error: 'synthetic boot failure',
    });
    assert.equal(loadCalled, false);
    assert.deepEqual(sent, [
        ['addCover', 'messages.app.initializing'],
        ['removeCover'],
    ]);
});

test('send-to load routes surface backend boot failures instead of returning silently', async () => {
    const ipcMain = makeIpcMain();
    const sent = [];
    const shown = [];
    let loadCalled = false;

    registerSendToRouterIpc({
        auxiliaryWindows: {
            openPickerWindow: () => assert.fail('picker should not open'),
            closePickerWindow: () => assert.fail('picker should not close'),
        },
        backendBoot: {
            isBooting: () => true,
            ensureBoot: async () => {
                throw new Error('synthetic boot failure');
            },
        },
        codebookActions: {
            broadcastMonolang: () => {},
            loadCodebookFile: async () => {
                loadCalled = true;
            },
            promptLoadCodebook: () => {
                loadCalled = true;
            },
        },
        dialog: {
            showErrorBox: (title, message) => shown.push([title, message]),
            showMessageBoxSync: () => 1,
        },
        getMainWindow: () => null,
        ipcMain,
        rebuildApplicationMenu: () => {},
        safeSend: (_win, channel, ...args) => sent.push([channel, ...args]),
        setLocale: () => {},
        settings: { set: () => {} },
        t: (key) => key,
        windowIds: {},
    });

    await ipcMain.listeners.get(IpcSend.sendTo)({}, 'main', 'loadFile', '/tmp/study.xml');

    assert.equal(loadCalled, false);
    assert.deepEqual(sent, [
        ['addCover', 'messages.app.initializing'],
        ['removeCover'],
    ]);
    assert.deepEqual(shown, [
        ['messages.rerror', 'synthetic boot failure'],
    ]);
});

test('send-to language changes do not publish live state when settings persistence fails', async () => {
    const ipcMain = makeIpcMain();
    const shown = [];
    const locales = [];
    let rebuilt = false;

    registerSendToRouterIpc({
        auxiliaryWindows: { openPickerWindow: () => {}, closePickerWindow: () => {} },
        backendBoot: { isBooting: () => false, ensureBoot: async () => {} },
        codebookActions: {
            broadcastMonolang: () => {},
            loadCodebookFile: async () => ({ ok: true }),
            promptLoadCodebook: () => {},
        },
        dialog: {
            showErrorBox: (title, message) => shown.push([title, message]),
            showMessageBoxSync: () => 1,
        },
        getMainWindow: () => null,
        ipcMain,
        rebuildApplicationMenu: () => { rebuilt = true; },
        safeSend: () => {},
        setLocale: (lang) => locales.push(lang),
        settings: { set: () => { throw new Error('synthetic settings failure'); } },
        t: (key) => key,
        windowIds: {},
    });

    await ipcMain.listeners.get(IpcSend.sendTo)({}, 'main', 'setLanguage', 'ro');

    assert.deepEqual(locales, []);
    assert.equal(rebuilt, false);
    assert.deepEqual(shown, [['Metadata Publisher', 'synthetic settings failure']]);
});

test('dropped-file IPC preserves explicit load failures', async () => {
    const ipcMain = makeIpcMain();
    registerDroppedFileIpc({
        ipcMain,
        backendBoot: {
            isBooting: () => false,
            ensureBoot: async () => {},
        },
        codebookActions: {
            loadCodebookFile: async () => ({
                ok: false,
                reason: 'stable-import-copy-failed',
                error: 'synthetic copy failure',
            }),
        },
        dropTempDir: '/tmp',
        getMainWindow: () => null,
        safeSend: () => {},
        t: (key) => key,
    });

    const result = await ipcMain.handlers.get(IpcInvoke.loadDroppedFile)(
        {},
        'study.sav',
        new Uint8Array([1, 2, 3])
    );

    assert.deepEqual(result, {
        ok: false,
        reason: 'stable-import-copy-failed',
        error: 'synthetic copy failure',
    });
});

test('dropped-file IPC converts staging and unexpected load failures', async () => {
    const makeOptions = (overrides = {}) => {
        const ipcMain = makeIpcMain();
        registerDroppedFileIpc({
            ipcMain,
            backendBoot: { isBooting: () => false, ensureBoot: async () => {} },
            codebookActions: { loadCodebookFile: async () => ({ ok: true }) },
            dropTempDir: '/tmp',
            getMainWindow: () => null,
            safeSend: () => {},
            t: (key) => key,
            ...overrides,
        });
        return ipcMain.handlers.get(IpcInvoke.loadDroppedFile);
    };

    const writeFailure = await makeOptions({
        writeDroppedFile: async () => { throw new Error('synthetic staging failure'); },
    })({}, 'study.sav', new Uint8Array([1]));
    assert.deepEqual(writeFailure, {
        ok: false,
        reason: 'drop-write-failed',
        error: 'synthetic staging failure',
    });

    const loadFailure = await makeOptions({
        writeDroppedFile: async () => '/tmp/nonexistent-synthetic-drop',
        codebookActions: {
            loadCodebookFile: async () => { throw new Error('synthetic load rejection'); },
        },
    })({}, 'study.sav', new Uint8Array([1]));
    assert.deepEqual(loadFailure, {
        ok: false,
        reason: 'load-failed',
        error: 'synthetic load rejection',
    });
});
