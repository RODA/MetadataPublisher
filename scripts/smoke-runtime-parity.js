'use strict';
/** Exercises the full production IPC composition in Electron and the WebR portal.
 * Uses public fixtures; only OS dialogs are substituted to keep the run unattended.
 * Run after build:web with a display for Electron (xvfb-run on Linux).
 */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const {spawnSync} = require('node:child_process');
const { chromium, _electron } = require('playwright');
const root = path.resolve(__dirname, '..');
const fixtureDir = path.join(root, 'tests/fixtures/runtime-parity');
const invoke = (page, route, ...args) => page.evaluate(async ({route,args}) => {
    const client = window.metadataPublisherAppClient || window.metadataPublisherCreatePortalAppClient(window);
    if (route === 'load-dropped-file') args[1] = new Uint8Array(args[1]);
    return client.invokeTypedMain(route,...args);
}, {route,args});
const load = (page,name,bytes) => invoke(page,'load-dropped-file',name,Array.from(bytes));
const checkResult = value => {assert.equal(value.ok,true,JSON.stringify(value));return value.data;};
const ready = page => page.waitForFunction(() => typeof window.metadataPublisherFlushActiveEdit === 'function',null,{timeout:120000});
const expectedRows = content => content.rowNames.map((_name,r) => content.columnsData.map(c=>({display:c.display[r],raw:c.raw[r],declaredMissing:c.declaredMissing[r]})));
const editedLabel = 'Edited România "quoted" & <value> $& {label}';
const foreignMetadata = rows => {
    assert.equal(new Set(rows.map(row=>row.id)).size,rows.length,'each imported variable has a unique generated ID');
    for(const row of rows)assert.ok(typeof row.id==='string'&&row.id.length>0);
    // Separate foreign imports create fresh document IDs. Compare every other
    // field and verify each document retains its IDs through Save/reopen below.
    return rows.map(({id,...metadata})=>metadata);
};

async function exercise(page, save, xml, expected) {
    checkResult(await load(page,'study.xml',xml));
    assert.deepEqual(await invoke(page,'get-variable-names'),expected.names);
    const initial = checkResult(await invoke(page,'get-dataset-content',1,4,1,5));
    assert.deepEqual(initial.rows,expectedRows(expected.content));
    assert.deepEqual(initial.columns,expected.content.columns);
    for (let c=1;c<=5;c++) {
        const column=checkResult(await invoke(page,'get-dataset-content',2,2,c,1));
        assert.deepEqual(column.rows,initial.rows.slice(1,3).map(row=>[row[c-1]]));
    }
    assert.equal(checkResult(await invoke(page,'get-dataset-content',1,0,1,5)).rowCount,0);
    const metadata = await invoke(page,'get-variable-meta-batch',expected.names);
    assert.deepEqual(metadata.map(row=>row.name),expected.names);
    const descriptions={};const statistics={};
    for (const name of expected.names) {
        assert.equal(metadata.find(row=>row.name===name).label,`Label ${name}`);
        descriptions[name]=await invoke(page,'describe-variable',name);
        statistics[name]=await invoke(page,'describe-variable-stats',name);
        assert.ok(descriptions[name]&&typeof descriptions[name]==='object');
        assert.ok(statistics[name]&&typeof statistics[name]==='object');
    }
    checkResult(await invoke(page,'update-variable-meta','decimal',{label:editedLabel}));
    checkResult(await invoke(page,'update-dataset-cell',1,'text','Edited cell România'));
    const edited = checkResult(await invoke(page,'get-dataset-content',1,4,1,5));
    assert.equal(edited.rows[0][1].raw,'Edited cell România');
    const bookBefore = await invoke(page,'get-xmlcodebook');
    for (const bad of ['<other/>','<codeBook><dataDscr><var></dataDscr></codeBook>',
        '<codeBook><fileDscr><notes ID="rawdata" subject="R dataset, serialized gzip">QUJD</notes></fileDscr></codeBook>']) {
        assert.equal((await load(page,'bad.xml',Buffer.from(bad))).ok,false);
        assert.deepEqual(await invoke(page,'get-xmlcodebook'),bookBefore);
        assert.deepEqual(checkResult(await invoke(page,'get-dataset-content',1,4,1,5)),edited);
    }
    console.log('[parity] Dataset reads, metadata, edits and rollback passed; saving.');
    const saved = await save();
    const fragment=saved.match(/<var\b[^>]*\bname="decimal"[^>]*>[\s\S]*?<\/var>/)?.[0];
    assert.ok(fragment,'saved XML contains the edited variable');
    const {deriveVarSignalsFromVarXmlJs}=require('../dist/modules/metadata/mutations/codebookMutations');
    assert.equal(deriveVarSignalsFromVarXmlJs(fragment).label,editedLabel,'saved XML retains the exact edited label');
    checkResult(await load(page,'reopened.xml',Buffer.from(saved)));
    assert.deepEqual(checkResult(await invoke(page,'get-dataset-content',1,4,1,5)),edited);
    console.log('[parity] Reopened saved XML and cells.');
    // XML indexing can finish after the load action publishes the document.
    // Require convergence to the saved label before comparing its metadata.
    let reopened;
    await assertEventually(async()=>{
        reopened=await invoke(page,'get-variable-meta-batch',expected.names);
        return reopened.find(row=>row.name==='decimal')?.label===editedLabel;
    });
    assert.equal(reopened.find(row=>row.name==='decimal').label,editedLabel);
    return {initial,edited,metadata,reopenedMetadata:reopened,descriptions,statistics};
}

