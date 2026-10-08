#!/usr/bin/env node
/** Downloads, verifies, and stages the platform-specific portable R runtime for packaging. */

const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const { spawn, spawnSync } = require('child_process');
const { verifyRuntime } = require('./verify-r-portable');

const root = path.resolve(__dirname, '..');
const targetDir = path.join(root, 'R-runtime');

const DEFAULT_BASE_URL = 'https://github.com/dusadrian/binaries/releases/download/R_Portable';

const ARCHIVE_FILENAMES = {
  darwin: {
    arm64: 'darwin-arm64.tar.gz',
    x64: 'darwin-x86.tar.gz',
  },
  linux: {
    x64: 'linux-x86.tar.gz',
  },
  win32: {
    x64: 'windows-x86.zip',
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

function resolveArchiveFilename(platform, arch) {
  return ARCHIVE_FILENAMES[platform] && ARCHIVE_FILENAMES[platform][arch];
}

function trimTrailingSlashes(value) {
  return value.replace(/\/+$/, '');
}

function resolveUrlFromBase(baseUrl, archiveName) {
  const trimmedBaseUrl = trimTrailingSlashes(baseUrl);
  const githubTreeMatch = trimmedBaseUrl.match(
    /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/tree\/([^/]+)(?:\/(.*))?$/
  );
  if (githubTreeMatch) {
    const [, owner, repo, ref, subdir = ''] = githubTreeMatch;
    const encodedParts = [subdir, archiveName]
      .filter(Boolean)
      .flatMap((part) => part.split('/'))
      .filter(Boolean)
      .map(encodeURIComponent);
    return `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(ref)}/${encodedParts.join('/')}`;
  }

  const githubBlobMatch = trimmedBaseUrl.match(
    /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.*)$/
  );
  if (githubBlobMatch) {
    const [, owner, repo, ref, filePath] = githubBlobMatch;
    const baseDir = path.posix.dirname(filePath);
    const pathParts = [baseDir, archiveName]
      .flatMap((part) => part.split('/'))
      .filter(Boolean)
      .map(encodeURIComponent);
    return `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(ref)}/${pathParts.join('/')}`;
  }

  return `${trimmedBaseUrl}/${encodeURIComponent(archiveName)}`;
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

function stageRuntime(extractedRoot, destination = targetDir, verify = verifyRuntime) {
  // Validate the download before touching the working local runtime.
  const versions = verify(extractedRoot);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const staged = fs.mkdtempSync(`${destination}.next-`);
  const backup = `${staged}.previous`;
  try {
    fs.cpSync(extractedRoot, staged, { recursive: true });
    verify(staged);
    if (fs.existsSync(destination)) fs.renameSync(destination, backup);
    try {
      fs.renameSync(staged, destination);
    } catch (error) {
      if (fs.existsSync(backup)) fs.renameSync(backup, destination);
      throw error;
    }
    fs.rmSync(backup, { recursive: true, force: true });
    return versions;
  } finally {
    fs.rmSync(staged, { recursive: true, force: true });
  }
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

async function main(tmpRoot) {
  const archiveName = resolveArchiveFilename(process.platform, process.arch);
  const baseUrl = (process.env.MP_R_PORTABLE_BASE_URL || DEFAULT_BASE_URL).trim();
  const url = (process.env.MP_R_PORTABLE_URL || '').trim() || (archiveName && baseUrl
    ? resolveUrlFromBase(baseUrl, archiveName)
    : '');
  let githubToken = (process.env.MP_GITHUB_TOKEN || process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '').trim();
  if (!githubToken && parseGitHubReleaseUrl(url)) {
    const result = spawnSync('gh', ['auth', 'token', '--hostname', 'github.com'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    });
    if (result.status === 0) githubToken = String(result.stdout || '').trim();
  }

  if (!url) {
    throw new Error(
      `No portable R archive configured for platform ${process.platform}/${process.arch}. ` +
      'Set MP_R_PORTABLE_URL to an archive URL or MP_R_PORTABLE_BASE_URL to a directory containing per-platform archives.'
    );
  }

  const resolvedArchiveName = path.basename(new URL(url).pathname);
  const archivePath = path.join(tmpRoot, resolvedArchiveName);
  const extractDir = path.join(tmpRoot, 'extract');

  console.log(`[prepare-r-portable] Downloading ${url}`);
  if (githubToken && parseGitHubReleaseUrl(url)) {
    await downloadGitHubReleaseAsset(url, archivePath, githubToken);
  } else {
    await download(url, archivePath);
  }

  console.log(`[prepare-r-portable] Extracting ${resolvedArchiveName}`);
  await extractArchive(archivePath, extractDir);

  const extractedRoot = detectExtractedRoot(extractDir);
  // An explicit source build can upgrade a published older package. Keep the
  // normal version/API validation and atomic replacement after compilation.
  if (process.env.MP_R_PORTABLE_DDIWR_SOURCE) {
    require('./install-ddiwr-source').installSource(extractedRoot, process.env.MP_R_PORTABLE_DDIWR_SOURCE);
  }
  const versions = stageRuntime(extractedRoot);

  console.log(`[prepare-r-portable] Prepared ${targetDir} with DDIwR ${versions.DDIwR}`);
}

if (require.main === module) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'metadata-publisher-r-portable-'));
  main(tmpRoot)
    .catch((error) => {
      console.error(error && error.message ? error.message : error);
      process.exitCode = 1;
    })
    .finally(() => {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    });
}

module.exports = { stageRuntime };
