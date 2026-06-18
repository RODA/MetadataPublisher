const path = require('path');
const esbuild = require('esbuild');

const root = path.resolve(__dirname, '..');

const aliasPlugin = {
    name: 'metadata-publisher-renderer-aliases',
    setup(build) {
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

esbuild.build({
    entryPoints: [path.join(root, 'src/renderer/main/mainApp.ts')],
    bundle: true,
    outfile: path.join(root, 'dist/renderer/mainApp.js'),
    format: 'iife',
    platform: 'browser',
    target: ['es2022'],
    sourcemap: 'inline',
    plugins: [aliasPlugin],
}).catch((error) => {
    console.error(error);
    process.exit(1);
});
