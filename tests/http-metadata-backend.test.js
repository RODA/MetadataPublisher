const assert = require('node:assert/strict');
const test = require('node:test');

const { createHttpMetadataBackend } = require('../dist/modules/backend/httpMetadataBackend');

test('HTTP metadata backend uses the typed service protocol and CSRF token', async () => {
    const originalFetch = globalThis.fetch;
    const calls = [];
    globalThis.fetch = async (url, init = {}) => {
        calls.push({ url: String(url), init });
        if (String(url).endsWith('/status')) {
            return Response.json({ status: 'ready', csrfToken: 'token-1' });
        }
        if (String(url).endsWith('/metadata-command')) {
            return Response.json({ ok: true, result: { variables: 3 } });
        }
        throw new Error(`Unexpected URL ${String(url)}`);
    };
    try {
        const backend = createHttpMetadataBackend('https://catalog.example/editor/api/');
        assert.equal(await backend.ensureReady(), 'ready');
        assert.deepEqual(await backend.runMetadataCommand({ kind: 'variable-names' }), {
            ok: true,
            result: { variables: 3 },
        });
        assert.equal(calls[1].url, 'https://catalog.example/editor/api/metadata-command');
        assert.equal(calls[1].init.headers['x-csrf-token'], 'token-1');
    } finally {
        globalThis.fetch = originalFetch;
    }
});
