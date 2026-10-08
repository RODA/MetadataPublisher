/** Verifies creation and cleanup of codebook session resources. */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
    commitLoadedCodebookSession,
} = require('../dist/modules/metadata/io/codebookSession');

const makeTempDir = async () => {
    return await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mp-codebook-session-test-'));
};

const makeSetters = () => {
    const calls = [];
    return {
        calls,
        setVarXmlIndex: (value) => calls.push(['setVarXmlIndex', value]),
        setLoadedCodebook: (value) => calls.push(['setLoadedCodebook', value]),
        setLoadedCodebookSourcePath: (value) => calls.push(['setLoadedCodebookSourcePath', value]),
        setLoadedCodebookExportHintPath: (value) => calls.push(['setLoadedCodebookExportHintPath', value]),
        setLoadedCodebookSavePath: (value) => calls.push(['setLoadedCodebookSavePath', value]),
        setCodebookDirty: (value) => calls.push(['setCodebookDirty', value]),
        setDataDscrTouched: (value) => calls.push(['setDataDscrTouched', value]),
        clearVarXmlOverrides: () => calls.push(['clearVarXmlOverrides']),
        clearVarXmlFragments: () => calls.push(['clearVarXmlFragments']),
        clearVarFragmentStore: () => calls.push(['clearVarFragmentStore']),
        setShadowXmlPath: (value) => calls.push(['setShadowXmlPath', value]),
        setVarFragmentStoreDir: (value) => calls.push(['setVarFragmentStoreDir', value]),
        setVarFragmentOrder: (value) => calls.push(['setVarFragmentOrder', value]),
    };
};

test('loaded codebook session commits only after shadow and fragment store setup succeeds', async () => {
    const tmp = await makeTempDir();
    const sourcePath = path.join(tmp, 'study.xml');
    await fs.promises.writeFile(sourcePath, '<codeBook/>', 'utf8');
    const setters = makeSetters();

    try {
        const result = await commitLoadedCodebookSession({
            codebook: { name: 'codeBook', children: [] },
            effectiveLoadPath: sourcePath,
            stableSourcePath: sourcePath,
            isXmlInput: true,
            userDataDir: tmp,
            ...setters,
        });

        assert.equal(result.ok, true);
        assert.equal(await fs.promises.readFile(result.shadowPath, 'utf8'), '<codeBook/>');
        assert.equal((await fs.promises.stat(result.fragDir)).isDirectory(), true);
        assert.deepEqual(setters.calls.map((call) => call[0]), [
            'setVarXmlIndex',
            'setLoadedCodebook',
            'setLoadedCodebookSourcePath',
            'setLoadedCodebookExportHintPath',
            'setLoadedCodebookSavePath',
            'setCodebookDirty',
            'setDataDscrTouched',
            'clearVarXmlOverrides',
            'clearVarXmlFragments',
            'clearVarFragmentStore',
            'setShadowXmlPath',
            'setVarFragmentStoreDir',
            'setVarFragmentOrder',
        ]);
    } finally {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});

test('loaded codebook session setup failures do not publish partial state', async () => {
    const tmp = await makeTempDir();
    const sourcePath = path.join(tmp, 'study.xml');
    const badUserDataPath = path.join(tmp, 'not-a-directory');
    await fs.promises.writeFile(sourcePath, '<codeBook/>', 'utf8');
    await fs.promises.writeFile(badUserDataPath, 'file blocks directory setup', 'utf8');
    const setters = makeSetters();

    try {
        const result = await commitLoadedCodebookSession({
            codebook: { name: 'codeBook', children: [] },
            effectiveLoadPath: sourcePath,
            stableSourcePath: sourcePath,
            isXmlInput: true,
            userDataDir: badUserDataPath,
            ...setters,
        });

        assert.equal(result.ok, false);
        assert.match(result.error, /^fragment-store-setup-failed:/);
        assert.deepEqual(setters.calls, []);
    } finally {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
});

test('a late shadow-copy failure removes prepared resources and preserves older session files', async () => {
    const tmp = await makeTempDir(); const dir = path.join(tmp, 'shadowXml'); await fs.promises.mkdir(dir);
    await fs.promises.writeFile(path.join(dir, 'existing.xml'), 'Existing unsaved shadow');
    await fs.promises.mkdir(path.join(dir, 'existing.vars'));
    const setters = makeSetters(); let publishing = false;
    try {
        const result = await commitLoadedCodebookSession({
            codebook: {}, effectiveLoadPath: path.join(tmp, 'missing.xml'), stableSourcePath: '/missing.xml',
            isXmlInput: true, userDataDir: tmp, beforePublish: () => { publishing = true; }, ...setters,
        });
        assert.equal(result.ok, false); assert.match(result.error, /^shadow-setup-failed:/);
        assert.equal(publishing, false); assert.deepEqual(setters.calls, []);
        assert.deepEqual((await fs.promises.readdir(dir)).sort(), ['existing.vars', 'existing.xml']);
        assert.equal(await fs.promises.readFile(path.join(dir, 'existing.xml'), 'utf8'), 'Existing unsaved shadow');
    } finally { await fs.promises.rm(tmp, { recursive: true, force: true }); }
});
