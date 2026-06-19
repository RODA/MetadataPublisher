const assert = require('node:assert/strict');
const test = require('node:test');

const {
    createBase64DecodeStream,
    createBase64EncodeStream,
} = require('../dist/modules/metadata/io/base64Streams');
const {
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
        run: async () => ({ ok: true }),
        runMetadataCommand: async () => ({ ok: true }),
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
