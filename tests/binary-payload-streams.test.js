/** Verifies binary dataset streaming across backend and storage boundaries. */

const assert = require('node:assert/strict');
const test = require('node:test');

const {
    createBase64DecodeStream,
    createBase64EncodeStream,
} = require('../dist/modules/metadata/io/base64Streams');
const {
    loadCodebookXmlStreamResultWithDeps,
    loadCodebookXmlStreamWithDeps,
} = require('../dist/modules/metadata/io/codebookLoad');

const readBytes = async (stream) => {
    const reader = stream.getReader();
    const chunks = [];
    let length = 0;
    try {
        while (true) {
            const next = await reader.read();
            if (next.done) break;
            chunks.push(next.value);
            length += next.value.length;
        }
    } finally {
        reader.releaseLock();
    }
    const output = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
        output.set(chunk, offset);
        offset += chunk.length;
    }
    return output;
};

const readText = async (stream) => {
    const reader = stream.getReader();
    let output = '';
    try {
        while (true) {
            const next = await reader.read();
            if (next.done) break;
            output += next.value;
        }
    } finally {
        reader.releaseLock();
    }
    return output;
};

test('base64 stream codecs preserve binary bytes across irregular chunks', async () => {
    const input = Uint8Array.from({ length: 4099 }, (_value, index) => index % 256);
    let offset = 0;
    const binaryStream = new ReadableStream({
        pull(controller) {
            if (offset >= input.length) {
                controller.close();
                return;
            }
            const size = (offset % 17) + 1;
            controller.enqueue(input.slice(offset, offset + size));
            offset += size;
        },
    });
    const encoded = await readText(binaryStream.pipeThrough(createBase64EncodeStream()));
    assert.equal(encoded, Buffer.from(input).toString('base64'));

    let textOffset = 0;
    const base64Stream = new ReadableStream({
        pull(controller) {
            if (textOffset >= encoded.length) {
                controller.close();
                return;
            }
            const size = (textOffset % 23) + 1;
            controller.enqueue(encoded.slice(textOffset, textOffset + size));
            textOffset += size;
        },
    });
    assert.deepEqual(
        await readBytes(base64Stream.pipeThrough(createBase64DecodeStream())),
        input
    );
});

test('stream codebook load decodes embedded base64 directly into backend binary input', async () => {
    const expected = Uint8Array.from([0, 1, 2, 127, 128, 254, 255]);
    const payload = Buffer.from(expected).toString('base64');
    const xml = [
        '<codeBook><fileDscr>',
        '<notes ID="rawdata" subject="R dataset, serialized gzip">',
        payload.slice(0, 5), '\n', payload.slice(5),
        '</notes></fileDscr></codeBook>',
    ].join('');
    let loadedBytes = null;
    const backend = {
        mode: 'web',
        capabilities: {
            supportsHostMounts: false,
            supportsLocalFilesystem: false,
            supportsBinaryPayloads: true,
        },
        ensureReady: async () => 'ready',
        run: async () => ({ ok: true, result: 'xml' }),
        runMetadataCommand: async request => ({ ok: true, ...(request.kind === 'get-dataset-origin' ? {result:'xml'} : {}) }),
        getEmbeddedDataset: async () => ({ok:true,stream:new Blob([]).stream()}),
        loadEmbeddedDataset: async (stream) => {
            loadedBytes = await readBytes(stream);
            return { ok: true };
        },
    };
    const tree = await loadCodebookXmlStreamWithDeps(
        backend,
        new Blob([xml]).stream(),
        { appVersion: 'test', getDdiElement: () => null }
    );

    assert.deepEqual(loadedBytes, expected);
    assert.equal(tree.name, 'codeBook');
    assert.equal(tree.dataset_missing, false);
    assert.equal(JSON.stringify(tree).includes(payload), false);
});

test('stream codebook load result reports backend readiness failures', async () => {
    const result = await loadCodebookXmlStreamResultWithDeps(
        {
            mode: 'web',
            capabilities: {
                supportsHostMounts: false,
                supportsLocalFilesystem: false,
                supportsBinaryPayloads: true,
            },
            ensureReady: async () => 'refused',
            run: async () => assert.fail('run should not be called when backend is refused'),
        },
        new Blob(['<codeBook/>']).stream(),
        { appVersion: 'test', getDdiElement: () => null }
    );

    assert.deepEqual(result, {
        ok: false,
        reason: 'backend-not-ready',
        error: 'Backend is not ready.',
    });
});

