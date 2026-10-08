/** Verifies incremental variable indexing, prioritization, and cancellation. */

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
        const resultPromise = controller.schedule(filePath, 0);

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
        assert.deepEqual(await resultPromise, {
            ok: true,
            status: 'completed',
            processed: 62,
            failures: 0,
        });
    } finally {
        controller.abort();
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});

test('background indexing converts detached startup failures into job results', async () => {
    const tmp = await makeTempDir();
    const filePath = path.join(tmp, 'codebook.xml');
    await writeCodebook(filePath, 1);
    const observed = [];
    const controller = createBackgroundVarIndexController({
        getBackend: () => { throw new Error('synthetic backend lookup failure'); },
        setVarXmlIndex: () => {},
        readFragment,
        setVarXmlFragment: () => {},
        persistVarFragmentAndOrder: async () => {},
        isUserActive: () => false,
        onResult: (result) => observed.push(result),
    });

    try {
        const result = await controller.schedule(filePath, 0);
        assert.deepEqual(result, {
            ok: false,
            status: 'failed',
            error: 'synthetic backend lookup failure',
            processed: 0,
            failures: 0,
        });
        assert.deepEqual(controller.getLastResult(), result);
        assert.deepEqual(await controller.waitForIdle(), result);
        assert.deepEqual(observed.at(-1), result);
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

test('replacing a delayed background job resolves the old job without clearing the new one', async () => {
    const tmp = await makeTempDir();
    const firstPath = path.join(tmp, 'first.xml');
    const secondPath = path.join(tmp, 'second.xml');
    await writeCodebook(firstPath, 1);
    await writeCodebook(secondPath, 1);
    const controller = createBackgroundVarIndexController({
        getBackend: () => ({
            mode: 'nativer',
            ensureReady: async () => 'ready',
            run: async () => ({ ok: true }),
        }),
        setVarXmlIndex: () => {},
        readFragment,
        setVarXmlFragment: () => {},
        persistVarFragmentAndOrder: async () => {},
        isUserActive: () => false,
    });

    try {
        const replaced = controller.schedule(firstPath, 100);
        const active = controller.schedule(secondPath, 0);

        assert.deepEqual(await replaced, {
            ok: true,
            status: 'aborted',
            processed: 0,
            failures: 0,
        });
        assert.equal((await active).status, 'completed');
        assert.equal((await controller.waitForIdle()).status, 'completed');
    } finally {
        controller.abort();
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});

test('aborting during a fragment read prevents late cache, persistence and backend publication', async () => {
    const tmp = await makeTempDir();
    const filePath = path.join(tmp, 'codebook.xml');
    await writeCodebook(filePath, 1);
    let release;
    let reading = false;
    const held = new Promise(resolve => { release = resolve; });
    const publications = [];
    const controller = createBackgroundVarIndexController({
        getBackend: () => ({ run: async () => { publications.push('backend'); return { ok: true }; } }),
        setVarXmlIndex: () => {},
        readFragment: async (...args) => { reading = true; await held; return readFragment(...args); },
        setVarXmlFragment: () => publications.push('cache'),
        persistVarFragmentAndOrder: async () => publications.push('persist'),
        primeLanguageProjections: () => publications.push('language'),
        isUserActive: () => false,
    });
    try {
        const job = controller.schedule(filePath, 0);
        await waitFor(() => reading, 'fragment read');
        controller.abort();
        release();
        assert.equal((await job).status, 'aborted');
        assert.deepEqual(publications, []);
    } finally {
        release();
        controller.abort();
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});

test('pause drains a current read and resumes the same index cursor without replaying fragments', async () => {
    const tmp = await makeTempDir(); const source = path.join(tmp, 'study.xml'); await writeCodebook(source, 3);
    let release; let reading = false; let reads = 0; let currentIndex;
    const held = new Promise(resolve => { release = resolve; }); const cached = []; const updates = [];
    let edited = null;
    const controller = createBackgroundVarIndexController({
        getBackend: () => ({ runMetadataCommand: async request => { updates.push(...request.items); return { ok: true }; } }),
        setVarXmlIndex: index => { currentIndex = index; },
        readFragment: async (...args) => { reads++; if (reads === 1) { reading = true; await held; } return readFragment(...args); },
        setVarXmlFragment: name => cached.push(name), persistVarFragmentAndOrder: async () => {},
        getVarXmlOverride: name => name === 'v01' ? edited : null,
        isUserActive: () => false,
    });
    let resume;
    try {
        const job = controller.schedule(source, 0); await waitFor(() => reading, 'first fragment');
        let paused = false; const pause = controller.pause().then(releasePause => { resume = releasePause; paused = true; });
        await new Promise(resolve => setImmediate(resolve)); assert.equal(paused, false);
        release(); await pause;
        const keptIndex = currentIndex;
        await new Promise(resolve => setTimeout(resolve, 30));
        assert.equal(reads, 1); assert.deepEqual(cached, ['v01']);
        edited = { xml: '<var name="v01"><labl>Researcher draft</labl></var>' };
        resume(); resume(); // Releasing the pause is idempotent.
        assert.equal((await job).status, 'completed');
        assert.equal(currentIndex, keptIndex);
        assert.deepEqual(cached, ['v01', 'v02', 'v03']); assert.equal(reads, 3);
        assert.equal(updates.find(item => item.name === 'v01').signal.label, 'Researcher draft');
    } finally { release(); resume?.(); controller.abort(); await fs.promises.rm(tmp, { recursive: true, force: true }); }
});

test('abort releases a paused background job without waiting for a resume', async () => {
    const tmp = await makeTempDir(); const source = path.join(tmp, 'study.xml'); await writeCodebook(source, 1);
    const controller = createBackgroundVarIndexController({
        getBackend: () => ({}), setVarXmlIndex: () => {}, readFragment,
        setVarXmlFragment: () => assert.fail('paused job must not publish'), persistVarFragmentAndOrder: async () => {},
        isUserActive: () => false,
    });
    const resume = await controller.pause();
    try {
        const job = controller.schedule(source, 0);
        await new Promise(resolve => setTimeout(resolve, 20)); controller.abort();
        assert.equal((await job).status, 'aborted');
    } finally { resume(); controller.abort(); await fs.promises.rm(tmp, { recursive: true, force: true }); }
});
