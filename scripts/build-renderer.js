/** Bundles hardened main, picker, and About renderer entry points with browser-safe aliases. */

const path = require('path');
const esbuild = require('esbuild');

const root = path.resolve(__dirname, '..');

const aliasPlugin = {
    name: 'metadata-publisher-renderer-aliases',
    setup(build) {
        // Shared modules have desktop dependencies; resolve their renderer imports
        // to browser-safe implementations rather than leaking Node into the bundle.
        const i18nPath = path.join(root, 'src/i18n/index.ts');
        const browserI18nPath = path.join(root, 'src/renderer/main/browserI18n.ts');
        const utilsPath = path.join(root, 'src/library/utils.ts');
        const browserUtilsPath = path.join(root, 'src/renderer/main/browserUtils.ts');
        const browserEventsPath = path.join(root, 'src/renderer/main/browserEvents.ts');

        build.onResolve({ filter: /.*/ }, (args) => {
            if (args.path === 'events') {
                return { path: browserEventsPath };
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
            return null;
        });
    },
};

const rendererBundles = [
    {
        entry: 'src/renderer/main/mainBootstrap.ts',
        outfile: 'dist/renderer/mainApp.js',
    },
    {
        entry: 'src/renderer/picker/pickerApp.ts',
        outfile: 'dist/renderer/pickerApp.js',
    },
    {
        entry: 'src/renderer/about/aboutApp.ts',
        outfile: 'dist/renderer/aboutApp.js',
    },
];

const preloadBundles = [
    {
        entry: 'src/preload/preloadMain.ts',
        outfile: 'dist/preload/preloadMain.js',
    },
    {
        entry: 'src/preload/preloadPicker.ts',
        outfile: 'dist/preload/preloadPicker.js',
    },
    {
        entry: 'src/preload/preloadAbout.ts',
        outfile: 'dist/preload/preloadAbout.js',
    },
];

const buildRendererBundles = rendererBundles.map((bundle) => esbuild.build({
    entryPoints: [path.join(root, bundle.entry)],
    bundle: true,
    outfile: path.join(root, bundle.outfile),
    format: 'iife',
    platform: 'browser',
    target: ['es2022'],
    sourcemap: 'inline',
    plugins: [aliasPlugin],
}));

const buildPreloadBundles = preloadBundles.map((bundle) => esbuild.build({
    entryPoints: [path.join(root, bundle.entry)],
    bundle: true,
    outfile: path.join(root, bundle.outfile),
    format: 'cjs',
    platform: 'node',
    target: ['es2022'],
    sourcemap: 'inline',
    external: ['electron'],
}));

Promise.all([
    ...buildRendererBundles,
    ...buildPreloadBundles,
]).catch((error) => {
    console.error(error);
    process.exit(1);
});
