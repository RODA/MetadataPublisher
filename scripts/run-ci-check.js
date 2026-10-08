'use strict';
/** Preserves a check's exit status and publishes a bounded failure annotation. */
const {spawn} = require('node:child_process');
const task = process.argv[2];
if (!task || !process.env.npm_execpath) throw new Error('Run through npm: npm run ci:check -- TASK');
const args=process.argv.slice(3);
const child = spawn(process.execPath,[process.env.npm_execpath,'run',task,...(args.length?['--',...args]:[])],{stdio:['ignore','pipe','pipe']});
let tail='';
const output = destination => chunk => {
    destination.write(chunk);
    tail=(tail+String(chunk)).slice(-3000);
};
child.stdout.on('data',output(process.stdout));child.stderr.on('data',output(process.stderr));
child.on('error',error=>{process.stderr.write(error.message+'\n');process.exitCode=1;});
child.on('close',(code,signal)=>{
    process.exitCode=code ?? 1;
    if(code===0)return;
    const message=(tail||`Check stopped with ${signal||code}`).replace(/\x1b\[[0-9;]*m/g,'')
        .replace(/(https?:\/\/[^\s?]+)\?[^\s]+/g,'$1?[query omitted]')
        .replace(/%/g,'%25').replace(/\r/g,'%0D').replace(/\n/g,'%0A');
    process.stdout.write(`::error title=${task} failed::${message}\n`);
});
