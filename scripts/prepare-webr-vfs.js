#!/usr/bin/env node
/** Downloads and validates the current WebR VFS published with the web release. */

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const zlib = require('zlib');
const requirements = require('../runtime-package-requirements.json');
const { meetsMinimumVersion } = require('./verify-r-portable');

const root = path.resolve(__dirname, '..');
const DEFAULT_BASE_URL = 'https://github.com/RODA/MetadataPublisher/releases/download/web';
const DEFAULT_TARGET_DIR = path.join(root, 'build', 'webr-vfs');
const ASSETS = ['library.data.gz', 'library.js.metadata'];
const MAX_DOWNLOAD_BYTES = {
    'library.data.gz': 256 * 1024 * 1024,
    'library.js.metadata': 16 * 1024 * 1024,
};

const trimTrailingSlashes = (value) => value.replace(/\/+$/, '');

const assetUrl = (baseUrl, assetName) => new URL(
    `${trimTrailingSlashes(baseUrl)}/${encodeURIComponent(assetName)}`
).href;

const redirectHeaders = (headers, fromUrl, toUrl) => {
    if (new URL(fromUrl).origin === new URL(toUrl).origin) {
        return headers;
    }

    return Object.fromEntries(Object.entries(headers || {}).filter(([name]) => (
        name.toLowerCase() !== 'authorization'
    )));
};

const requestBuffer = (url, options = {}) => new Promise((resolve, reject) => {
    const redirects = options.redirects ?? 0;
    if (redirects > 8) {
        reject(new Error(`Too many redirects while requesting ${url}`));
        return;
    }

    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        reject(new Error(`Unsupported VFS request protocol: ${parsed.protocol}`));
        return;
    }

    const transport = parsed.protocol === 'https:' ? https : http;
    const request = transport.get(parsed, { headers: options.headers || {} }, (response) => {
        if (
            response.statusCode &&
            response.statusCode >= 300 &&
            response.statusCode < 400 &&
            response.headers.location
        ) {
            response.resume();
            const redirected = new URL(response.headers.location, parsed).href;
            requestBuffer(redirected, {
                ...options,
                redirects: redirects + 1,
                headers: redirectHeaders(options.headers, url, redirected),
            }).then(resolve, reject);
            return;
        }
        if (response.statusCode !== 200) {
            response.resume();
            reject(new Error(`Request failed for ${url}: HTTP ${response.statusCode || 'unknown'}`));
            return;
        }

        const chunks = [];
        let bytes = 0;
        const maximumBytes = options.maximumBytes ?? 16 * 1024 * 1024;
        response.on('data', (chunk) => {
            bytes += chunk.length;
            if (bytes > maximumBytes) {
                response.destroy(new Error(`Response exceeds the ${maximumBytes}-byte limit: ${url}`));
                return;
            }
            chunks.push(chunk);
        });
        response.on('end', () => resolve(Buffer.concat(chunks)));
        response.on('error', reject);
    });
    request.on('error', reject);
});

const download = (url, destination, options = {}) => new Promise((resolve, reject) => {
    const redirects = options.redirects ?? 0;
    if (redirects > 8) {
        reject(new Error(`Too many redirects while downloading ${url}`));
        return;
    }

    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        reject(new Error(`Unsupported VFS download protocol: ${parsed.protocol}`));
        return;
    }

    const transport = parsed.protocol === 'https:' ? https : http;
    const headers = {
        ...(options.headers || {}),
        Accept: options.headers?.Accept || 'application/octet-stream',
        'Cache-Control': 'no-cache',
        Pragma: 'no-cache',
        'User-Agent': 'metadata-publisher-web-build',
    };
    const request = transport.get(parsed, {
        headers: {
            ...headers,
        },
    }, (response) => {
        if (
            response.statusCode &&
            response.statusCode >= 300 &&
            response.statusCode < 400 &&
            response.headers.location
        ) {
            response.resume();
            const redirected = new URL(response.headers.location, parsed).href;
            download(redirected, destination, {
                ...options,
                redirects: redirects + 1,
                headers: redirectHeaders(headers, url, redirected),
            })
                .then(resolve, reject);
            return;
        }

        if (response.statusCode !== 200) {
            response.resume();
            reject(new Error(`VFS download failed for ${url}: HTTP ${response.statusCode || 'unknown'}`));
            return;
        }

        const maximumBytes = options.maximumBytes ?? Number.POSITIVE_INFINITY;
        let receivedBytes = 0;
        const output = fs.createWriteStream(destination, { flags: 'wx' });
        const fail = (error) => {
            response.destroy();
            output.destroy();
            fs.rmSync(destination, { force: true });
            reject(error);
        };

        response.on('data', (chunk) => {
            receivedBytes += chunk.length;
            if (receivedBytes > maximumBytes) {
                fail(new Error(`VFS asset exceeds the ${maximumBytes}-byte limit: ${url}`));
            }
        });
        response.on('error', fail);
        output.on('error', fail);
        output.on('finish', () => output.close(() => resolve({
            bytes: receivedBytes,
            etag: response.headers.etag || null,
            lastModified: response.headers['last-modified'] || null,
        })));
        response.pipe(output);
    });

    request.on('error', reject);
});

