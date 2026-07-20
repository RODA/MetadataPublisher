/** Verifies the browser portal IPC bridge keeps main and renderer events distinct. */

const assert = require('node:assert/strict');
const test = require('node:test');

const { localIpcInstance } = require('../dist/transport/portalIpcBridge');

test('portal IPC bridge routes invoke, main events, and renderer events separately', async () => {
    const mainEvents = [];
    const rendererEvents = [];

    localIpcInstance.ipcMain.handle('portal:test-invoke', (_event, value) => {
        return { ok: true, value };
    });
    localIpcInstance.ipcMain.on('portal:test-send', (_event, value) => {
        mainEvents.push(value);
    });
    localIpcInstance.ipcRenderer.on('portal:test-renderer-event', (_event, value) => {
        rendererEvents.push(value);
    });

    assert.deepEqual(
        await localIpcInstance.ipcRenderer.invoke('portal:test-invoke', 42),
        { ok: true, value: 42 }
    );

    localIpcInstance.ipcRenderer.send('portal:test-send', 'to-main');
    localIpcInstance.sendToRenderer('portal:test-renderer-event', 'to-renderer');

    assert.deepEqual(mainEvents, ['to-main']);
    assert.deepEqual(rendererEvents, ['to-renderer']);
});
