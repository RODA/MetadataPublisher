const assert = require('node:assert/strict');
const test = require('node:test');
const { buildRunCommandCall, buildMetadataCommandCall, parseRunResult } = require('../dist/modules/backend/rUtils');
const { createWebRBackend } = require('../dist/modules/backend/webRBackend');

function callArgument(call, fn, flag) {
    const prefix = `${fn}(`;
    const suffix = `, return = ${flag})`;
    assert.ok(call.startsWith(prefix) && call.endsWith(suffix), call);
    return JSON.parse(call.slice(prefix.length, -suffix.length));
}

test('R calls preserve quoted paths, controls, Unicode, and literal insertion text', () => {
    const literal = 'România "quote" \\path\n\t$& {label}';
    const request = { kind: 'set-label', label: literal, filePath: 'C:\\data\\résumé.xml' };
    for (const returnValue of [true, false]) {
        const flag = returnValue ? 'TRUE' : 'FALSE';
        assert.equal(callArgument(buildRunCommandCall(literal, { returnValue }), 'run_cmd', flag), literal);
        assert.deepEqual(JSON.parse(callArgument(buildMetadataCommandCall(request, { returnValue }),
            'run_metadata_command', flag)), request);
    }
    assert.equal(callArgument(buildRunCommandCall('1'), 'run_cmd', 'TRUE'), '1');
});

test('only explicit boolean command envelopes count as successful responses', () => {
    for (const raw of ['', '{}', '[]', 'null', '42', '"value"', '{"result":1}',
        '{"ok":"false"}', '{"ok":1}', '{invalid']) {
        assert.equal(parseRunResult(raw).ok, false, raw);
    }
    assert.deepEqual(parseRunResult('{"ok":true,"result":{"label":"România"}}'),
        { ok: true, result: { label: 'România' } });
    assert.deepEqual(parseRunResult('{"ok":true,"result":null}'), { ok: true, result: null });
    assert.deepEqual(parseRunResult('{"ok":true}'), { ok: true, result: undefined });
    assert.deepEqual(parseRunResult('{"ok":false,"error":"R rejected command"}'),
        { ok: false, error: 'R rejected command' });
    assert.deepEqual(parseRunResult('{"ok":false}'), { ok: false, error: 'Backend error' });
});

test('unserializable typed commands fail before transport', () => {
    const request = {}; request.self = request;
    for (const value of [undefined, () => {}, request, 1n]) {
        assert.throws(() => buildMetadataCommandCall(value));
    }
});

test('WebR rejects malformed replies and recovers its queue after a serialization failure', async t => {
    const backend = createWebRBackend();
    t.after(() => backend.shutdown());
    const calls = [];
    backend.ensureReady = async () => 'ready';
    backend.webR = { evalRString: async call => {
        calls.push(call);
        return calls.length === 1 ? '{}' : '{"ok":true,"result":["România"]}';
    }, close() {} };
    assert.equal((await backend.run('badReply()')).ok, false);
    const circular = { kind: 'list-variable-names' }; circular.self = circular;
    assert.equal((await backend.runMetadataCommand(circular)).ok, false);
    const request = { kind: 'list-variable-names' };
    assert.deepEqual(await backend.runMetadataCommand(request), { ok: true, result: ['România'] });
    assert.equal(calls.length, 2);
    assert.deepEqual(JSON.parse(callArgument(calls[1], 'run_metadata_command', 'TRUE')), request);
});
