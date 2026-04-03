#!/usr/bin/env node

const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const { spawn } = require('child_process');

const root = path.resolve(__dirname, '..');
const targetDir = path.join(root, 'R-runtime');
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'metadata-publisher-r-portable-'));

const DEFAULT_URLS = {
  linux: 'https://github.com/dusadrian/R_Portable/releases/download/R-4.5.3/r-runtime-linux-x86.tar.gz',
  win32: 'https://github.com/dusadrian/R_Portable/releases/download/R-4.5.3/windows-x86.zip',
};

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: 'inherit' });
    child.on('exit', (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`${cmd} exited with code ${code}`));
    });
    child.on('error', reject);
  });
}

function download(url, destination) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, (response) => {
      if (
        response.statusCode &&
        response.statusCode >= 300 &&
        response.statusCode < 400 &&
        response.headers.location
      ) {
        response.resume();
        download(response.headers.location, destination).then(resolve, reject);
        return;
      }

      if (response.statusCode !== 200) {
        reject(new Error(`Download failed for ${url}: HTTP ${response.statusCode || 'unknown'}`));
        response.resume();
        return;
      }

      const file = fs.createWriteStream(destination);
      response.pipe(file);
      file.on('finish', () => file.close(resolve));
      file.on('error', reject);
    });

    request.on('error', reject);
  });
}

function ensureCleanDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}

function detectExtractedRoot(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.name !== '__MACOSX');

  if (entries.length === 1 && entries[0].isDirectory()) {
    return path.join(dir, entries[0].name);
  }

  return dir;
}

async function extractArchive(archivePath, extractDir) {
  fs.mkdirSync(extractDir, { recursive: true });

  if (archivePath.endsWith('.zip')) {
    if (process.platform === 'win32') {
      await run('powershell', [
        '-NoProfile',
        '-Command',
        `Expand-Archive -LiteralPath '${archivePath.replace(/'/g, "''")}' -DestinationPath '${extractDir.replace(/'/g, "''")}' -Force`,
      ]);
      return;
    }

    await run('tar', ['-xf', archivePath, '-C', extractDir]);
    return;
  }

  await run('tar', ['-xzf', archivePath, '-C', extractDir]);
}

async function main() {
  const url = process.env.MP_R_PORTABLE_URL || DEFAULT_URLS[process.platform];

  if (!url) {
    throw new Error(`No portable R archive configured for platform ${process.platform}`);
  }

  const archiveName = path.basename(new URL(url).pathname);
  const archivePath = path.join(tmpRoot, archiveName);
  const extractDir = path.join(tmpRoot, 'extract');

  console.log(`[prepare-r-portable] Downloading ${url}`);
  await download(url, archivePath);

  console.log(`[prepare-r-portable] Extracting ${archiveName}`);
  await extractArchive(archivePath, extractDir);

  const extractedRoot = detectExtractedRoot(extractDir);
  ensureCleanDir(targetDir);
  fs.cpSync(extractedRoot, targetDir, { recursive: true });

  console.log(`[prepare-r-portable] Prepared ${targetDir}`);
}

main()
  .catch((error) => {
    console.error(error && error.message ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
  });