const parseGitHubReleaseBaseUrl = (baseUrl) => {
    const match = trimTrailingSlashes(baseUrl).match(
        /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/releases\/download\/([^/]+)$/u
    );
    if (!match) {
        return null;
    }

    return {
        owner: match[1],
        repository: match[2],
        tag: decodeURIComponent(match[3]),
    };
};

const githubToken = () => {
    const environmentToken = String(
        process.env.MP_GITHUB_TOKEN || process.env.GH_TOKEN || process.env.GITHUB_TOKEN || ''
    ).trim();
    if (environmentToken) {
        return environmentToken;
    }

    const result = spawnSync('gh', ['auth', 'token', '--hostname', 'github.com'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
    });
    return result.status === 0 ? String(result.stdout || '').trim() : '';
};

const resolveReleaseAssets = async (baseUrl) => {
    const githubRelease = parseGitHubReleaseBaseUrl(baseUrl);
    if (!githubRelease) {
        return Object.fromEntries(ASSETS.map((assetName) => [assetName, {
            downloadUrl: assetUrl(baseUrl, assetName),
            publicUrl: assetUrl(baseUrl, assetName),
            headers: {},
        }]));
    }

    const token = githubToken();
    const headers = {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'metadata-publisher-web-build',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
    const releaseUrl = `https://api.github.com/repos/${encodeURIComponent(githubRelease.owner)}/${encodeURIComponent(githubRelease.repository)}/releases/tags/${encodeURIComponent(githubRelease.tag)}`;
    let release;
    try {
        release = JSON.parse((await requestBuffer(releaseUrl, { headers })).toString('utf8'));
    } catch (error) {
        throw new Error(
            `Could not resolve the GitHub VFS release ${githubRelease.owner}/${githubRelease.repository}@${githubRelease.tag}: ${error.message}`
        );
    }

    return Object.fromEntries(ASSETS.map((assetName) => {
        const asset = Array.isArray(release.assets)
            ? release.assets.find((candidate) => candidate?.name === assetName)
            : null;
        if (!asset?.url) {
            throw new Error(`The GitHub web release is missing ${assetName}.`);
        }
        return [assetName, {
            downloadUrl: asset.url,
            publicUrl: asset.browser_download_url || assetUrl(baseUrl, assetName),
            headers: {
                ...headers,
                Accept: 'application/octet-stream',
            },
        }];
    }));
};

const sha256File = (filePath) => crypto
    .createHash('sha256')
    .update(fs.readFileSync(filePath))
    .digest('hex');

const readPackageVersion = (text) => {
    const match = /^Version:\s*(\S+)\s*$/mu.exec(text);
    return match ? match[1] : '';
};

const validateVfsBundle = (directory) => {
    const dataPath = path.join(directory, 'library.data.gz');
    const metadataPath = path.join(directory, 'library.js.metadata');
    if (!fs.existsSync(dataPath) || !fs.existsSync(metadataPath)) {
        throw new Error('The WebR VFS release must contain library.data.gz and library.js.metadata.');
    }

    let metadata;
    try {
        metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
    } catch (error) {
        throw new Error(`Invalid WebR VFS metadata JSON: ${error.message}`);
    }

    if (metadata?.gzip !== true || !Array.isArray(metadata.files) || !metadata.files.length) {
        throw new Error('Invalid WebR VFS metadata structure.');
    }

    const remoteSize = Number(metadata.remote_package_size);
    const finalBoundary = Math.max(...metadata.files.map((entry) => Number(entry?.end)));
    if (!Number.isSafeInteger(remoteSize) || remoteSize <= 0 || finalBoundary !== remoteSize) {
        throw new Error('WebR VFS metadata boundaries do not match remote_package_size.');
    }

    let unpacked;
    try {
        unpacked = zlib.gunzipSync(fs.readFileSync(dataPath), { maxOutputLength: remoteSize });
    } catch (error) {
        throw new Error(`Invalid compressed WebR VFS data: ${error.message}`);
    }
    if (unpacked.length !== remoteSize) {
        throw new Error(`WebR VFS data size is ${unpacked.length}; expected ${remoteSize}.`);
    }

    const description = metadata.files.find((entry) => entry?.filename === '/DDIwR/DESCRIPTION');
    const sharedLibrary = metadata.files.find((entry) => entry?.filename === '/DDIwR/libs/DDIwR.so');
    if (!description || !sharedLibrary) {
        throw new Error('The WebR VFS does not contain the complete DDIwR package.');
    }

    const descriptionStart = Number(description.start);
    const descriptionEnd = Number(description.end);
    if (
        !Number.isSafeInteger(descriptionStart) ||
        !Number.isSafeInteger(descriptionEnd) ||
        descriptionStart < 0 ||
        descriptionEnd <= descriptionStart ||
        descriptionEnd > unpacked.length
    ) {
        throw new Error('The DDIwR DESCRIPTION entry has invalid VFS boundaries.');
    }

    const ddiwrVersion = readPackageVersion(
        unpacked.subarray(descriptionStart, descriptionEnd).toString('utf8')
    );
    if (!ddiwrVersion) {
        throw new Error('The DDIwR version could not be read from the WebR VFS.');
    }
    if (!meetsMinimumVersion(ddiwrVersion, requirements.DDIwR.minimumVersion)) {
        throw new Error(`WebR VFS contains DDIwR ${ddiwrVersion}; requires >= ${requirements.DDIwR.minimumVersion}.`);
    }

    return {
        ddiwrVersion,
        remoteSize,
        files: metadata.files.length,
        sha256: Object.fromEntries(ASSETS.map((assetName) => [
            assetName,
            sha256File(path.join(directory, assetName)),
        ])),
    };
};

const installPreparedBundle = (sourceDirectory, targetDirectory) => {
    const parent = path.dirname(targetDirectory);
    const staged = `${targetDirectory}.next-${process.pid}`;
    fs.mkdirSync(parent, { recursive: true });
    fs.rmSync(staged, { recursive: true, force: true });
    fs.mkdirSync(staged, { recursive: true });

    for (const assetName of ASSETS) {
        fs.copyFileSync(path.join(sourceDirectory, assetName), path.join(staged, assetName));
    }

    fs.rmSync(targetDirectory, { recursive: true, force: true });
    fs.renameSync(staged, targetDirectory);
};

const prepareWebRVfs = async (options = {}) => {
    const baseUrl = trimTrailingSlashes(
        String(options.baseUrl || process.env.MP_WEB_VFS_BASE_URL || DEFAULT_BASE_URL).trim()
    );
    const targetDirectory = path.resolve(
        options.targetDirectory || process.env.MP_WEB_VFS_TARGET_DIR || DEFAULT_TARGET_DIR
    );
    if (!baseUrl) {
        throw new Error('MP_WEB_VFS_BASE_URL must not be empty.');
    }

    const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'metadata-publisher-webr-vfs-'));
    const downloadAsset = options.downloadImpl || download;
    const sources = {};
    try {
        const releaseAssets = options.releaseAssets || await resolveReleaseAssets(baseUrl);
        for (const assetName of ASSETS) {
            const releaseAsset = releaseAssets[assetName];
            if (!releaseAsset?.downloadUrl) {
                throw new Error(`The resolved web release is missing ${assetName}.`);
            }
            console.log(`[prepare-webr-vfs] Downloading ${releaseAsset.publicUrl}`);
            const response = await downloadAsset(
                releaseAsset.downloadUrl,
                path.join(temporaryDirectory, assetName),
                {
                    headers: releaseAsset.headers,
                    maximumBytes: MAX_DOWNLOAD_BYTES[assetName],
                }
            );
            sources[assetName] = {
                url: releaseAsset.publicUrl,
                bytes: response.bytes,
                etag: response.etag,
                lastModified: response.lastModified,
            };
        }

        const validation = validateVfsBundle(temporaryDirectory);
        installPreparedBundle(temporaryDirectory, targetDirectory);
        fs.writeFileSync(path.join(targetDirectory, 'vfs-source.json'), `${JSON.stringify({
            schema: 'metadata-publisher-webr-vfs-source',
            releaseBaseUrl: baseUrl,
            ddiwrVersion: validation.ddiwrVersion,
            remoteSize: validation.remoteSize,
            files: validation.files,
            sha256: validation.sha256,
            assets: sources,
        }, null, 2)}\n`);

        console.log(
            `[prepare-webr-vfs] Prepared DDIwR ${validation.ddiwrVersion} from the MetadataPublisher web release.`
        );
        return { ...validation, targetDirectory };
    } finally {
        fs.rmSync(temporaryDirectory, { recursive: true, force: true });
    }
};

if (require.main === module) {
    prepareWebRVfs().catch((error) => {
        console.error(`[prepare-webr-vfs] ${error instanceof Error ? error.message : String(error)}`);
        process.exitCode = 1;
    });
}

module.exports = {
    ASSETS,
    DEFAULT_BASE_URL,
    DEFAULT_TARGET_DIR,
    prepareWebRVfs,
    resolveReleaseAssets,
    validateVfsBundle,
};
