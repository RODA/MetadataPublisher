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

test('late publication failure rolls back real store fields and removes new resources', async () => {
    const cdb = require('../dist/modules/metadata/codebook');
    const tmp = await makeTempDir();const source = path.join(tmp,'new.xml');
    await fs.promises.writeFile(source,'<codeBook/>');
    let stopped=0,aborted=0;
    cdb.codebookStore.reset();cdb.codebookStore.update({loadedCodebook:{name:'codeBook',value:'previous'},codebookDirty:true,loadedCodebookSourcePath:'/old.xml',varXmlIndex:{stop:()=>stopped++}});
    const before=cdb.codebookStore.getState();const observations=[];const unsubscribe=cdb.codebookStore.subscribe(state=>observations.push(state));
    try {
        const result=await commitLoadedCodebookSession({
            ...makeSetters(),codebook:{name:'codeBook'},effectiveLoadPath:source,stableSourcePath:source,isXmlInput:true,userDataDir:tmp,
            setLoadedCodebook:cdb.setLoadedCodebook,setLoadedCodebookSourcePath:cdb.setLoadedCodebookSourcePath,
            setCodebookDirty:cdb.setCodebookDirty,setShadowXmlPath:cdb.setShadowXmlPath,
            setVarXmlIndex:cdb.setVarXmlIndex,beforePublish:()=>aborted++,
            setDocumentLanguageProfile:()=>{throw new Error('late publication error');},
        });
        assert.equal(result.ok,false);assert.match(result.error,/session-publication-failed/);
        assert.equal(cdb.codebookStore.getState(),before);assert.equal(observations.length,0);
        assert.equal(stopped,0);assert.equal(aborted,0,'failed preparation must retain the running old index');
        assert.deepEqual(await fs.promises.readdir(path.join(tmp,'shadowXml')),[]);
    } finally {unsubscribe();cdb.codebookStore.reset();await fs.promises.rm(tmp,{recursive:true,force:true});}
});

test('publication waits for asynchronous background abort before changing store', async () => {
    const cdb=require('../dist/modules/metadata/codebook');
    const tmp=await makeTempDir();const source=path.join(tmp,'source.xml');await fs.promises.writeFile(source,'<codeBook/>');
    const setters=Object.fromEntries(Object.keys(makeSetters()).filter(name=>name!=='calls').map(name=>[name,cdb[name]]));
    cdb.codebookStore.reset();let stopped=0;
    cdb.codebookStore.update({loadedCodebook:{name:'codeBook',value:'previous'},varXmlIndex:{stop:()=>stopped++}});
    const before=cdb.codebookStore.getState();let release;const drain=new Promise(resolve=>{release=resolve;});
    try {
        const committing=commitLoadedCodebookSession({codebook:{name:'codeBook'},effectiveLoadPath:source,stableSourcePath:source,isXmlInput:true,userDataDir:tmp,beforePublish:()=>drain,...setters});
        await new Promise(resolve=>setTimeout(resolve,20));assert.equal(cdb.codebookStore.getState(),before);assert.equal(stopped,0);
        release();assert.equal((await committing).ok,true);assert.notEqual(cdb.codebookStore.getState(),before);assert.equal(stopped,1);
    } finally {release();cdb.codebookStore.reset();await fs.promises.rm(tmp,{recursive:true,force:true});}
});

test('indexing owns an immutable XML snapshot while Save keeps the user target',async()=>{
    const cdb=require('../dist/modules/metadata/codebook');
    const tmp=await makeTempDir();const source=path.join(tmp,'source.xml');
    const original='<codeBook><dataDscr><var name="v"><labl>România</labl></var></dataDscr></codeBook>';
    await fs.promises.writeFile(source,original);
    const setters=Object.fromEntries(Object.keys(makeSetters()).filter(name=>name!=='calls').map(name=>[name,cdb[name]]));
    try{
        const result=await commitLoadedCodebookSession({...setters,setLoadedCodebookRecoveryPath:cdb.setLoadedCodebookRecoveryPath,
            codebook:{name:'codeBook'},effectiveLoadPath:source,stableSourcePath:source,isXmlInput:true,userDataDir:tmp});
        assert.equal(result.ok,true);assert.notEqual(result.sourcePath,source);assert.notEqual(result.sourcePath,result.shadowPath);
        assert.equal(cdb.getLoadedCodebookSourcePath(),result.sourcePath);assert.equal(cdb.getLoadedCodebookSavePath(),source);
        await fs.promises.writeFile(source,'<codeBook><stdyDscr>Changed size by Save</stdyDscr></codeBook>');
        assert.equal(await fs.promises.readFile(result.sourcePath,'utf8'),original);
        const {startVarXmlIndex}=require('../dist/modules/metadata/fragments/varXmlIndex');
        const index=startVarXmlIndex(result.sourcePath);
        while(!index.ready)await new Promise(resolve=>setTimeout(resolve,5));
        const {rebuildShadowXml}=require('../dist/modules/metadata/fragments/shadowXml');
        await rebuildShadowXml({sourcePath:result.sourcePath,outPath:result.shadowPath,index,
            overrides:new Map([['v',{xml:'<var name="v"><labl>Edited</labl></var>',prefix:''}]])});
        assert.equal(await fs.promises.readFile(result.shadowPath,'utf8'),original.replace('România','Edited'));
    }finally{cdb.codebookStore.reset();await fs.promises.rm(tmp,{recursive:true,force:true});}
});
