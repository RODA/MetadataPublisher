const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
    createBackgroundVarIndexController,
} = require('../dist/modules/metadata/fragments/backgroundVarIndex');

const makeTempDir = async () => {
    return await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mp-bg-index-test-'));
};

const makeVarXml = (index) => {
    const name = `v${String(index).padStart(2, '0')}`;
    return [
        `<var name="${name}">`,
        `<labl>Variable ${index}</labl>`,
        '<catgry><catValu>1</catValu><labl>Yes</labl></catgry>',
        '<catgry missing="Y"><catValu>9</catValu><labl>No answer</labl></catgry>',
        '</var>',
    ].join('');
};

const writeCodebook = async (filePath, count) => {
    const vars = [];
    for (let index = 1; index <= count; index += 1) {
        vars.push(makeVarXml(index));
    }

    await fs.promises.writeFile(
        filePath,
        `<codeBook>\n<dataDscr>\n${vars.join('\n')}\n</dataDscr>\n</codeBook>\n`,
        'utf8'
    );
};

const waitFor = async (predicate, label, timeoutMs = 5000) => {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
        if (predicate()) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.fail(`Timed out waiting for ${label}`);
};

const readFragment = async (filePath, start, end) => {
    const content = await fs.promises.readFile(filePath);
    return content.subarray(start, end).toString('utf8');
};

test('background variable indexing persists fragments and pauses after eager work while user is active', async () => {
    const tmp = await makeTempDir();
    const filePath = path.join(tmp, 'codebook.xml');
    await writeCodebook(filePath, 62);

    let userActive = true;
    let currentIndex = null;
    const persisted = [];
    const cached = [];
    const backendRuns = [];

    const backend = {
        mode: 'nativer',
        capabilities: { supportsHostMounts: false, supportsLocalFilesystem: true },
        ensureReady: async () => 'ready',
        run: async (cmd, opts) => {
            backendRuns.push({ cmd, opts });
            return { ok: true };
        },
    };

    const controller = createBackgroundVarIndexController({
        getBackend: () => backend,
        setVarXmlIndex: (index) => { currentIndex = index; },
        readFragment,
        setVarXmlFragment: (name, xml, prefix) => {
            cached.push({ name, xml, prefix });
        },
        persistVarFragmentAndOrder: async (name, xml) => {
            persisted.push({ name, xml });
        },
        isUserActive: () => userActive,
    });

    try {
        controller.schedule(filePath, 0);

        await waitFor(() => currentIndex && currentIndex.vars.size >= 62, 'variable XML index');
        await waitFor(() => persisted.length >= 60, 'eager fragment persistence');

        assert.equal(persisted.length, 60);
        assert.equal(cached.length, 60);
        assert.equal(persisted[0].name, 'v01');
        assert.match(persisted[0].xml, /<var name="v01">/);
        assert.match(persisted[0].xml, /<catValu>9<\/catValu>/);

        await new Promise((resolve) => setTimeout(resolve, 300));
        assert.equal(persisted.length, 60);

        userActive = false;
        await waitFor(() => persisted.length === 62, 'background indexing resume');

        assert.equal(cached.length, 62);
        assert.equal(persisted.at(-1).name, 'v62');
        assert.ok(backendRuns.length > 0);
        assert.ok(backendRuns.every((run) => run.opts && run.opts.returnValue === false));
        assert.ok(backendRuns.some((run) => run.cmd.includes('update_dataset_var_signals_batch')));
    } finally {
        controller.abort();
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});

test('background variable indexing abort cancels a delayed schedule', async () => {
    const tmp = await makeTempDir();
    const filePath = path.join(tmp, 'codebook.xml');
    await writeCodebook(filePath, 1);

    let indexSet = false;
    const backend = {
        mode: 'nativer',
        capabilities: { supportsHostMounts: false, supportsLocalFilesystem: true },
        ensureReady: async () => 'ready',
        run: async () => ({ ok: true }),
    };

    const controller = createBackgroundVarIndexController({
        getBackend: () => backend,
        setVarXmlIndex: () => { indexSet = true; },
        readFragment,
        setVarXmlFragment: () => assert.fail('fragment cache should not be touched after abort'),
        persistVarFragmentAndOrder: async () => assert.fail('fragment persistence should not run after abort'),
        isUserActive: () => false,
    });

    try {
        controller.schedule(filePath, 75);
        controller.abort();
        await new Promise((resolve) => setTimeout(resolve, 150));
        assert.equal(indexSet, false);
    } finally {
        controller.abort();
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});
