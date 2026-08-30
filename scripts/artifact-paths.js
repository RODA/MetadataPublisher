/**
 * Resolves the built artifact names, so everything that has to find them agrees on one
 * convention. The rename scripts produce these names and the notarization and publish
 * steps consume them; when two places each carried their own copy of the convention,
 * they drifted and a mismatch went unnoticed.
 */

const fs = require('fs');
const path = require('path');

const projectRoot = path.resolve(__dirname, '..');

const productFileName = () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'));
    const productName = String(pkg.build?.productName || pkg.name || 'MetadataPublisher').trim();
    return productName.replace(/\s+/g, '_');
};

/**
 * The macOS disk images that are actually present, in a stable order. Names are
 * deliberately version-free so published download links stay valid across releases.
 */
const productDmgPaths = ({ required = true } = {}) => {
    const nameFile = productFileName();
    const outputDir = path.join(projectRoot, 'build', 'output');
    const candidates = [
        path.join(outputDir, `${nameFile}_silicon.dmg`),
        path.join(outputDir, `${nameFile}_intel.dmg`),
    ];

    const paths = candidates.filter((candidate) => fs.existsSync(candidate));

    if (required && paths.length === 0) {
        throw new Error(`Missing built DMG: looked for ${candidates.join(' and ')}`);
    }

    return paths;
};

/**
 * The macOS auto-update channel: the per-architecture metadata file, the zip it points
 * at, and that zip's blockmap. These keep the names electron-builder gave them, because
 * the metadata records those names and their checksums; renaming any of them breaks
 * updating. Only the disk image is renamed for humans.
 */
const updateChannelPaths = () => {
    const outputDir = path.join(projectRoot, 'build', 'output');
    if (!fs.existsSync(outputDir)) return [];

    return fs.readdirSync(outputDir)
        .filter((name) => /-mac\.yml$/.test(name) || /\.zip$/.test(name) || /\.zip\.blockmap$/.test(name))
        .sort()
        .map((name) => path.join(outputDir, name));
};

/** The unpacked application bundles electron-builder left behind, one per architecture. */
const productAppPaths = () => {
    const outputDir = path.join(projectRoot, 'build', 'output');
    if (!fs.existsSync(outputDir)) return [];

    return fs.readdirSync(outputDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && entry.name.startsWith('mac'))
        .map((entry) => path.join(outputDir, entry.name, 'MetadataPublisher.app'))
        .filter((candidate) => fs.existsSync(candidate));
};

/** The per-architecture auto-update metadata files, `<channel>-mac.yml`. */
const updateChannelMetadataPaths = () => {
    return updateChannelPaths().filter((candidate) => candidate.endsWith('-mac.yml'));
};

/** The architecture a `<channel>-mac.yml` belongs to, from the channel its build set. */
const archForChannelMetadata = (channelPath) => {
    const name = path.basename(channelPath);
    const match = /^latest-([a-z0-9_]+)-mac\.yml$/i.exec(name);
    return match ? match[1].toLowerCase() : null;
};

/**
 * The unpacked application for one architecture. electron-builder names the directory
 * after the architecture except for x64, which gets a bare `mac`. Pairing has to be
 * exact: rebuilding one architecture's updater ZIP from another's application would
 * hand those users a binary that cannot run.
 */
const productAppPathForArch = (arch) => {
    const directories = {
        arm64: 'mac-arm64',
        x64: 'mac',
        universal: 'mac-universal',
    };
    const directory = directories[arch];
    if (!directory) return null;

    const candidate = path.join(projectRoot, 'build', 'output', directory, 'MetadataPublisher.app');
    return fs.existsSync(candidate) ? candidate : null;
};

module.exports = {
    projectRoot,
    productFileName,
    productDmgPaths,
    productAppPaths,
    productAppPathForArch,
    updateChannelPaths,
    updateChannelMetadataPaths,
    archForChannelMetadata,
};