test('stream codebook load result reports embedded dataset load failures', async () => {
    const xml = [
        '<codeBook><fileDscr>',
        '<notes ID="rawdata" subject="R dataset, serialized gzip">QUJD</notes>',
        '</fileDscr></codeBook>',
    ].join('');
    const result = await loadCodebookXmlStreamResultWithDeps(
        {
            mode: 'web',
            capabilities: {
                supportsHostMounts: false,
                supportsLocalFilesystem: false,
                supportsBinaryPayloads: true,
            },
            ensureReady: async () => 'ready',
            run: async () => ({ ok: true, result: 'xml' }),
            runMetadataCommand: async request => ({ ok: true, ...(request.kind === 'get-dataset-origin' ? {result:'xml'} : {}) }),
        getEmbeddedDataset: async () => ({ok:true,stream:new Blob([]).stream()}),
            loadEmbeddedDataset: async (stream) => {
                const bytes = await readBytes(stream);
                return bytes.length ? { ok: false, error: 'synthetic embedded load failure' } : {ok:true};
            },
        },
        new Blob([xml]).stream(),
        { appVersion: 'test', getDdiElement: () => null }
    );

    assert.deepEqual(result, {
        ok: false,
        reason: 'xml-load-failed',
        error: 'synthetic embedded load failure',
    });
});

// The actual stream loader is also the storage loader, so a failure after data
// transfer must restore edited bytes and origin before another request runs.
test('failed stream loads restore exact previous bytes and origin, including malformed trailing XML', async () => {
    let bytes = Uint8Array.from([9, 8, 7]);
    let origin = 'foreign';
    let loads = 0;
    const backend = {
        mode:'web', capabilities:{supportsBinaryPayloads:true}, ensureReady:async()=> 'ready',
        run: async()=>({ok:true,result:origin}),
        runMetadataCommand:async request=> { if(request.kind==='get-dataset-origin')return {ok:true,result:origin};if (request.kind === 'set-dataset-origin') origin = request.origin; return {ok:true}; },
        getEmbeddedDataset:async()=>({ok:true,stream:new Blob([bytes]).stream()}),
        loadEmbeddedDataset:async stream=> {
            const incoming = await readBytes(stream);
            loads++;
            bytes = incoming;
            if (incoming[0] === 65) return {ok:false,error:'invalid serialization'};
            return {ok:true};
        },
    };
    for (const xml of [
        '<codeBook><fileDscr><notes ID="rawdata" subject="R dataset, serialized gzip">QUJD</notes></fileDscr></codeBook>',
        '<codeBook><fileDscr><notes ID="rawdata" subject="R dataset, serialized gzip">QUJD</notes></fileDscr></wrong>',
        '<wrong/>',
    ]) {
        const result = await loadCodebookXmlStreamResultWithDeps(backend,new Blob([xml]).stream(),{appVersion:'test',getDdiElement:()=>null});
        assert.equal(result.ok,false);
        assert.deepEqual(bytes,Uint8Array.from([9,8,7]));
        assert.equal(origin,'foreign');
    }
    assert.ok(loads >= 3);
});

test('origin update failures abort stream loading and restore the previous dataset contract',async()=>{
    let failed=false,loads=0;
    const backend={mode:'web',capabilities:{supportsBinaryPayloads:true},ensureReady:async()=> 'ready',
        runMetadataCommand:async request=>{
            if(request.kind==='get-dataset-origin')return {ok:true,result:'foreign'};
            if(request.kind==='set-dataset-origin'&&!failed){failed=true;return {ok:false,error:'origin write failed'};}
            return {ok:true};
        },getEmbeddedDataset:async()=>({ok:true,stream:new Blob([Uint8Array.of(9,8)]).stream()}),
        loadEmbeddedDataset:async stream=>{assert.deepEqual(await readBytes(stream),Uint8Array.of(9,8));loads++;return {ok:true};}
    };
    const result=await loadCodebookXmlStreamResultWithDeps(backend,new Blob(['<codeBook/>']).stream(),{appVersion:'test',getDdiElement:()=>null});
    assert.equal(result.ok,false);assert.match(result.error,/origin write failed/);assert.equal(loads,1);
});

test('Base64 padding terminates the payload across chunk boundaries', async () => {
    for (const chunks of [['QQ=A'], ['QQ==AAAA'], ['QQ=', '=A'], ['QQ==', 'AAAA']]) {
        const source = new ReadableStream({ start(controller) {
            for (const chunk of chunks) controller.enqueue(chunk);
            controller.close();
        } });
        await assert.rejects(readBytes(source.pipeThrough(createBase64DecodeStream())), /padding/);
    }
});

test('an early binary backend refusal releases the parser and restores the checkpoint', async () => {
    let attempts = 0;
    const backend = {
        mode: 'web', capabilities: { supportsBinaryPayloads: true }, ensureReady: async () => 'ready',
        runMetadataCommand: async request => ({ ok: true, result: request.kind === 'get-dataset-origin' ? 'xml' : null }),
        getEmbeddedDataset: async () => ({ ok: true, stream: new Blob(['previous']).stream() }),
        loadEmbeddedDataset: async stream => {
            if (!attempts++) return { ok: false, error: 'runtime stopped' };
            assert.equal(await new Response(stream).text(), 'previous');
            return { ok: true };
        },
    };
    const xml = '<codeBook><fileDscr><notes ID="rawdata" subject="serialized gzip">QUJD</notes></fileDscr></codeBook>';
    const result = await loadCodebookXmlStreamResultWithDeps(backend, new Blob([xml]).stream(), {});
    assert.equal(result.ok, false);
    assert.equal(result.error, 'runtime stopped');
    assert.equal(attempts, 2);
});
