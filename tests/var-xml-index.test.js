const assert=require('node:assert/strict');
const test=require('node:test');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const Module=require('node:module');
const fsMock=require('../dist/modules/storage/fsMock');
const indexPath=require.resolve('../dist/modules/metadata/fragments/varXmlIndex');
const native=require(indexPath).startVarXmlIndex;
delete require.cache[indexPath];
const original=Module._load;
let virtual;
try {
    Module._load=function(request,parent,...rest){
        if(request==='fs'&&parent?.filename===indexPath)return fsMock;
        return original.call(this,request,parent,...rest);
    };
    virtual=require(indexPath).startVarXmlIndex;
}finally{Module._load=original;}
const wait=async index=>{
    const end=Date.now()+3000;
    while(!index.ready&&Date.now()<end)await new Promise(resolve=>setTimeout(resolve,5));
    assert.equal(index.ready,true);assert.equal(index.error,undefined);return index;
};
for(const [name,start]of [['native',native],['browser',virtual]]){
    test(`${name} XML index handles adjacent variables, self-closing tags, literal markup and Unicode byte offsets`,async()=>{
        const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mp-index-'));
        const file=name==='browser'?'/virtual/index.xml':path.join(dir,'source.xml');
        const variables=Array.from({length:1200},(_,i)=>`<ddi:var name="v${i}"><ddi:labl>România 🙂 <![CDATA[<var name="fake"/></var>]]></ddi:labl></ddi:var>`);
        variables.push('<ddi:var name="r&#111;mânia"/>');
        const prefix='<ddi:codeBook xmlns:ddi="urn:ddi"><ddi:stdyDscr>România <!-- <var name="fake"/> --> </ddi:stdyDscr><ddi:dataDscr>';
        const xml=prefix+variables.join('')+'</ddi:dataDscr></ddi:codeBook>';
        try{
            if(name==='browser')fsMock.writeFileSync(file,xml);else await fs.writeFile(file,xml);
            const idx=await wait(start(file));
            assert.equal(idx.vars.size,1201);assert.equal(idx.xmlns,'xmlns:ddi="urn:ddi"');
            const bytes=new TextEncoder().encode(xml);
            for(let i=0;i<variables.length;i++){
                const entry=idx.vars.get(i===1200?'românia':`v${i}`);
                assert.equal(entry.prefix,'ddi:');
                assert.equal(new TextDecoder().decode(bytes.slice(entry.start,entry.end)),variables[i]);
            }
        }finally{await fs.rm(dir,{recursive:true,force:true});}
    });
}
test('browser XML index stops before queued chunks continue',async()=>{
    fsMock.writeFileSync('/virtual/stopped-index.xml','<codeBook><dataDscr><var name="v"/></dataDscr></codeBook>');
    const idx=virtual('/virtual/stopped-index.xml');idx.stop();
    await new Promise(resolve=>setTimeout(resolve,10));assert.equal(idx.ready,true);assert.equal(idx.vars.size,0);
});
