/** Bundles the WebR web portal entry point with browser-safe polyfills and mocks. */

const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');
const { createHash } = require('crypto');

const root = path.resolve(__dirname, '..');
const outDir = path.join(root, 'dist', 'web');
const sourceLibraryRDir = path.join(root, 'src', 'library', 'R');
const preparedWebRVfsDir = path.resolve(
    process.env.MP_WEB_VFS_TARGET_DIR || path.join(root, 'build', 'webr-vfs')
);

const copyDirectory = (source, target, options = {}) => {
    if (!fs.existsSync(source)) {
        return;
    }

    fs.mkdirSync(target, { recursive: true });

    for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
        if (options.excludeNames?.has(entry.name)) {
            continue;
        }
        const sourcePath = path.join(source, entry.name);
        const targetPath = path.join(target, entry.name);

        if (entry.isDirectory()) {
            copyDirectory(sourcePath, targetPath, options);
            continue;
        }

        fs.copyFileSync(sourcePath, targetPath);
    }
};

const writeRootIndex = (portalAppName) => {
    const sourcePath = path.join(root, 'src', 'pages', 'portal.html');
    const targetPath = path.join(outDir, 'index.html');
    const html = fs.readFileSync(sourcePath, 'utf8')
        .replace(/href="\.\.\/css\//g, 'href="css/')
        .replace(/src="\.\.\/\.\.\/dist\/portal\/portalApp\.js"/g, `src="portal/${portalAppName}"`);

    fs.writeFileSync(targetPath, html);
};

const writePickerHtml = (pickerAppName) => {
    const sourcePath = path.join(root, 'src', 'pages', 'picker.html');
    const targetPath = path.join(outDir, 'picker.html');
    const html = fs.readFileSync(sourcePath, 'utf8')
        .replace(/href="\.\.\/css\//g, 'href="css/')
        .replace(/src="\.\.\/\.\.\/dist\/renderer\/pickerApp\.js"/g, `src="portal/${pickerAppName}"`);

    fs.writeFileSync(targetPath, html);
};

const writeDefaultHostConfig = (runtimeDirectory) => {
    const targetPath = path.join(outDir, 'host-config.json');
    fs.writeFileSync(targetPath, `${JSON.stringify({
        schema: 'metadata-publisher-host-config',
        runtime: { kind: 'webr', webrUrl: `${runtimeDirectory}/` },
    }, null, 2)}\n`);
};

const listFiles = (directory) => fs.readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
        const entryPath = path.join(directory, entry.name);
        return entry.isDirectory() ? listFiles(entryPath) : [entryPath];
    });

const contentHash = (value) => createHash('sha256').update(value).digest('hex').slice(0, 16);

const copyStampedWebRRuntime = () => {
    const source = path.join(root, 'node_modules', 'webr', 'dist');
    const digest = createHash('sha256');
    for (const filePath of listFiles(source).sort()) {
        digest.update(path.relative(source, filePath));
        digest.update(fs.readFileSync(filePath));
    }
    const stamp = digest.digest('hex').slice(0, 16);
    const directory = `webr-${stamp}`;
    copyDirectory(source, path.join(outDir, directory));
    return { directory, stamp };
};

const finalizeBundle = (fileName) => {
    const originalPath = path.join(outDir, 'portal', fileName);
    const source = fs.readFileSync(originalPath, 'utf8').replaceAll('../assets/', 'assets/');
    const extension = path.extname(fileName);
    const baseName = path.basename(fileName, extension);
    const stampedName = `${baseName}-${contentHash(source)}${extension}`;
    fs.writeFileSync(path.join(outDir, 'portal', stampedName), source);
    fs.rmSync(originalPath);
    return stampedName;
};

const writeServiceWorker = (runtimeStamp, immutableAssets) => {
    const sourcePath = path.join(root, 'src', 'portalServiceWorker.js');
    const source = fs.readFileSync(sourcePath, 'utf8');
    for (const placeholder of [
        'METADATA_PUBLISHER_BUILD_ID',
        'METADATA_PUBLISHER_RUNTIME_STAMP',
        'METADATA_PUBLISHER_IMMUTABLE_ASSETS',
    ]) {
        if (!source.includes(placeholder)) {
            throw new Error(`portalServiceWorker.js is missing ${placeholder}.`);
        }
    }
    const buildId = contentHash(JSON.stringify(immutableAssets));
    fs.writeFileSync(path.join(outDir, 'service-worker.js'), source
        .replaceAll('METADATA_PUBLISHER_BUILD_ID', buildId)
        .replaceAll('METADATA_PUBLISHER_RUNTIME_STAMP', runtimeStamp)
        .replaceAll('METADATA_PUBLISHER_IMMUTABLE_ASSETS', JSON.stringify(immutableAssets)));
};

