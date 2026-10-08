/** Verifies the browser portal IPC bridge keeps main and renderer events distinct. */

const assert = require('node:assert/strict');
const test = require('node:test');

const { localIpcInstance } = require('../dist/transport/portalIpcBridge');
const { registerPortalExportHandler, waitForPortalExportWrite } = require('../dist/transport/portalIpcBridge');
const fsMock = require('../dist/modules/storage/fsMock');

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

test('atomic virtual publication waits for the host export and reports its failure', async t => {
    t.after(() => registerPortalExportHandler(null));
    const received = [];
    registerPortalExportHandler(async bytes => {
        received.push(new TextDecoder().decode(bytes));
        throw new Error('host save refused');
    });
    fsMock.writeFileSync('/virtual/.export-smoke.tmp', '<codeBook/>');
    assert.deepEqual(received, []);
    await fsMock.promises.rename('/virtual/.export-smoke.tmp', '/virtual/export.xml');
    await assert.rejects(waitForPortalExportWrite(), /host save refused/);
    assert.deepEqual(received, ['<codeBook/>']);
    registerPortalExportHandler(async bytes => received.push(new TextDecoder().decode(bytes)));
    fsMock.writeFileSync('/virtual/.export-smoke.tmp', '<codeBook>recovered</codeBook>');
    await fsMock.promises.rename('/virtual/.export-smoke.tmp', '/virtual/export.xml');
    await waitForPortalExportWrite();
    assert.equal(received[1], '<codeBook>recovered</codeBook>');
});

test('browser drop staging and user-data paths allow shared durable import copies',async()=>{
    const {app}=require('../dist/transport/portalIpcBridge');
    const {writeDroppedFile}=require('../dist/renderer/main/browserUtils');
    const {createStableImportSource}=require('../dist/modules/metadata/io/codebookPaths');
    const Module=require('node:module');const original=Module._load;
    let virtualCreate;
    try {
        // Load a fresh copy of the shared module against the actual browser fs.
        delete require.cache[require.resolve('../dist/modules/metadata/io/codebookPaths')];
        Module._load=function(request,parent,...rest){if((request==='fs'||request==='path')&&/[\\/]dist[\\/]/.test(parent?.filename||''))return request==='fs'?fsMock:require('path-browserify');return original.call(this,request,parent,...rest);};
        virtualCreate=require('../dist/modules/metadata/io/codebookPaths').createStableImportSource;
    } finally {Module._load=original;}
    const staging='/virtual/drops';const incoming=await writeDroppedFile(staging,'study.sav',Uint8Array.of(1,2,3));
    assert.ok(incoming.startsWith(staging+'/'));
    const stable=await virtualCreate({hostFilePath:incoming,dropTempDir:staging,userDataDir:app.getPath('userData')});
    assert.equal(stable.copied,true);assert.ok(stable.stableSourcePath.startsWith('/virtual/userData/imports/'));
    await fsMock.promises.unlink(incoming);
    assert.deepEqual(await fsMock.promises.readFile(stable.stableSourcePath),Uint8Array.of(1,2,3));
    assert.equal(typeof createStableImportSource,'function');
});
