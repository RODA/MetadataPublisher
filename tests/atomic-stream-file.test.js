const assert=require('node:assert/strict');
const test=require('node:test');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {writeStreamToPathAtomic}=require('../dist/modules/storage/atomicStreamFile');
const nativeFs=require('node:fs');
test('an asynchronous destination failure cancels a stalled source and releases its reader', {timeout:3000},async()=>{
    const directory=await fs.mkdtemp(path.join(os.tmpdir(),'mp-write-failure-'));
    let canceled=0;
    const source=new ReadableStream({pull(){return new Promise(()=>{});},cancel(){canceled++;}});
    try{
        await assert.rejects(writeStreamToPathAtomic(source,path.join(directory,'missing','out.xml'),nativeFs),{code:'ENOENT'});
        assert.equal(canceled,1);assert.equal(source.locked,false);assert.deepEqual(await fs.readdir(directory),[]);
    }finally{await fs.rm(directory,{recursive:true,force:true});}
});
