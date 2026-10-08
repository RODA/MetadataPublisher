#!/usr/bin/env node
/** Verifies browser virtual filesystem stream compatibility. */

const assert = require('node:assert/strict');
const test = require('node:test');

const fsMock = require('../dist/modules/storage/fsMock');

// Exercise the actual exporter against the browser filesystem adapter.
const Module = require('node:module');
const originalLoad = Module._load;
let writeReadableStreamToPathAtomic;
let rebuildShadowXml;
let readFragmentUtf8;
try {
    Module._load = function(request, parent, ...rest) {
        if (request === 'fs' && /[\\/]dist[\\/]/.test(parent?.filename || '')) return fsMock;
        return originalLoad.call(this, request, parent, ...rest);
    };
    ({ writeReadableStreamToPathAtomic } = require('../dist/modules/metadata/io/codebookExport'));
    ({ rebuildShadowXml, readFragmentUtf8 } = require('../dist/modules/metadata/fragments/shadowXml'));
} finally { Module._load = originalLoad; }

test('virtual read streams support incremental async iteration', async () => {
    fsMock.writeFileSync('/virtual/study.xml', new TextEncoder().encode('<codeBook/>'));
    const chunks = [];
    for await (const chunk of fsMock.createReadStream('/virtual/study.xml')) chunks.push(chunk);
    assert.equal(new TextDecoder().decode(chunks[0]), '<codeBook/>');
});

test('shared shadow rebuilding preserves UTF-8 byte offsets and unchanged large source ranges in the browser', async () => {
    const prefix = `<codeBook><stdyDscr>${'România '.repeat(12000)}</stdyDscr><dataDscr>`;
    const variable = '<var name="vote"><labl>Vot</labl></var>';
    const suffix = '</dataDscr><otherMat>Încheiere</otherMat></codeBook>';
    const source = prefix + variable + suffix;
    const sourcePath = '/virtual/shadow-source.xml';
    const outPath = '/virtual/shadow-result.xml';
    const bytes = new TextEncoder().encode(source);
    fsMock.writeFileSync(sourcePath, bytes);
    bytes.fill(0); // The adapter must own bytes written by reusable buffers.
    const start = new TextEncoder().encode(prefix).length;
    const end = start + new TextEncoder().encode(variable).length;
    const index = { vars: new Map([['vote', { start, end, prefix: '' }]]) };
    await rebuildShadowXml({sourcePath, outPath, index,
        overrides: new Map([['vote', {xml:'<var name="vote"><labl>Changed România</labl></var>',prefix:''}]])});
    assert.equal(await fsMock.promises.readFile(outPath,'utf8'), prefix + '<var name="vote"><labl>Changed România</labl></var>' + suffix);
    const stats = await fsMock.promises.stat(sourcePath);
    assert.equal(stats.size,new TextEncoder().encode(source).length);
    assert.equal(stats.isFile(),true);
    assert.equal(stats.isDirectory(),false);
    assert.equal(fsMock.existsSync('/virtual/./shadow-source.xml'),true);
    assert.equal(fsMock.existsSync(outPath+'.tmp'),false);
});

test('virtual file handles fail on open and reject reads after close', async () => {
    await assert.rejects(fsMock.promises.open('/virtual/missing-handle.xml','r'),{code:'ENOENT'});
    fsMock.writeFileSync('/virtual/handle.xml','România');
    const handle=await fsMock.promises.open('/virtual/handle.xml','r');
    const bytes=new Uint8Array(12);
    const result=await handle.read(bytes,2,3,2);
    assert.equal(result.bytesRead,3);
    assert.deepEqual(bytes.slice(2,5),new TextEncoder().encode('România').slice(2,5));
    await handle.close();
    await assert.rejects(handle.read(bytes,0,1,0),/closed/);
});

test('shared fragment reads handle short reads without Node Buffer', async () => {
    const source='Before<var>România 🙂</var>After';
    const prefix=new TextEncoder().encode('Before').length;
    const end=new TextEncoder().encode('Before<var>România 🙂</var>').length;
    fsMock.writeFileSync('/virtual/short-reads.xml',source);
    const open=fsMock.promises.open;
    const buffer=global.Buffer;
    try {
        fsMock.promises.open=async(...args)=> {
            const handle=await open(...args);
            const read=handle.read;
            handle.read=(bytes,offset,length,position)=>read(bytes,offset,Math.min(length,2),position);
            return handle;
        };
        global.Buffer=undefined;
        assert.equal(await readFragmentUtf8('/virtual/short-reads.xml',prefix,end),'<var>România 🙂</var>');
        await assert.rejects(readFragmentUtf8('/virtual/short-reads.xml',0,1000),/Unexpected end/);
    } finally {fsMock.promises.open=open;global.Buffer=buffer;}
});

test('shadow failure closes streams and preserves the previous destination', {timeout:3000}, async () => {
    fsMock.writeFileSync('/virtual/shadow-failed.xml','<codeBook/>');
    fsMock.writeFileSync('/virtual/shadow-old.xml','previous');
    await assert.rejects(rebuildShadowXml({sourcePath:'/virtual/shadow-failed.xml',outPath:'/virtual/shadow-old.xml',
        index:{vars:new Map([['broken',{start:100,end:120,prefix:''}]])},overrides:new Map()}),/Unexpected end/);
    assert.equal(fsMock.readFileSync('/virtual/shadow-old.xml','utf8'),'previous');
    assert.equal(fsMock.existsSync('/virtual/shadow-old.xml.tmp'),false);
});

test('shared atomic exporter completes browser writes and publishes the final rename', { timeout: 3000 }, async () => {
    const published = [];
    fsMock.registerWriteHook((path, data) => {
        if (path === '/virtual/atomic-parity.xml') published.push(new TextDecoder().decode(data));
    });
    const xml = '<codeBook>România &amp; quoted</codeBook>';
    const stream = new ReadableStream({ start(controller) {
        controller.enqueue(xml.slice(0, 10));
        controller.enqueue(new TextEncoder().encode(xml.slice(10)));
        controller.close();
    } });
    await writeReadableStreamToPathAtomic(stream, '/virtual/atomic-parity.xml');
    assert.equal(fsMock.readFileSync('/virtual/atomic-parity.xml', 'utf8'), xml);
    assert.deepEqual(published, [xml]);
});

test('a failed stream leaves the previous browser destination intact', { timeout: 3000 }, async () => {
    fsMock.writeFileSync('/virtual/failed-parity.xml', 'previous');
    const stream = new ReadableStream({ pull(controller) { controller.error(new Error('source failed')); } });
    await assert.rejects(writeReadableStreamToPathAtomic(stream, '/virtual/failed-parity.xml'), /source failed/);
    assert.equal(fsMock.readFileSync('/virtual/failed-parity.xml', 'utf8'), 'previous');
});

test('exclusive virtual write streams report completion failure without overwriting', async () => {
    fsMock.writeFileSync('/virtual/exclusive-parity.xml', 'previous');
    const writer = fsMock.createWriteStream('/virtual/exclusive-parity.xml', { flags: 'wx' });
    writer.on('error', () => {});
    await assert.rejects(new Promise((resolve, reject) => {
        writer.end('replacement', error => error ? reject(error) : resolve());
    }), /EEXIST/);
    assert.equal(writer.closed, true);
    assert.equal(fsMock.readFileSync('/virtual/exclusive-parity.xml', 'utf8'), 'previous');
});