async function exerciseScale(page,save,scale) {
    checkResult(await load(page,'scale.xml',scale.xml));
    for(const window of scale.info.windows) {
        const actual=checkResult(await invoke(page,'get-dataset-content',window.start,3,1,5));
        assert.deepEqual(actual.rows,expectedRows(window.content));
        assert.equal(actual.totalRowCount,scale.info.rows);
    }
    const metadata=await invoke(page,'get-variable-meta-batch',scale.info.names);
    checkResult(await invoke(page,'update-dataset-cell',scale.info.rows,'text','Last scale row edited România'));
    checkResult(await invoke(page,'update-variable-meta','decimal',{label:'Scale edit România'}));
    const before=checkResult(await invoke(page,'get-dataset-content',49998,3,1,5));
    const saved=await save();assert.ok(saved.includes('Scale edit România'));
    checkResult(await load(page,'scale-reopened.xml',Buffer.from(saved)));
    assert.deepEqual(checkResult(await invoke(page,'get-dataset-content',49998,3,1,5)),before);
    const reopened=await invoke(page,'get-variable-meta-batch',scale.info.names);
    assert.equal(reopened.find(row=>row.name==='decimal').label,'Scale edit România');
    console.log('[parity] 50,000-row/five-column window reads, metadata, edits, Save and reopen passed.');
    checkResult(await invoke(page,'add-dataset-column','inserted','before','decimal'));
    checkResult(await invoke(page,'remove-dataset-column','labelled'));
    const datasetNames = ['id','text','inserted','decimal','declared'];
    assert.deepEqual(await invoke(page,'get-variable-names'),datasetNames);
    const documentOrder = [...datasetNames].reverse();
    checkResult(await invoke(page,'set-variable-order',documentOrder));
    const reordered = await save();
    const variableNames = Array.from(reordered.matchAll(/<var\b[^>]*\bname="([^"]+)"/g), match => match[1]);
    assert.deepEqual(variableNames,documentOrder);
    checkResult(await load(page,'reordered.xml',Buffer.from(reordered)));
    assert.deepEqual(await invoke(page,'get-variable-names'),datasetNames);
    console.log('[parity] Inserted, deleted and reordered variable metadata survived Save and reopen.');
    return {metadata,reopened,before};
}

async function readyBackgroundWindow(app) {
    const page = await app.firstWindow();
    await ready(page);
    const readWindowState = () => app.evaluate(({ app, BrowserWindow }) => ({
        visible: BrowserWindow.getAllWindows().some(win => win.isVisible()),
        focused: BrowserWindow.getFocusedWindow() !== null,
        activeOnMac: process.platform === 'darwin' && app.isActive(),
    }));
    // The Node inspector can lose its first evaluation while Electron starts.
    // Only retry this read-only handshake, before any document is opened.
    let state;
    for (let attempt = 1; ; attempt++) {
        try {
            state = await readWindowState();
            break;
        } catch (error) {
            if (attempt >= 3 || !error.message.includes('Resulting promise was garbage collected')) throw error;
            await new Promise(resolve => setTimeout(resolve, 100 * attempt));
        }
    }
    assert.deepEqual(state, { visible: false, focused: false, activeOnMac: false });
    console.log(`[parity] Process ${app.process().pid} ready with hidden windows and no focus.`);
    return page;
}

