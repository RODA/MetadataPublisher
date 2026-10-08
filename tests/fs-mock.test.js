#!/usr/bin/env node
/** Verifies browser virtual filesystem stream compatibility. */

const assert = require('node:assert/strict');
const test = require('node:test');

const fsMock = require('../dist/modules/storage/fsMock');

// Exercise the actual exporter against the browser filesystem adapter.
const Module = require('node:module');
const originalLoad = Module._load;
let writeReadableStreamToPathAtomic;
try {
    Module._load = function(request, parent, ...rest) {
        if (request === 'fs' && parent?.filename.includes('/dist/')) return fsMock;
        return originalLoad.call(this, request, parent, ...rest);
    };
    ({ writeReadableStreamToPathAtomic } = require('../dist/modules/metadata/io/codebookExport'));
} finally { Module._load = originalLoad; }

test('virtual read streams support incremental async iteration', async () => {
    fsMock.writeFileSync('/virtual/study.xml', new TextEncoder().encode('<codeBook/>'));
    const chunks = [];
    for await (const chunk of fsMock.createReadStream('/virtual/study.xml')) chunks.push(chunk);
    assert.equal(new TextDecoder().decode(chunks[0]), '<codeBook/>');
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
