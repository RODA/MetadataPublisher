const test = require('node:test');
const assert = require('node:assert/strict');
const { createWebRBackend } = require('../dist/modules/backend/webRBackend');

test('R commands and metadata commands share an ordered queue', async () => {
    const backend = createWebRBackend();
    const starts = [];
    let release;
    backend.ensureReady = async () => 'ready';
    backend.webR = { evalRString: async command => {
        starts.push(command);
        if (starts.length === 1) await new Promise(resolve => { release = resolve; });
        return '{"ok":true,"result":1}';
    }, close() {} };
    const first = backend.run('first()');
    const second = backend.runMetadataCommand({ kind: 'list-variable-names' });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(starts.length, 1);
    release();
    assert.equal((await first).ok, true);
    assert.equal((await second).ok, true);
    assert.equal(starts.length, 2);
    backend.shutdown();
});

test('shutdown rejects old replies and queued commands', async () => {
    const backend = createWebRBackend();
    let release;
    let starts = 0;
    backend.ensureReady = async () => 'ready';
    backend.webR = { evalRString: async () => {
        starts++;
        await new Promise(resolve => { release = resolve; });
        return '{"ok":true,"result":1}';
    }, close() {} };
    const first = backend.run('first()');
    const second = backend.run('second()');
    await new Promise(resolve => setImmediate(resolve));
    backend.shutdown();
    release();
    assert.equal((await first).ok, false);
    assert.equal((await second).ok, false);
    assert.equal(starts, 1);
});

test('WebR exports an absent dataset as an empty stream without reading a nonexistent file', async t => {
    const backend = createWebRBackend();
    t.after(() => backend.shutdown());
    backend.ensureReady = async () => 'ready';
    backend.webR = { evalRString: async () => '{"ok":true,"result":{"written":false,"bytes":0}}',
        FS: { readFile: () => assert.fail('absent dataset has no output file'), unlink: async () => {} }, close() {} };
    const result = await backend.getEmbeddedDataset();
    assert.equal(result.ok, true);
    assert.deepEqual(await result.stream.getReader().read(), { done: true, value: undefined });
});

test('binary loads, exports and ordinary commands share one queue and own transferred bytes', async t => {
    const backend = createWebRBackend();
    t.after(()=>backend.shutdown());
    backend.ensureReady=async()=> 'ready';
    let release;
    const calls=[];
    let saved;
    backend.webR={close(){},FS:{writeFile:async(_path,bytes,flags)=>{saved=flags==='a'?Uint8Array.from([...saved,...bytes]):bytes.slice();calls.push('write');},
        readFile:async()=>saved,unlink:async()=>{}},evalRString:async command=>{
        calls.push(command);
        return '{"ok":true,"result":{"written":true}}';
    }};
    let step=0;
    const reused=Uint8Array.of(1,2);
    const stream=new ReadableStream({async pull(controller){
        if(step++===0){controller.enqueue(reused);await new Promise(resolve=>{release=resolve;});}
        else if(step===2){reused.set([3,4]);controller.enqueue(reused);}
        else controller.close();
    }});
    const load=backend.loadEmbeddedDataset(stream);
    const ordinary=backend.run('after_load()');
    const exported=backend.getEmbeddedDataset();
    await new Promise(resolve=>setImmediate(resolve));
    assert.ok(calls.length>0);
    assert.ok(calls.every(call=>call==='write'),'R must wait until the entire source is written');
    release();
    assert.equal((await load).ok,true);
    assert.equal((await ordinary).ok,true);
    const result=await exported;
    assert.equal(result.ok,true);
    assert.deepEqual((await result.stream.getReader().read()).value,Uint8Array.of(1,2,3,4));
    assert.ok(calls.findIndex(call=>/after_load/.test(call))>calls.findIndex(call=>/load-embedded-dataset-binary-file/.test(call)));
});

test('shutdown during binary transfer never sends bytes or commands to the replacement runtime', async t => {
    const backend=createWebRBackend();t.after(()=>backend.shutdown());
    backend.ensureReady=async()=> 'ready';
    let release;
    const old={close(){},FS:{writeFile:async()=>{},unlink:async()=>{}},evalRString:()=>assert.fail('stale load must not run')};
    backend.webR=old;
    const stream=new ReadableStream({start(controller){release=()=>{controller.enqueue(Uint8Array.of(1));controller.close();};}});
    const loading=backend.loadEmbeddedDataset(stream);
    await new Promise(resolve=>setImmediate(resolve));
    backend.shutdown();
    backend.webR={close(){},FS:{writeFile:()=>assert.fail('new runtime must not receive old bytes'),unlink:()=>assert.fail('new runtime must not receive old cleanup')}};
    release();
    assert.equal((await loading).ok,false);
});

test('a core initialized after shutdown is closed before the replacement generation starts', async t => {
    const backend=createWebRBackend();t.after(()=>backend.shutdown());
    const closed=[];
    let release;
    let count=0;
    backend.preparePackageLibrary=async()=>({});backend.fetchHelperScripts=async()=>({});
    backend.loadPackageDependencies=async()=>{};backend.sourceHelperScripts=async()=>{};
    backend.hasMetadataCommandRunner=async()=>true;
    backend.createInitializedWebR=async()=>{
        const id=++count;
        if(id===1) await new Promise(resolve=>{release=resolve;});
        return {close(){closed.push(id);},evalRVoid:async()=>{}};
    };
    const first=backend.ensureReady();
    await new Promise(resolve=>setImmediate(resolve));
    backend.shutdown();const second=backend.ensureReady();
    release();
    assert.equal(await first,'refused');assert.equal(await second,'ready');
    assert.deepEqual(closed,[1]);assert.equal(count,2);
});

test('WebR refuses an initialized core with an outdated package contract',async()=>{
    const backend=createWebRBackend();let closed=false;
    backend.preparePackageLibrary=async()=>({});backend.fetchHelperScripts=async()=>({});
    backend.loadPackageDependencies=async()=>{};backend.sourceHelperScripts=async()=>{};backend.hasMetadataCommandRunner=async()=>true;
    backend.createInitializedWebR=async()=>({close(){closed=true;},evalRVoid:async expression=>{
        assert.match(expression,/packageVersion\("DDIwR"\)/);assert.match(expression,/>= "0.22"/);
        assert.match(expression,/metadataSweepCapture/);throw new Error('DDIwR 0.21 cannot satisfy the API');
    }});
    assert.equal(await backend.ensureReady(),'refused');assert.equal(closed,true);
});
