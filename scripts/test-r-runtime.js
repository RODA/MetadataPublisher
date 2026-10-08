'use strict';
/** Runs regressions with the bundled R launcher, never a host Rscript installation. */
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {verifyRuntime} = require('./verify-r-portable');
const root = path.resolve(__dirname,'..');
const runtime = path.join(root,'R-runtime');
verifyRuntime(runtime);
const candidates = process.platform === 'win32'
    ? ['bin/Rterm.exe','bin/x64/Rterm.exe','bin/R.exe','bin/x64/R.exe'] : ['bin/R'];
const executable = candidates.map(name=>path.join(runtime,name)).find(name=>fs.existsSync(name));
for (const file of ['dataset-load-failure.R','embedded-dataset-roundtrip.R','metadata-projection-labels.R','dataset-content-labelled.R']) {
    const result = spawnSync(executable,['--vanilla','--slave','-f',path.join('tests',file)],{
        cwd:root,stdio:'inherit',timeout:120000,
        env:{...process.env,R_HOME:runtime,R_LIBS_SITE:path.join(runtime,'library'),R_LIBS_USER:path.join(runtime,'library'),
            LD_LIBRARY_PATH:[path.join(runtime,'lib'),process.env.LD_LIBRARY_PATH].filter(Boolean).join(path.delimiter)},
    });
    if(result.error)throw result.error;
    if(result.status!==0)process.exit(result.status||1);
}
