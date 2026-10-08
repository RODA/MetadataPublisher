const assert=require('node:assert/strict');
const test=require('node:test');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {copyFileAtomic}=require('../dist/modules/storage/atomicFileCopy');
test('recovery snapshot publication preserves the previous bytes after failed rename',async()=>{
    const dir=await fs.promises.mkdtemp(path.join(os.tmpdir(),'mp-copy-'));
    const source=path.join(dir,'source.xml'),target=path.join(dir,'snapshot.xml');
    try{
        await fs.promises.writeFile(source,'new');await fs.promises.writeFile(target,'previous');
        await assert.rejects(copyFileAtomic(source,target,{promises:{...fs.promises,rename:async()=>{throw new Error('rename denied');}}}),/rename denied/);
        assert.equal(await fs.promises.readFile(target,'utf8'),'previous');
        assert.deepEqual((await fs.promises.readdir(dir)).sort(),['snapshot.xml','source.xml']);
        await copyFileAtomic(source,target,fs);assert.equal(await fs.promises.readFile(target,'utf8'),'new');
    }finally{await fs.promises.rm(dir,{recursive:true,force:true});}
});
