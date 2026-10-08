/** Checks the actual shared handler against scalar R/jsonlite responses. */
const assert=require('node:assert/strict');
const test=require('node:test');
const {registerDatasetEditorIpc}=require('../dist/host/electron/datasetEditorIpc');
test('one-row text and declared-missing cells retain full values and array row names',async()=>{
    const handlers=new Map();
    const backend={mode:'web',ensureReady:async()=> 'ready',runMetadataCommand:async()=>({ok:true,result:{
        rowStart:3,rowCount:1,totalRowCount:4,colStart:1,colCount:2,totalColumnCount:2,
        rowNames:'row three',columns:[{name:'text'},{name:'missing'}],
        columnsData:[{display:'România quoted text',raw:'România quoted text',declaredMissing:false},{display:'99',raw:'99',declaredMissing:true}],
    }}),run:async()=>assert.fail('uses typed R command')};
    registerDatasetEditorIpc({ipcMain:{handle:(route,handler)=>handlers.set(route,handler)},getBackend:()=>backend});
    const result=await handlers.get('get-dataset-content')({},3,1,1,2);
    assert.equal(result.ok,true);
    assert.deepEqual(result.data.rowNames,['row three']);
    assert.deepEqual(result.data.rows,[[{display:'România quoted text',raw:'România quoted text',declaredMissing:false},{display:'99',raw:'99',declaredMissing:true}]]);
});