async function native(tmp,xml,expected,sav,scale) {
    const env={...process.env,NODE_ENV:'test',MP_UNATTENDED:'1'};delete env.ELECTRON_RUN_AS_NODE;
    console.log('[parity] Launching native application.');
    const packaged=process.env.MP_PARITY_ELECTRON_PATH;
    const app=await _electron.launch({executablePath:packaged||require('electron'),cwd:root,timeout:20000,
        args:[...(process.env.MP_SMOKE_NO_SANDBOX==='1'?['--no-sandbox']:[]),...(packaged?[]:['.']),`--user-data-dir=${path.join(tmp,'electron')}`],env});
    console.log('[parity] Native application launched.');
    const diagnostics=[];
    app.process().stderr.on('data',chunk=> {const text=String(chunk);if(/no registered handler|failed to (retrieve|update)|variable-metadata-incomplete/.test(text)) diagnostics.push(text);});
    try {
        const page = await readyBackgroundWindow(app);
        await app.evaluate(({dialog},tmp)=> {
            globalThis.smokeErrors=[];
            dialog.showErrorBox=(title,message)=>globalThis.smokeErrors.push({title,message});
            dialog.showMessageBoxSync=()=>1; // discard confirmation
            dialog.showMessageBox=async()=>({response:0}); // PDF table style
            dialog.showSaveDialog=async(_win,options)=>({canceled:false,filePath:tmp+'/'+(options.filters[0].extensions[0]==='pdf'?'codebook.pdf':'saved.xml')});
        },tmp);
        console.log('[parity] Native dialogs configured.');
        const checkpointScale=await app.evaluate(async({app})=>{
            const requireMain=process.getBuiltinModule('module').createRequire(app.getAppPath()+'/dist/main.js');
            const store=requireMain('./modules/backend').getBackend().checkpointStorage;
            let remaining=96*1024*1024;
            const snapshot=await store.capture(new ReadableStream({pull(c){
                if(!remaining){c.close();return;}
                const value=new Uint8Array(Math.min(65536,remaining));value.fill(37);remaining-=value.length;c.enqueue(value);
            }}));
            let size=0;const reader=(await snapshot.open()).getReader();
            try{while(true){const next=await reader.read();if(next.done)break;size+=next.value.length;if(next.value.some(value=>value!==37))throw new Error('Checkpoint bytes changed');}}
            finally{reader.releaseLock();await snapshot.dispose();}
            return size;
        });
        assert.equal(checkpointScale,96*1024*1024);
        console.log('[parity] Native temporary storage streamed and reopened a 96 MiB checkpoint.');
        const clickMenu=async label=> {const errors=await app.evaluate(async ({Menu,app},label)=> {
            const all=menu=>menu.items.flatMap(item=>[item,...(item.submenu?all(item.submenu):[])]);
            const item=all(Menu.getApplicationMenu()).find(item=>item.label.replace(/&/g,'')===label);
            if(!item)throw new Error(`Missing menu ${label}`);
            if(!item.enabled)throw new Error(`Disabled menu ${label}`);await item.click(item);
            // Electron's MenuItem.click discards the callback's Promise. File
            // visibility also precedes export/recovery cleanup. Acquire the real
            // document-action boundary before issuing the next renderer request.
            const requireMain=process.getBuiltinModule('module').createRequire(app.getAppPath()+'/dist/main.js');
            const {runDocumentAction}=requireMain('./modules/metadata/runtime/documentOperations');
            const deadline=Date.now()+60000;
            for(;;){
                try{await runDocumentAction(async()=>{});break;}
                catch(error){if(!String(error).includes('Wait for the current document action to finish.'))throw error;}
                if(Date.now()>=deadline)throw new Error(`Menu action did not finish: ${label}`);
                await new Promise(resolve=>setTimeout(resolve,50));
            }
            return globalThis.smokeErrors;
        },label);console.log('[parity] Native menu',label,JSON.stringify(errors));if(errors.length>3)throw new Error(JSON.stringify(errors));};
        const result=await exercise(page,async()=> {
            console.log('[parity] Saving native XML.');await clickMenu('Save As...');
            await assertEventually(async()=>{try {await fs.access(path.join(tmp,'saved.xml'));return true;}catch{const errors=await app.evaluate(()=>globalThis.smokeErrors);if(errors.length>3)throw new Error(JSON.stringify(errors));return false;}});
            return fs.readFile(path.join(tmp,'saved.xml'),'utf8');
        },xml,expected);
        console.log('[parity] Exporting native PDF.');await clickMenu('Export PDF Codebook...');
        await assertEventually(async()=>{try{await fs.access(path.join(tmp,'codebook.pdf'));return true;}catch{return false;}});
        const pdf=await fs.readFile(path.join(tmp,'codebook.pdf'));assert.equal(pdf.subarray(0,5).toString(),'%PDF-');assert.ok(pdf.length>1000);console.log('[parity] Native PDF written.');
        // Load the actual Save destination through the menu, then overwrite it
        // repeatedly while changing payload size and variable XML byte offsets.
        await app.evaluate(({dialog},tmp)=> {
            dialog.showOpenDialog=async()=>({canceled:false,filePaths:[tmp+'/saved.xml']});
        },tmp);
        await clickMenu('Load metadata file');
        await assertEventually(async()=> (await invoke(page,'get-variable-meta-batch',expected.names)).find(row=>row.name==='decimal')?.label===editedLabel);
        for(let pass=0;pass<2;pass++) {
            checkResult(await invoke(page,'update-dataset-cell',1,'text','Repeated native save România '.repeat(50+pass)));
            const label=`Repeated label ${pass} România`;
            checkResult(await invoke(page,'update-variable-meta','decimal',{label}));
            const previous=(await fs.stat(path.join(tmp,'saved.xml'))).mtimeMs;
            await clickMenu('Save');
            await assertEventually(async()=> (await fs.stat(path.join(tmp,'saved.xml'))).mtimeMs>previous);
            const saved=await fs.readFile(path.join(tmp,'saved.xml'),'utf8');
            assert.ok(saved.includes(label));
        }
        console.log('[parity] Repeated native Save overwrites retain edited metadata and changed-size payloads.');
        const savedDataset=checkResult(await invoke(page,'get-dataset-content',1,4,1,5));
        const recovered=await app.evaluate(async ({app})=> {
            const requireMain=process.getBuiltinModule('module').createRequire(app.getAppPath()+'/dist/main.js');
            const cdb=requireMain('./modules/metadata/codebook');
            const actions=requireMain('./modules/metadata/codebookActions');
            const backend=requireMain('./modules/backend').getBackend();
            const source=cdb.getLoadedCodebookSourcePath();const recovery=cdb.getLoadedCodebookRecoveryPath();
            if(!source||!recovery||source===recovery)throw new Error('Index and recovery sources must be separate snapshots');
            await backend.restart();
            return requireMain('./modules/metadata/actions/codebookRuntimeActions').createCodebookRuntimeActions({
                getSourcePath:()=>cdb.getLoadedCodebookRecoveryPath()||cdb.getLoadedCodebookSourcePath(),loadCodebook:actions.loadCodebook,
            }).reloadCurrentDatasetIntoBackend(backend);
        });
        assert.equal(recovered.ok,true,JSON.stringify(recovered));
        assert.deepEqual(checkResult(await invoke(page,'get-dataset-content',1,4,1,5)),savedDataset);
        console.log('[parity] Runtime restart recovery reads the latest successful Save snapshot.');
        // Cancelled replacement and Save-before-New go through the real prompt.
        console.log('[parity] Checking native cancellation.');checkResult(await invoke(page,'update-dataset-cell',1,'text','Save before New'));
        await app.evaluate(({dialog})=> {dialog.showMessageBoxSync=()=>2;});
        assert.equal((await load(page,'cancelled.xml',xml)).reason,'cancelled');
        assert.equal(checkResult(await invoke(page,'get-dataset-content',1,1,2,1)).rows[0][0].raw,'Save before New');
        await app.evaluate(({dialog})=> {dialog.showMessageBoxSync=()=>0;});
        // Set a known Save target for the reopened document before exercising New.
        const savePathBeforeNew=path.join(tmp,'saved.xml');
        const previousSaveTime=(await fs.stat(savePathBeforeNew)).mtimeMs;
        await clickMenu('Save As...');
        await assertEventually(async()=> (await fs.stat(savePathBeforeNew)).mtimeMs>previousSaveTime);
        checkResult(await invoke(page,'update-dataset-cell',1,'text','Save before New'));
        console.log('[parity] Checking Save-before-New.');await clickMenu('New');
        await assertEventually(async()=>{try{return (await invoke(page,'get-variable-names')).length===0;}catch{return false;}});
        assert.deepEqual(await invoke(page,'get-variable-names'),[]);
        checkResult(await load(page,'saved-before-new.xml',await fs.readFile(savePathBeforeNew)));
        assert.equal(checkResult(await invoke(page,'get-dataset-content',1,1,2,1)).rows[0][0].raw,'Save before New');
        checkResult(await load(page,'study.sav',sav));
        result.sav=checkResult(await invoke(page,'get-dataset-content',1,4,1,5));
        assert.deepEqual(await invoke(page,'get-variable-names'),expected.names);
        result.savMetadata=await invoke(page,'get-variable-meta-batch',expected.names);
        assert.equal(result.savMetadata.length,5);
        assert.equal(result.sav.rows[0][1].raw,'România');
        const foreignIds=result.savMetadata.map(row=>row.id);
        result.savMetadata=foreignMetadata(result.savMetadata);
        const previousForeignSave=(await fs.stat(path.join(tmp,'saved.xml'))).mtimeMs;
        await clickMenu('Save As...');
        await assertEventually(async()=> (await fs.stat(path.join(tmp,'saved.xml'))).mtimeMs>previousForeignSave);
        checkResult(await load(page,'foreign-reopened.xml',await fs.readFile(path.join(tmp,'saved.xml'))));
        assert.deepEqual(checkResult(await invoke(page,'get-dataset-content',1,4,1,5)),result.sav);
        const reopenedForeignMetadata=await invoke(page,'get-variable-meta-batch',expected.names);
        assert.deepEqual(reopenedForeignMetadata.map(row=>row.id),foreignIds);
        result.savReopenedMetadata=foreignMetadata(reopenedForeignMetadata);
        assert.deepEqual(diagnostics,[]);
        const errors=await app.evaluate(()=>globalThis.smokeErrors);
        assert.deepEqual(errors,[],'unattended load failures log instead of opening modal dialogs');
        await app.evaluate(({dialog},tmp)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:tmp+'/scale-saved.xml'});},tmp);
        result.scale=await exerciseScale(page,async()=>{
            let previous=0;try{previous=(await fs.stat(path.join(tmp,'scale-saved.xml'))).mtimeMs;}catch{}
            await clickMenu('Save As...');
            await assertEventually(async()=>{try{return (await fs.stat(path.join(tmp,'scale-saved.xml'))).mtimeMs>previous;}catch{return false;}});
            return fs.readFile(path.join(tmp,'scale-saved.xml'),'utf8');
        },scale);
        console.log('[parity] Native full handlers, all cells/metadata, failed-load rollback, edited-label/data reopen, PDF, cancellation and Save-before-New passed.');
        return result;
    } finally {await app.evaluate(({dialog})=>{dialog.showMessageBoxSync=()=>1;}).catch(()=>{});await app.close();}
}

