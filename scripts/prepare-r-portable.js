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
  linux: {
    x64: 'https://github.com/dusadrian/R_Portable/releases/download/R-4.5.3/r-runtime-linux-x86.tar.gz',
  },
  win32: {
    x64: 'https://github.com/dusadrian/R_Portable/releases/download/R-4.5.3/windows-x86.zip',
  },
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

function requestJson(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, { headers }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => {
        body += chunk;
      });
      response.on('end', () => {
        if (response.statusCode !== 200) {
          reject(new Error(`Request failed for ${url}: HTTP ${response.statusCode || 'unknown'}`));
          return;
        }

        try {
          resolve(JSON.parse(body));
        } catch (error) {
          reject(error);
        }
      });
    });

    request.on('error', reject);
  });
}

function download(url, destination, headers = {}) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, { headers }, (response) => {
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

function parseGitHubReleaseUrl(url) {
  const match = url.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/releases\/download\/([^/]+)\/([^/]+)$/);
  if (!match) return null;

  return {
    owner: match[1],
    repo: match[2],
    tag: decodeURIComponent(match[3]),
    assetName: decodeURIComponent(match[4]),
  };
}

async function downloadGitHubReleaseAsset(url, destination, token) {
  const parsed = parseGitHubReleaseUrl(url);
  if (!parsed) {
    await download(url, destination);
    return;
  }

  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'User-Agent': 'metadata-publisher-prepare-r-portable',
    'X-GitHub-Api-Version': '2022-11-28',
  };

  const release = await requestJson(
    `https://api.github.com/repos/${parsed.owner}/${parsed.repo}/releases/tags/${encodeURIComponent(parsed.tag)}`,
    headers
  );

  const asset = Array.isArray(release.assets)
    ? release.assets.find((item) => item && item.name === parsed.assetName)
    : null;

  if (!asset || !asset.url) {
    throw new Error(
      `Release asset not found for ${parsed.owner}/${parsed.repo}@${parsed.tag}: ${parsed.assetName}`
    );
  }

  await download(asset.url, destination, {
    Accept: 'application/octet-stream',
    Authorization: `Bearer ${token}`,
    'User-Agent': 'metadata-publisher-prepare-r-portable',
    'X-GitHub-Api-Version': '2022-11-28',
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
  const defaultUrl = DEFAULT_URLS[process.platform] && DEFAULT_URLS[process.platform][process.arch];
  const url = process.env.MP_R_PORTABLE_URL || defaultUrl;
  const githubToken = (process.env.MP_GITHUB_TOKEN || process.env.GITHUB_TOKEN || '').trim();

  if (!url) {
    throw new Error(
      `No portable R archive configured for platform ${process.platform}/${process.arch}. ` +
      'Set MP_R_PORTABLE_URL to an archive built for this host.'
    );
  }

  const archiveName = path.basename(new URL(url).pathname);
  const archivePath = path.join(tmpRoot, archiveName);
  const extractDir = path.join(tmpRoot, 'extract');

  console.log(`[prepare-r-portable] Downloading ${url}`);
  if (githubToken && parseGitHubReleaseUrl(url)) {
    await downloadGitHubReleaseAsset(url, archivePath, githubToken);
  } else {
    await download(url, archivePath);
  }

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
