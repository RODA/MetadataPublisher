/** Verifies composition and registration of main-process IPC handlers. */

const assert = require('node:assert/strict');
const test = require('node:test');

const {
    isDuplicateIpcHandlerError,
} = require('../dist/host/electron/mainProcessIpc');

test('main IPC registration suppresses only recognized duplicate-handler errors', () => {
    assert.equal(
        isDuplicateIpcHandlerError(new Error("Attempted to register a second handler for 'route'")),
        true
    );
    assert.equal(isDuplicateIpcHandlerError(new Error('synthetic registration failure')), false);
    assert.equal(isDuplicateIpcHandlerError('handler already registered'), true);
});