async function portalServer({persistence=true}={}) {
    const builtConfig=JSON.parse(await fs.readFile(path.join(root,'dist/web/host-config.json'),'utf8'));
    let saved='';let fail=false;let release;let requestStarted;let writes=0;
    const server=http.createServer(async(req,res)=> {
        const pathname=new URL(req.url,'http://localhost').pathname;
        if(pathname==='/host-config.json') {
            res.setHeader('content-type','application/json');res.end(JSON.stringify({schema:'metadata-publisher-host-config',runtime:builtConfig.runtime,...(persistence?{persistence:{saveUrl:'/save',csrfToken:'smoke-csrf'}}:{})}));return;
        }
        if(pathname==='/save') {
            assert.equal(req.method,'PUT');assert.equal(req.headers['x-csrf-token'],'smoke-csrf');
            const chunks=[];for await(const chunk of req) chunks.push(chunk);
            writes++;requestStarted?.();if(release)await new Promise(resolve=> {release=resolve;});
            if(fail){res.writeHead(500,{'content-type':'application/json'});res.end(JSON.stringify({message:'deliberate host write failure'}));return;}
            saved=Buffer.concat(chunks).toString('utf8');res.end('{}');return;
        }
        if(pathname==='/favicon.ico'){res.writeHead(204);res.end();return;}
        const webDir=path.join(root,'dist/web');const file=path.resolve(webDir,pathname==='/'?'index.html':`.${pathname}`);
        if(!file.startsWith(webDir+path.sep)){res.writeHead(403);res.end();return;}
        try {
            const bytes=await fs.readFile(file);const types={'.html':'text/html','.js':'text/javascript','.json':'application/json','.metadata':'application/json','.css':'text/css','.wasm':'application/wasm','.R':'text/plain','.svg':'image/svg+xml'};
            res.setHeader('content-type',types[path.extname(file)]||'application/octet-stream');res.end(bytes);
        } catch {res.writeHead(404);res.end();}
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    return {url:`http://127.0.0.1:${server.address().port}`,server,get saved(){return saved;},get writes(){return writes;},set fail(value){fail=value;},
        hold(){release=()=>{};return new Promise(resolve=>{requestStarted=resolve;});},resume(){const finish=release;release=null;requestStarted=null;finish?.();},
        async close(){this.resume();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}};
}

async function web(xml,expected,sav,scale) {
    const host=await portalServer();const browser=await chromium.launch({headless:true,
        ...(process.env.MP_CHROMIUM_PATH?{executablePath:process.env.MP_CHROMIUM_PATH}:{}),
        args:process.env.MP_SMOKE_NO_SANDBOX==='1'?['--no-sandbox']:[]});
    try {
        const page=await browser.newPage();const errors=[];const failures=[];const alerts=[];
        page.on('console',message=>{if(['error','warning'].includes(message.type()))console.log('[parity] Browser',message.type(),message.text());});
        page.on('pageerror',e=>errors.push(e.message));page.on('response',res=> {if(res.status()>=400&&!res.url().endsWith('/save')) failures.push(`${res.status()} ${res.url()}`);});
        page.on('dialog',async dialog=> {if(dialog.type()==='alert')alerts.push(dialog.message());await dialog.accept();});
        await page.goto(host.url);await ready(page);
        const save=async()=> {
            const before=host.writes;const alertCount=alerts.length;
            await page.evaluate(()=>document.getElementById('metadata-publisher-browser-save').click());
            await page.waitForFunction(()=>document.getElementById('cover')?.classList.contains('hidden'),null,{timeout:120000});
            // The UI cover selector is implementation-specific; also verify actual acknowledgment.
            await assertEventually(()=>{if(alerts.length>alertCount)throw new Error(alerts.at(-1));return host.writes>before && host.saved.length>0;});
            await assertEventually(async()=> {try {await invoke(page,'get-xmlcodebook');return true;}catch{return false;}});
            return host.saved;
        };
        const result=await exercise(page,save,xml,expected);
        checkResult(await invoke(page,'update-dataset-cell',1,'text','HTTP pending'));
        const pending=host.hold();host.fail=true;
        await page.evaluate(()=>document.getElementById('metadata-publisher-browser-save').click());await pending;
        await assert.rejects(invoke(page,'update-dataset-cell',1,'text','late edit'),/being prepared/);
        assert.equal((await load(page,'overlap.xml',xml)).ok,false);
        host.resume();await assertEventually(()=>alerts.some(message=>message.includes('deliberate host write failure')));
        assert.equal(checkResult(await invoke(page,'get-dataset-content',1,1,2,1)).rows[0][0].raw,'HTTP pending');
        host.fail=false;await save();
        checkResult(await load(page,'study.sav',sav));result.sav=checkResult(await invoke(page,'get-dataset-content',1,4,1,5));
        assert.deepEqual(await invoke(page,'get-variable-names'),expected.names);
        result.savMetadata=await invoke(page,'get-variable-meta-batch',expected.names);
        assert.equal(result.savMetadata.length,5);
        assert.equal(result.sav.rows[0][1].raw,'România');
        const foreignIds=result.savMetadata.map(row=>row.id);
        result.savMetadata=foreignMetadata(result.savMetadata);
        const foreignSaved=await save();
        checkResult(await load(page,'foreign-reopened.xml',Buffer.from(foreignSaved)));
        assert.deepEqual(checkResult(await invoke(page,'get-dataset-content',1,4,1,5)),result.sav);
        const reopenedForeignMetadata=await invoke(page,'get-variable-meta-batch',expected.names);
        assert.deepEqual(reopenedForeignMetadata.map(row=>row.id),foreignIds);
        result.savReopenedMetadata=foreignMetadata(reopenedForeignMetadata);
        assert.deepEqual(errors,[]);assert.deepEqual(failures,[]);
        result.scale=await exerciseScale(page,save,scale);
        console.log('[parity] WebR full handlers, all cells/metadata, failed-load rollback, edited-label/data reopen, HTTP save acknowledgment/failure and overlaps passed; no page errors or asset failures.');
        return result;
    } finally {await browser.close();await host.close();}
}
// Use a real browser file handle from the origin-private filesystem. Only
// the picker UI is substituted; createWritable/write/close/getFile are real.
async function browserFileHandle(xml,expected) {
    const host=await portalServer({persistence:false});
    const browser=await chromium.launch({headless:true,
        ...(process.env.MP_CHROMIUM_PATH?{executablePath:process.env.MP_CHROMIUM_PATH}:{}),
        args:process.env.MP_SMOKE_NO_SANDBOX==='1'?['--no-sandbox']:[]});
    try {
        const page=await browser.newPage();const alerts=[];let canceled=false;let downloads=0;
        page.on('download',()=>downloads++);
        page.on('dialog',async dialog=> {
            if(dialog.type()==='confirm'){canceled=true;await dialog.dismiss();}
            else {alerts.push(dialog.message());await dialog.accept();}
        });
        await page.goto(host.url);await ready(page);checkResult(await load(page,'study.xml',xml));
        await page.evaluate(async()=> {
            const directory=await navigator.storage.getDirectory();
            const handle=await directory.getFileHandle('parity-saved.xml',{create:true});
            window.smokeDenied=false;
            window.showSaveFilePicker=async()=>({createWritable:async()=> {
                if(window.smokeDenied)throw new DOMException('Permission denied for selected file','NotAllowedError');
                return handle.createWritable();
            }});
        });
        const readSaved=()=>page.evaluate(async()=> (await (await (await navigator.storage.getDirectory()).getFileHandle('parity-saved.xml')).getFile()).text());
        await page.evaluate(()=>document.getElementById('metadata-publisher-browser-save-as').click());
        await assertEventually(async()=> (await readSaved()).includes('<codeBook'));
        await assertEventually(async()=> {try{await invoke(page,'get-xmlcodebook');return true;}catch{return false;}});
        checkResult(await invoke(page,'update-variable-meta','decimal',{label:'Permission test România'}));
        const before=await readSaved();await page.evaluate(()=>{window.smokeDenied=true;document.getElementById('metadata-publisher-browser-save').click();});
        await assertEventually(()=>alerts.some(message=>message.includes('Permission denied')));
        assert.equal(await readSaved(),before);assert.equal(downloads,0,'denied writes must not silently download another file');
        await page.evaluate(()=>document.getElementById('metadata-publisher-browser-new').click());
        await assertEventually(()=>canceled);assert.deepEqual(await invoke(page,'get-variable-names'),expected.names);
        await page.evaluate(()=>{window.smokeDenied=false;document.getElementById('metadata-publisher-browser-save').click();});
        await assertEventually(async()=> (await readSaved()).includes('Permission test România'));
        const saved=await readSaved();await page.reload();await ready(page);assert.equal(await readSaved(),saved);
        checkResult(await load(page,'file-handle-reopened.xml',Buffer.from(saved)));
        assert.equal((await invoke(page,'get-variable-meta-batch',expected.names)).find(row=>row.name==='decimal').label,'Permission test România');
        console.log('[parity] Real browser file-handle write, denial without download, dirty-state cancellation, permission retry and durable reopen passed.');
    } finally {await browser.close();await host.close();}
}
async function assertEventually(check) {
    const end=Date.now()+120000;
    while(Date.now()<end){if(await check())return;await new Promise(resolve=>setTimeout(resolve,50));}
    throw new Error('Timed out waiting for acknowledged operation');
}

// The pending marker is the transaction boundary: until completion is durable,
// restart restores the prior edited document. After completion it must not do so.
const recoveryBoundaries = ['snapshot-published', 'before-completion', 'after-completion'];
async function nativeCrashRecovery(tmp,xml,expected) {
    for (const boundary of recoveryBoundaries) await nativeCrashAtBoundary(tmp,xml,expected,boundary);
}
async function nativeCrashAtBoundary(tmp,xml,expected,boundary) {
    console.log(`[parity] Checking native interruption at ${boundary}.`);
    const env={...process.env,NODE_ENV:'test',MP_UNATTENDED:'1'};delete env.ELECTRON_RUN_AS_NODE;
    const packaged=process.env.MP_PARITY_ELECTRON_PATH;
    const launch=()=>_electron.launch({executablePath:packaged||require('electron'),cwd:root,timeout:60000,
        args:[...(process.env.MP_SMOKE_NO_SANDBOX==='1'?['--no-sandbox']:[]),...(packaged?[]:['.']),`--user-data-dir=${path.join(tmp,`recovery-electron-${boundary}`)}`],env});
    let app=await launch();
    try {
        let page=await readyBackgroundWindow(app);
        await app.evaluate(({dialog})=>{dialog.showMessageBoxSync=()=>1;dialog.showErrorBox=()=>{};});
        checkResult(await load(page,'study.xml',xml));
        checkResult(await invoke(page,'update-dataset-cell',1,'text','Unsaved crash recovery România'));
        checkResult(await invoke(page,'update-variable-meta','decimal',{label:'Unsaved recovery label România'}));
        const before=checkResult(await invoke(page,'get-dataset-content',1,4,1,5));
        const info=await app.evaluate(async({app},boundary)=> {
            const requireMain=process.getBuiltinModule('module').createRequire(app.getAppPath()+'/dist/main.js');
            const cdb=requireMain('./modules/metadata/codebook');
            const nativeFs=process.getBuiltinModule('fs');const rename=nativeFs.promises.rename;
            let markers=0;
            nativeFs.promises.rename=async(...args)=> {
                const marker=args[1].endsWith('document-recovery'+process.getBuiltinModule('path').sep+'pending.json');
                if(marker)markers++;
                const selected=marker && markers===(boundary==='snapshot-published'?1:2);
                const stop=async()=>{globalThis.recoveryBoundaryReached=true;await new Promise(()=>{});};
                if(selected && boundary==='before-completion')await stop();
                await rename(...args);
                if(selected && boundary!=='before-completion')await stop();
            };
            return {savePath:cdb.getLoadedCodebookSavePath(),exportHint:cdb.getLoadedCodebookExportHintPath(),importSource:cdb.getLoadedCodebookImportSource()};
        },boundary);
        const replacing=load(page,'replacement.xml',xml).catch(()=>null);
        await assertEventually(()=>app.evaluate(()=>globalThis.recoveryBoundaryReached===true));
        const recordPath=path.join(tmp,`recovery-electron-${boundary}/document-recovery/pending.json`);
        assert.equal(Boolean(JSON.parse(await fs.readFile(recordPath,'utf8')).committed),boundary==='after-completion');
        console.log(`[parity] Native ${boundary} reached; terminating the application.`);
        app.process().kill('SIGKILL');await replacing;await app.close().catch(()=>{});
        app=await launch();page=await readyBackgroundWindow(app);
        if(boundary==='after-completion') {
            assert.deepEqual(await invoke(page,'get-variable-names'),[], 'a completed replacement must not resurrect discarded edits');
            checkResult(await load(page,'fresh-study.xml',xml));
            assert.deepEqual(checkResult(await invoke(page,'get-dataset-content',1,4,1,5)).rows,expectedRows(expected.content));
            console.log('[parity] Native restart ignored the completed snapshot and accepted a fresh document.');
            return;
        }
        await assertEventually(async()=> {try{await fs.access(recordPath);return false;}catch{return true;}});
        assert.deepEqual(checkResult(await invoke(page,'get-dataset-content',1,4,1,5)),before);
        assert.equal((await invoke(page,'get-variable-meta-batch',expected.names)).find(row=>row.name==='decimal').label,'Unsaved recovery label România');
        const restored=await app.evaluate(({app})=> {
            const requireMain=process.getBuiltinModule('module').createRequire(app.getAppPath()+'/dist/main.js');
            const cdb=requireMain('./modules/metadata/codebook');
            return {dirty:cdb.isCodebookDirty(),savePath:cdb.getLoadedCodebookSavePath(),exportHint:cdb.getLoadedCodebookExportHintPath(),importSource:cdb.getLoadedCodebookImportSource()};
        });
        assert.deepEqual(restored,{...info,dirty:true});
        await assert.rejects(fs.access(recordPath));
        console.log('[parity] A fresh native process recovered unsaved cells, labels, dirty state and Save paths after an interrupted replacement.');
        await app.evaluate(({dialog})=>{dialog.showMessageBoxSync=()=>1;});await app.close();
        const invalidRecord=recordPath;
        await fs.writeFile(invalidRecord,'{"version":0}');
        app=await launch();page=await readyBackgroundWindow(app);
        const refused=await load(page,'must-not-overwrite.xml',xml);
        assert.equal(refused.ok,false,'an invalid recovery record must block replacement');
        assert.equal(await fs.readFile(invalidRecord,'utf8'),'{"version":0}');
        console.log('[parity] Invalid recovery evidence is retained and blocks replacement.');
    } finally {await app.evaluate(({dialog})=>{dialog.showMessageBoxSync=()=>1;}).catch(()=>{});await app.close().catch(()=>{});}
}

async function browserCrashRecovery(xml,expected) {
    for (const boundary of recoveryBoundaries) await browserCrashAtBoundary(xml,expected,boundary);
}
async function browserCrashAtBoundary(xml,expected,boundary) {
    console.log(`[parity] Checking WebR interruption at ${boundary}.`);
    const host=await portalServer({persistence:false});
    let browser;
    try {
        browser=await chromium.launch({headless:true,...(process.env.MP_CHROMIUM_PATH?{executablePath:process.env.MP_CHROMIUM_PATH}:{}),args:process.env.MP_SMOKE_NO_SANDBOX==='1'?['--no-sandbox']:[]});
        const page=await browser.newPage();page.on('dialog',dialog=>dialog.accept());
        await page.goto(host.url);await ready(page);checkResult(await load(page,'study.xml',xml));
        checkResult(await invoke(page,'update-dataset-cell',1,'text','Unsaved browser recovery România'));
        checkResult(await invoke(page,'update-variable-meta','decimal',{label:'Unsaved browser label România'}));
        const before=checkResult(await invoke(page,'get-dataset-content',1,4,1,5));
        await page.evaluate(boundary=> {
            const create=FileSystemFileHandle.prototype.createWritable;
            let markers=0;
            FileSystemFileHandle.prototype.createWritable=async function(...args) {
                const writable=await create.apply(this,args);
                if(this.name==='pending.json') {
                    const close=writable.close.bind(writable);
                    const selected=++markers===(boundary==='snapshot-published'?1:2);
                    const stop=async()=>{window.recoveryBoundaryReached=true;await new Promise(()=>{});};
                    writable.close=async()=>{
                        if(selected && boundary==='before-completion')await stop();
                        await close();
                        if(selected && boundary!=='before-completion')await stop();
                    };
                }
                return writable;
            };
        },boundary);
        const replacing=load(page,'replacement.xml',xml).catch(()=>null);
        await page.waitForFunction(()=>window.recoveryBoundaryReached===true,null,{timeout:120000});
        const committed=await page.evaluate(async()=>{
            const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('metadata-publisher-document-recovery');
            return Boolean(JSON.parse(await (await (await dir.getFileHandle('pending.json')).getFile()).text()).committed);
        });
        assert.equal(committed,boundary==='after-completion');
        await page.reload();await replacing;await ready(page);
        if(boundary==='after-completion') {
            assert.deepEqual(await invoke(page,'get-variable-names'),[], 'a completed replacement must not resurrect discarded edits');
            checkResult(await load(page,'fresh-study.xml',xml));
            assert.deepEqual(checkResult(await invoke(page,'get-dataset-content',1,4,1,5)).rows,expectedRows(expected.content));
            console.log('[parity] WebR restart ignored the completed snapshot and accepted a fresh document.');
            return;
        }
        assert.deepEqual(checkResult(await invoke(page,'get-dataset-content',1,4,1,5)),before);
        assert.equal((await invoke(page,'get-variable-meta-batch',expected.names)).find(row=>row.name==='decimal').label,'Unsaved browser label România');
        await page.evaluate(async()=> {
            const root=await navigator.storage.getDirectory();
            for(const name of ['metadata-publisher-document-recovery','metadata-publisher-checkpoints']) {
                const dir=await root.getDirectoryHandle(name);
                for await(const entry of dir.values())throw new Error('Unreleased recovery file: '+entry.name);
            }
        });
        console.log('[parity] A reloaded WebR portal recovered unsaved cells and labels from private files and released its checkpoints.');
    } finally {await browser?.close();await host.close();}
}
(async()=> {
    const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'mp-parity-'));
    try {
        const xml=await fs.readFile(path.join(fixtureDir,'study.xml'));const sav=await fs.readFile(path.join(fixtureDir,'study.sav'));
        const expected=JSON.parse(await fs.readFile(path.join(fixtureDir,'expected.json'),'utf8'));
        if(process.argv.includes('--recovery-only')) {
            if(!process.argv.includes('--web-only'))await nativeCrashRecovery(tmp,xml,expected);
            if(!process.argv.includes('--native-only'))await browserCrashRecovery(xml,expected);
            return;
        }
        const runtime=path.join(root,'R-runtime');
        const candidates=process.platform==='win32'?['bin/Rterm.exe','bin/x64/Rterm.exe','bin/R.exe','bin/x64/R.exe']:['bin/R'];
        let executable;for(const name of candidates){try{await fs.access(path.join(runtime,name));executable=path.join(runtime,name);break;}catch{}}
        const generated=spawnSync(executable,['--vanilla','--slave','-f','tests/runtime-scale-fixture.R','--args',tmp],{cwd:root,encoding:'utf8',timeout:120000,
            env:{...process.env,R_HOME:runtime,R_LIBS_SITE:path.join(runtime,'library'),R_LIBS_USER:path.join(runtime,'library'),LD_LIBRARY_PATH:[path.join(runtime,'lib'),process.env.LD_LIBRARY_PATH].filter(Boolean).join(path.delimiter)}});
        if(generated.error)throw generated.error;if(generated.status!==0)throw new Error(generated.stderr||generated.stdout);
        const scale={xml:await fs.readFile(path.join(tmp,'scale.xml')),info:JSON.parse(await fs.readFile(path.join(tmp,'scale.json'),'utf8'))};
        const n=process.argv.includes('--web-only')?null:await native(tmp,xml,expected,sav,scale);
        if(n)await nativeCrashRecovery(tmp,xml,expected);
        if(process.argv.includes('--native-only')) {console.log('[parity] Native workflow checks passed (WebR comparison not run).');return;}
        const w=await web(xml,expected,sav,scale);
        if(n)assert.deepEqual(w,n);await browserFileHandle(xml,expected);await browserCrashRecovery(xml,expected);console.log(n?'[parity] Native and WebR results match for every fixture column and cell.':'[parity] WebR workflow checks passed (native comparison not run).');
    } finally {await fs.rm(tmp,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