const copyWebRLibraryBundle = () => {
    const bundleFiles = [
        'library.data.gz',
        'library.js.metadata',
        'vfs-source.json',
    ];
    const targetDir = path.join(outDir, 'webr-library');

    fs.mkdirSync(targetDir, { recursive: true });

    for (const fileName of bundleFiles) {
        const sourcePath = path.join(preparedWebRVfsDir, fileName);
        if (!fs.existsSync(sourcePath)) {
            throw new Error(
                `Prepared WebR VFS is missing ${fileName}. Run npm run build:web so the release assets are downloaded first.`
            );
        }
        fs.copyFileSync(sourcePath, path.join(targetDir, fileName));
    }
};

const aliasPlugin = {
    name: 'metadata-publisher-portal-aliases',
    setup(build) {
        const i18nPath = path.join(root, 'src/i18n/index.ts');
        const browserI18nPath = path.join(root, 'src/renderer/main/browserI18n.ts');

        const utilsPath = path.join(root, 'src/library/utils.ts');
        const browserUtilsPath = path.join(root, 'src/renderer/main/browserUtils.ts');

        const settingsPath = path.join(root, 'src/modules/settings.ts');
        const browserSettingsPath = path.join(root, 'src/renderer/main/browserSettings.ts');

        const nativeRPath = path.join(root, 'src/modules/backend/nativeR.ts');
        const nativeRMockPath = path.join(root, 'src/modules/backend/nativeRMock.ts');

        const fsMockPath = path.join(root, 'src/modules/storage/fsMock.ts');
        const osMockPath = path.join(root, 'src/modules/storage/osMock.ts');
        const portalIpcBridgePath = path.join(root, 'src/transport/portalIpcBridge.ts');
        const browserEventsPath = path.join(root, 'src/renderer/main/browserEvents.ts');

        build.onResolve({ filter: /.*/ }, (args) => {
            // Polyfill Node events
            if (args.path === 'events') {
                return { path: browserEventsPath };
            }
            // Polyfill Node fs
            if (args.path === 'fs' || args.path === 'node:fs') {
                return { path: fsMockPath };
            }
            // Polyfill Node os
            if (args.path === 'os' || args.path === 'node:os') {
                return { path: osMockPath };
            }
            // Polyfill Node path
            if (args.path === 'path' || args.path === 'node:path') {
                return { path: require.resolve('path-browserify') };
            }
            // Mock Electron
            if (args.path === 'electron') {
                return { path: portalIpcBridgePath };
            }

            if (!args.resolveDir || !args.path.startsWith('.')) {
                return null;
            }

            const resolved = path.resolve(args.resolveDir, args.path);
            const candidates = [
                resolved,
                `${resolved}.ts`,
                path.join(resolved, 'index.ts'),
            ];

            if (candidates.includes(i18nPath)) {
                return { path: browserI18nPath };
            }
            if (candidates.includes(utilsPath)) {
                return { path: browserUtilsPath };
            }
            if (candidates.includes(settingsPath)) {
                return { path: browserSettingsPath };
            }
            if (candidates.includes(nativeRPath)) {
                return { path: nativeRMockPath };
            }

            return null;
        });
    },
};

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

copyDirectory(path.join(root, 'src', 'css'), path.join(outDir, 'css'));
copyDirectory(path.join(root, 'src', 'assets'), path.join(outDir, 'assets'));
copyDirectory(sourceLibraryRDir, path.join(outDir, 'library', 'R'), {
    excludeNames: new Set(['library.data.gz', 'library.js.metadata']),
});
copyDirectory(path.join(root, 'src', 'library', 'renderer', 'tree', 'json'), path.join(outDir, 'library', 'renderer', 'tree', 'json'));
copyWebRLibraryBundle();
const buildPortal = async () => {
    await esbuild.build({
        entryPoints: {
            portalApp: path.join(root, 'src/portalBootstrap.ts'),
            pickerApp: path.join(root, 'src/portalPickerBootstrap.ts'),
        },
        bundle: true,
        outdir: path.join(outDir, 'portal'),
        format: 'iife',
        platform: 'browser',
        target: ['es2022'],
        sourcemap: false,
        plugins: [aliasPlugin],
    });
    const portalAppName = finalizeBundle('portalApp.js');
    const pickerAppName = finalizeBundle('pickerApp.js');
    const runtime = copyStampedWebRRuntime();
    writeRootIndex(portalAppName);
    writePickerHtml(pickerAppName);
    writeDefaultHostConfig(runtime.directory);
    writeServiceWorker(runtime.stamp, [
        `portal/${portalAppName}`,
        `portal/${pickerAppName}`,
    ]);
    console.log('[portal-build] Web Portal compiled successfully: dist/web/index.html');
};

buildPortal().catch((error) => {
    console.error('[portal-build] Web Portal compilation failed:', error);
    process.exit(1);
});
