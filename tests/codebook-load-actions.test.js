/** Verifies user-facing load orchestration and host notifications. */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
    createCodebookLoadActions,
} = require('../dist/modules/metadata/actions/codebookLoadActions');

const makeTempDir = async () => {
    return await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mp-codebook-load-actions-'));
};

const makeActions = (overrides = {}) => {
    const calls = [];
    const actions = createCodebookLoadActions({
        getWindow: () => overrides.window ?? null,
        dropTempDir: overrides.dropTempDir,
        loadCodebook: async () => assert.fail('loadCodebook fallback should not run'),
        loadCodebookResult: async () => ({
            ok: true,
            codebook: { name: 'codeBook', children: [] },
        }),
        reconnectBackend: async () => false,
        runOrRecoverLoadedDataset: async () => null,
        runMetadataCommandOrRecoverLoadedDataset: async () => null,
        abortBackgroundIndex: () => calls.push('abortBackgroundIndex'),
        scheduleXmlIndex: () => calls.push('scheduleXmlIndex'),
        broadcastMonolang: () => calls.push('broadcastMonolang'),
        broadcastLoadedCodebook: () => calls.push('broadcastLoadedCodebook'),
        timingLog: () => {},
        now: () => Date.now(),
        getUserDataDir: overrides.getUserDataDir,
        confirmDiscardUnsavedChanges: overrides.confirmDiscardUnsavedChanges,
    });
    return { actions, calls };
};

test('portal loading can hide an internal source name from the user-facing message', async () => {
    const tmp = await makeTempDir();
    const sourcePath = path.join(tmp, 'host-document-private-hash.xml');
    await fs.promises.writeFile(sourcePath, '<codeBook/>');
    const messages = [];
    const window = {
        isDestroyed: () => false,
        webContents: {
            send: (channel, message) => {
                if (channel === 'addCover') messages.push(message);
            },
        },
    };

    try {
        const { actions } = makeActions({
            window,
            dropTempDir: tmp,
            getUserDataDir: () => tmp,
            confirmDiscardUnsavedChanges: async () => true,
        });

        assert.deepEqual(await actions.loadCodebookFile(sourcePath, 'unknown', {
            showSourceName: false,
        }), { ok: true });
        assert.ok(messages.length > 0);
        assert.equal(messages.some((message) => message.includes('host-document-private-hash.xml')), false);
    } finally {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});

test('loading a non-XML codebook aborts a previous background XML index without scheduling a new one', async () => {
    const tmp = await makeTempDir();
    const sourcePath = path.join(tmp, 'study.sav');
    await fs.promises.writeFile(sourcePath, 'synthetic sav bytes');

    try {
        const { actions, calls } = makeActions({
            dropTempDir: tmp,
            getUserDataDir: () => tmp,
            confirmDiscardUnsavedChanges: async () => true,
        });

        assert.deepEqual(await actions.loadCodebookFile(sourcePath, 'menu'), { ok: true });
        assert.deepEqual(calls, ['abortBackgroundIndex', 'broadcastMonolang', 'broadcastLoadedCodebook']);
    } finally {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});

test('cancelled load leaves the current background index running', async () => {
    const tmp = await makeTempDir();
    const sourcePath = path.join(tmp, 'study.sav');
    await fs.promises.writeFile(sourcePath, 'synthetic sav bytes');

    try {
        const { actions, calls } = makeActions({
            dropTempDir: tmp,
            getUserDataDir: () => tmp,
            confirmDiscardUnsavedChanges: async () => false,
        });

        assert.deepEqual(await actions.loadCodebookFile(sourcePath, 'menu'), {
            ok: false,
            reason: 'cancelled',
            error: '',
        });
        assert.deepEqual(calls, []);
    } finally {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});
