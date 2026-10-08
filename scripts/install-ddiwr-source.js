'use strict';
/** Builds an explicitly supplied DDIwR source into an extracted runtime before staging. */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {spawnSync} = require('node:child_process');
const {meetsMinimumVersion} = require('./verify-r-portable');
const requirements = require('../runtime-package-requirements.json');

const validateSource = source => {
    const description = fs.readFileSync(path.join(source,'DESCRIPTION'),'utf8');
    const name = /^Package:\s*(\S+)/m.exec(description)?.[1];
    const version = /^Version:\s*(\S+)/m.exec(description)?.[1];
    if(name!=='DDIwR'||!meetsMinimumVersion(version,requirements.DDIwR.minimumVersion)) {
        throw new Error(`Source must contain DDIwR >= ${requirements.DDIwR.minimumVersion}.`);
    }
    return version;
};

const installSource = (runtime,source) => {
    source=path.resolve(source);runtime=path.resolve(runtime);
    const version=validateSource(source);
    const candidates=process.platform==='win32'?['bin/Rterm.exe','bin/x64/Rterm.exe']:['bin/R'];
    const executable=candidates.map(name=>path.join(runtime,name)).find(name=>fs.existsSync(name));
    if(!executable)throw new Error('The extracted runtime has no bundled R launcher.');
    const library=path.join(runtime,'library');
    const expression="lib <- Sys.getenv('MP_DDIWR_LIBRARY_INSTALL'); .libPaths(c(lib,.Library)); utils::install.packages(Sys.getenv('MP_DDIWR_SOURCE_INSTALL'),lib=lib,repos=NULL,type='source',INSTALL_opts=c('--no-multiarch','--no-docs')); stopifnot(as.character(utils::packageVersion('DDIwR',lib.loc=lib)) == Sys.getenv('MP_DDIWR_VERSION_INSTALL'))";
    // Portable macOS R retains its original framework link setting. Source
    // packages must link to the bundled libR through R's Makevars override.
    const makevarsDir=process.platform==='darwin'?fs.mkdtempSync(path.join(os.tmpdir(),'mp-r-makevars-')):null;
    const makevars=makevarsDir&&path.join(makevarsDir,'Makevars');
    if(makevars)fs.writeFileSync(makevars,'LIBR = $(LIBR0) $(LIBR1)\n');
    let result;
    try { result=spawnSync(executable,['--vanilla','--slave','-e',expression],{stdio:'inherit',timeout:180000,
        env:{...process.env,R_HOME:runtime,R_LIBS_SITE:library,R_LIBS_USER:library,
            ...(makevars?{R_MAKEVARS_USER:makevars}:{}),
            MP_DDIWR_SOURCE_INSTALL:source,MP_DDIWR_LIBRARY_INSTALL:library,MP_DDIWR_VERSION_INSTALL:version,
            LD_LIBRARY_PATH:[path.join(runtime,'lib'),process.env.LD_LIBRARY_PATH].filter(Boolean).join(path.delimiter)},
    }); } finally {if(makevarsDir)fs.rmSync(makevarsDir,{recursive:true,force:true});}
    if(result.error)throw result.error;
    if(result.status!==0)throw new Error('DDIwR source compilation or installation failed. The working runtime was not replaced.');
    console.log(`[prepare-r-portable] Built DDIwR ${version} from supplied source.`);
};
if(require.main===module)installSource(process.argv[2],process.argv[3]);
module.exports={installSource,validateSource};
