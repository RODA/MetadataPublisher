/** Verifies Save and Save As action behavior and dirty-state handling. */

const assert = require('node:assert/strict');
const test = require('node:test');

const {
    createCodebookSaveActions,
} = require('../dist/modules/metadata/actions/codebookSaveActions');
const { cloneCodebookForRenderer, flushActiveRendererEdit } = require('../dist/host/electron/codebookHostView');

test('renderer codebook payloads do not share mutable host references', () => {
    const host = { name: 'codeBook', children: [{ name: 'labl', value: 'Before' }] };
    const renderer = cloneCodebookForRenderer(host);
    renderer.children[0].value = 'After';
    assert.equal(host.children[0].value, 'Before');
});

test('renderer edit flush rejects execution failures and false renderer results', async () => {
    await assert.rejects(
        flushActiveRendererEdit({
            webContents: { executeJavaScript: async () => false },
        }),
        /renderer-edit-flush-failed/
    );
    await assert.rejects(
        flushActiveRendererEdit({
            webContents: { executeJavaScript: async () => { throw new Error('renderer gone'); } },
        }),
        /renderer gone/
    );
});

test('DDI save aborts when the renderer edit flush fails', async () => {
    const shown = [];
    let exported = false;
    const actions = createCodebookSaveActions({
        getWindow: () => ({ isDestroyed: () => false }),
        exportDdiXmlToPath: async () => {
            exported = true;
            return { ok: true };
        },
        flushActiveRendererEdit: async () => {
            throw new Error('synthetic renderer flush failure');
        },
        showErrorBox: (title, message) => shown.push([title, message]),
    });

    assert.equal(await actions.saveDdiXmlToPath('/tmp/study.xml'), false);
    assert.equal(exported, false);
    assert.equal(shown.length, 1);
    assert.equal(shown[0][1], 'synthetic renderer flush failure');
});

for (const fail of [false,true]) {
    test(`Save keeps edits blocked until destination acknowledgment (${fail ? 'failure':'success'})`, async () => {
        const cdb = require('../dist/modules/metadata/codebook');
        const {runRendererRequest} = require('../dist/modules/metadata/runtime/documentOperations');
        cdb.codebookStore.reset(); cdb.setLoadedCodebook({name:'codeBook',children:[]}); cdb.setCodebookDirty(true);
        let acknowledge; let started; const exported = new Promise(resolve=> {started=resolve;});
        const acknowledgment = new Promise(resolve=> {acknowledge=resolve;});
        const shown = [];
        const actions = createCodebookSaveActions({
            getWindow:()=>({isDestroyed:()=>false,webContents:{send(){}}}),
            flushActiveRendererEdit:async()=>true,
            exportDdiXmlToPath:async()=>({ok:true}),
            completeExport:async()=>{started();await acknowledgment;if(fail)throw new Error('write denied');},
            showErrorBox:(_title,message)=>shown.push(message),
        });
        const saving=actions.saveDdiXmlToPath('/tmp/save.xml');await exported;
        assert.equal(cdb.isCodebookDirty(),true);
        await assert.rejects(runRendererRequest(()=>true),/being prepared/);
        acknowledge();assert.equal(await saving,!fail);
        assert.equal(cdb.isCodebookDirty(),fail);
        assert.equal(cdb.getLoadedCodebookSavePath(),fail?null:'/tmp/save.xml');
        assert.equal(await runRendererRequest(()=>true),true);
        assert.deepEqual(shown,fail?['write denied']:[]);
        cdb.codebookStore.reset();
    });
}

test('a failed recovery snapshot keeps dirty state and the previous Save destination',async()=>{
    const cdb=require('../dist/modules/metadata/codebook');
    cdb.codebookStore.reset();cdb.setLoadedCodebook({name:'codeBook',children:[]});cdb.setCodebookDirty(true);
    cdb.setLoadedCodebookSavePath('/old.xml');cdb.setLoadedCodebookRecoveryPath('/old-snapshot.xml');
    const messages=[];const calls=[];
    try{
        const actions=createCodebookSaveActions({getWindow:()=>({isDestroyed:()=>false,webContents:{send(){}}}),
            flushActiveRendererEdit:async()=>{},exportDdiXmlToPath:async()=>{calls.push('export');return {ok:true};},
            completeExport:async()=>calls.push('ack'),recordExport:async()=>{calls.push('snapshot');throw new Error('snapshot denied');},
            showErrorBox:(_title,message)=>messages.push(message)});
        assert.equal(await actions.saveDdiXmlToPath('/new.xml'),false);
        assert.deepEqual(calls,['export','ack','snapshot']);assert.equal(cdb.isCodebookDirty(),true);
        assert.equal(cdb.getLoadedCodebookSavePath(),'/old.xml');assert.equal(cdb.getLoadedCodebookRecoveryPath(),'/old-snapshot.xml');
        assert.deepEqual(messages,['snapshot denied']);
    }finally{cdb.codebookStore.reset();}
});
