/** Verifies browser backend capabilities and injected command runners. */

const assert = require('node:assert/strict');
const test = require('node:test');

const {
    createWebBackend,
    webBackend,
} = require('../dist/modules/backend/webBackend');

test('web backend refuses when no command runner is configured', async () => {
    assert.equal(webBackend.mode, 'web');
    assert.deepEqual(webBackend.capabilities, {
        supportsHostMounts: false,
        supportsLocalFilesystem: false,
        supportsBinaryPayloads: false,
    });
    assert.equal(await webBackend.ensureReady(), 'refused');

    assert.deepEqual(
        await webBackend.run('variable_names()'),
        {
            ok: false,
            error: 'Web backend command runner is not configured',
        }
    );
});

test('web backend delegates commands to an injected runner', async () => {
    const calls = [];
    const backend = createWebBackend({
        runCommand: async (cmd, opts) => {
            calls.push({ cmd, opts });
            return { ok: true, result: ['name'] };
        },
    });

    assert.equal(await backend.ensureReady(), 'ready');
    assert.deepEqual(
        await backend.run('variable_names()', { returnValue: true }),
        { ok: true, result: ['name'] }
    );
    assert.deepEqual(calls, [
        {
            cmd: 'variable_names()',
            opts: { returnValue: true },
        },
    ]);
});

test('web backend delegates typed metadata commands to an injected runner', async () => {
    const calls = [];
    const backend = createWebBackend({
        runMetadataCommand: async (request, opts) => {
            calls.push({ request, opts });
            return { ok: true, result: ['age'] };
        },
    });

    assert.equal(await backend.ensureReady(), 'ready');
    assert.equal(typeof backend.runMetadataCommand, 'function');
    assert.deepEqual(
        await backend.runMetadataCommand({ kind: 'list-variable-names' }, { returnValue: true }),
        { ok: true, result: ['age'] }
    );
    assert.deepEqual(calls, [
        {
            request: { kind: 'list-variable-names' },
            opts: { returnValue: true },
        },
    ]);
});

test('web backend normalizes plain runner values and caught failures', async () => {
    const valueBackend = createWebBackend({
        runCommand: async () => 42,
    });
    assert.deepEqual(await valueBackend.run('answer()'), {
        ok: true,
        result: 42,
    });

    const errorBackend = createWebBackend({
        runCommand: async () => {
            throw new Error('remote unavailable');
        },
    });
    assert.deepEqual(await errorBackend.run('answer()'), {
        ok: false,
        error: 'remote unavailable',
    });
});

test('web backend delegates embedded dataset binary streams', async () => {
    const input = new Blob([Uint8Array.from([1, 2, 3])]).stream();
    const output = new Blob([Uint8Array.from([4, 5, 6])]).stream();
    const calls = [];
    const backend = createWebBackend({
        loadEmbeddedDataset: async (stream) => {
            calls.push(stream);
            return { ok: true, result: 'loaded' };
        },
        getEmbeddedDataset: async () => ({ ok: true, stream: output }),
    });

    assert.equal(await backend.ensureReady(), 'ready');
    assert.equal(backend.capabilities.supportsBinaryPayloads, true);
    assert.deepEqual(await backend.loadEmbeddedDataset(input), { ok: true, result: 'loaded' });
    assert.equal(calls[0], input);
    assert.deepEqual(await backend.getEmbeddedDataset(), { ok: true, stream: output });
});
