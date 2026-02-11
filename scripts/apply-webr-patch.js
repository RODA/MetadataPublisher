#!/usr/bin/env node
/* eslint-disable no-console */
const fs = require('fs');
const path = require('path');

const webrWorkerPath = path.join(
  __dirname,
  '..',
  'node_modules',
  'webr',
  'dist',
  'webr-worker.js'
);

const sourceSnippet =
  'else if(L)Tt=async e=>{await import((await import("path")).default.resolve(e))};';

const patchedSnippet =
  'else if(L)Tt=async e=>{let r=(await import("path")).default.resolve(e),t=(await import("url")).pathToFileURL(r);await import(t.href)};';

const run = () => {
  if (!fs.existsSync(webrWorkerPath)) {
    console.log('[postinstall] webr-worker.js not found, skipping patch.');
    return;
  }

  const content = fs.readFileSync(webrWorkerPath, 'utf8');
  if (content.includes(patchedSnippet)) {
    console.log('[postinstall] webr-worker.js already patched.');
    return;
  }

  if (!content.includes(sourceSnippet)) {
    console.warn('[postinstall] Expected WebR import snippet not found, skipping patch.');
    return;
  }

  const next = content.replace(sourceSnippet, patchedSnippet);
  fs.writeFileSync(webrWorkerPath, next, 'utf8');
  console.log('[postinstall] Applied Windows WebR import patch.');
};

run();
