/** Bundles the WebR web portal entry point with browser-safe polyfills and mocks. */

const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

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

const writeRootIndex = () => {
    const sourcePath = path.join(root, 'src', 'pages', 'portal.html');
    const targetPath = path.join(outDir, 'index.html');
    const html = fs.readFileSync(sourcePath, 'utf8')
        .replace(/href="\.\.\/css\//g, 'href="css/')
        .replace(/src="\.\.\/\.\.\/dist\/portal\/portalApp\.js"/g, 'src="portal/portalApp.js"');

    fs.writeFileSync(targetPath, html);
};

const writePickerHtml = () => {
    const sourcePath = path.join(root, 'src', 'pages', 'picker.html');
    const targetPath = path.join(outDir, 'picker.html');
    const html = fs.readFileSync(sourcePath, 'utf8')
        .replace(/href="\.\.\/css\//g, 'href="css/')
        .replace(/src="\.\.\/\.\.\/dist\/renderer\/pickerApp\.js"/g, 'src="portal/pickerApp.js"');

    fs.writeFileSync(targetPath, html);
};

const writeDefaultHostConfig = () => {
    const targetPath = path.join(outDir, 'host-config.json');
    fs.writeFileSync(targetPath, `${JSON.stringify({
        schema: 'metadata-publisher-host-config',
        runtime: { kind: 'webr' },
    }, null, 2)}\n`);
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
writeRootIndex();
writePickerHtml();
writeDefaultHostConfig();

esbuild.build({
    entryPoints: {
        portalApp: path.join(root, 'src/portalBootstrap.ts'),
        pickerApp: path.join(root, 'src/portalPickerBootstrap.ts'),
    },
    bundle: true,
    outdir: path.join(outDir, 'portal'),
    format: 'iife',
    platform: 'browser',
    target: ['es2022'],
    sourcemap: 'inline',
    plugins: [aliasPlugin],
}).then(() => {
    for (const fileName of ['portalApp.js', 'pickerApp.js']) {
        const outputPath = path.join(outDir, 'portal', fileName);
        const source = fs.readFileSync(outputPath, 'utf8');
        fs.writeFileSync(outputPath, source.replaceAll('../assets/', 'assets/'));
    }
    console.log('[portal-build] Web Portal compiled successfully: dist/web/index.html');
}).catch((error) => {
    console.error('[portal-build] Web Portal compilation failed:', error);
    process.exit(1);
});
