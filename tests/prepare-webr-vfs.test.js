const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const zlib = require('node:zlib');

const {
    prepareWebRVfs,
    validateVfsBundle,
} = require('../scripts/prepare-webr-vfs');

const makeFixture = (directory, version = '9.8.7') => {
    const files = [
        { filename: '/.vfs-index.json', contents: '{}' },
        { filename: '/DDIwR/DESCRIPTION', contents: `Package: DDIwR\nVersion: ${version}\n` },
        { filename: '/DDIwR/libs/DDIwR.so', contents: 'wasm-side-module' },
    ];
    const chunks = [];
    let position = 0;
    const metadataFiles = files.map((entry) => {
        const bytes = Buffer.from(entry.contents);
        const record = { filename: entry.filename, start: position, end: position + bytes.length };
        position += bytes.length;
        chunks.push(bytes);
        return record;
    });
    const unpacked = Buffer.concat(chunks);
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, 'library.data.gz'), zlib.gzipSync(unpacked));
    fs.writeFileSync(path.join(directory, 'library.js.metadata'), JSON.stringify({
        files: metadataFiles,
        remote_package_size: unpacked.length,
        gzip: true,
    }));
};

test('validates a complete WebR VFS and reads its DDIwR version', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'metadata-publisher-vfs-validation-'));
    try {
        makeFixture(directory, '1.2.3');
        const result = validateVfsBundle(directory);
        assert.equal(result.ddiwrVersion, '1.2.3');
        assert.equal(result.files, 3);
        assert.match(result.sha256['library.data.gz'], /^[a-f0-9]{64}$/u);
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

test('downloads both release assets afresh and stages their provenance', async () => {
    const source = fs.mkdtempSync(path.join(os.tmpdir(), 'metadata-publisher-vfs-source-'));
    const target = fs.mkdtempSync(path.join(os.tmpdir(), 'metadata-publisher-vfs-target-'));
    makeFixture(source, '4.5.6');
    const requests = [];

    try {
        const result = await prepareWebRVfs({
            baseUrl: 'https://downloads.example.test/web',
            targetDirectory: target,
            downloadImpl: async (url, destination) => {
                requests.push(url);
                const fileName = path.basename(new URL(url).pathname);
                const sourcePath = path.join(source, fileName);
                fs.copyFileSync(sourcePath, destination);
                return {
                    bytes: fs.statSync(destination).size,
                    etag: `"${fileName}"`,
                    lastModified: null,
                };
            },
        });
        assert.equal(result.ddiwrVersion, '4.5.6');
        assert.equal(requests.length, 2);
        assert.deepEqual(requests.map((url) => path.basename(new URL(url).pathname)), [
            'library.data.gz',
            'library.js.metadata',
        ]);
        const provenance = JSON.parse(fs.readFileSync(path.join(target, 'vfs-source.json'), 'utf8'));
        assert.equal(provenance.ddiwrVersion, '4.5.6');
        assert.match(provenance.sha256['library.js.metadata'], /^[a-f0-9]{64}$/u);
        assert.equal(validateVfsBundle(target).ddiwrVersion, '4.5.6');

        makeFixture(source, '4.5.7');
        const refreshed = await prepareWebRVfs({
            baseUrl: 'https://downloads.example.test/web',
            targetDirectory: target,
            downloadImpl: async (url, destination) => {
                requests.push(url);
                const fileName = path.basename(new URL(url).pathname);
                fs.copyFileSync(path.join(source, fileName), destination);
                return {
                    bytes: fs.statSync(destination).size,
                    etag: `"refreshed-${fileName}"`,
                    lastModified: null,
                };
            },
        });
        assert.equal(refreshed.ddiwrVersion, '4.5.7');
        assert.equal(requests.length, 4);
        assert.equal(validateVfsBundle(target).ddiwrVersion, '4.5.7');
    } finally {
        fs.rmSync(source, { recursive: true, force: true });
        fs.rmSync(target, { recursive: true, force: true });
    }
});

test('rejects metadata whose final boundary does not match the VFS size', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'metadata-publisher-vfs-invalid-'));
    try {
        makeFixture(directory);
        const metadataPath = path.join(directory, 'library.js.metadata');
        const metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
        metadata.remote_package_size += 1;
        fs.writeFileSync(metadataPath, JSON.stringify(metadata));
        assert.throws(() => validateVfsBundle(directory), /boundaries do not match/u);
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

test('WebR staging rejects the same outdated package contract as native R',()=>{
    const directory=fs.mkdtempSync(path.join(os.tmpdir(),'mp-old-webr-'));
    try {makeFixture(directory,'0.21');assert.throws(()=>validateVfsBundle(directory),/requires >= 0.22/);}
    finally {fs.rmSync(directory,{recursive:true,force:true});}
});
