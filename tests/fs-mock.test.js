#!/usr/bin/env node
/** Verifies browser virtual filesystem stream compatibility. */

const assert = require('node:assert/strict');
const test = require('node:test');

const fsMock = require('../dist/modules/storage/fsMock');

test('virtual read streams support incremental async iteration', async () => {
    fsMock.writeFileSync('/virtual/study.xml', new TextEncoder().encode('<codeBook/>'));
    const chunks = [];
    for await (const chunk of fsMock.createReadStream('/virtual/study.xml')) chunks.push(chunk);
    assert.equal(new TextDecoder().decode(chunks[0]), '<codeBook/>');
});
