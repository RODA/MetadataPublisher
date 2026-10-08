/** Source upgrades are explicit and retain the normal runtime staging guards. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {validateSource} = require('../scripts/install-ddiwr-source');
test('source upgrade rejects a wrong package or old version before compilation', () => {
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mp-ddiwr-source-test-'));
    try {
        const file=path.join(dir,'DESCRIPTION');
        fs.writeFileSync(file,'Package: DDIwR\nVersion: 0.21\n');assert.throws(()=>validateSource(dir),/DDIwR >= 0.22/);
        fs.writeFileSync(file,'Package: Other\nVersion: 0.22\n');assert.throws(()=>validateSource(dir),/DDIwR >= 0.22/);
        fs.writeFileSync(file,'Package: DDIwR\nVersion: 0.22\n');assert.equal(validateSource(dir),'0.22');
    } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
