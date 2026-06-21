#!/usr/bin/env node
/** Reports forbidden Electron and Node dependencies that cross renderer boundaries. */

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const srcDir = path.join(root, 'src');

const electronImport = /from\s+['"]electron['"]|require\(\s*['"]electron['"]\s*\)/;
const nodeBuiltinImport = /from\s+['"](node:)?(fs|path|os|child_process|events)['"]|require\(\s*['"](node:)?(fs|path|os|child_process|events)['"]\s*\)/;

const allowedElectronPaths = [
    'main.ts',
    'preload/',
    'host/electron/',
    'ipc/',
    'transport/electron/'
];

const browserPortablePaths = [
    'library/renderer/',
    'modules/backend/types.ts',
    'modules/backend/webBackend.ts',
    'modules/storage/',
    'transport/appClient.ts'
];

const ignoredDirs = new Set([
    'node_modules',
    'dist',
    'build',
    '.git'
]);

const toRepoPath = function(filePath) {
    return path.relative(srcDir, filePath).replace(/\\/g, '/');
};

const isAllowedElectronPath = function(repoPath) {
    return allowedElectronPaths.some((allowed) => {
        return repoPath === allowed || repoPath.startsWith(allowed);
    });
};

const isBrowserPortablePath = function(repoPath) {
    return browserPortablePaths.some((portablePath) => {
        return repoPath === portablePath || repoPath.startsWith(portablePath);
    });
};

const listTypeScriptFiles = function(dir) {
    const files = [];

    fs.readdirSync(dir, {
        withFileTypes: true
    }).forEach((entry) => {
        if (ignoredDirs.has(entry.name)) {
            return;
        }

        const fullPath = path.join(dir, entry.name);

        if (entry.isDirectory()) {
            files.push(...listTypeScriptFiles(fullPath));
            return;
        }

        if (entry.isFile() && fullPath.endsWith('.ts')) {
            files.push(fullPath);
        }
    });

    return files;
};

const main = function() {
    if (!fs.existsSync(srcDir)) {
        console.error(`[architecture] Missing source directory: ${srcDir}`);
        process.exit(1);
    }

    const violations = [];
    const browserPortabilityViolations = [];

    listTypeScriptFiles(srcDir).forEach((filePath) => {
        const repoPath = toRepoPath(filePath);
        const text = fs.readFileSync(filePath, 'utf8');

        if (electronImport.test(text) && !isAllowedElectronPath(repoPath)) {
            violations.push(repoPath);
        }

        if (isBrowserPortablePath(repoPath) && nodeBuiltinImport.test(text)) {
            browserPortabilityViolations.push(repoPath);
        }
    });

    if (!violations.length) {
        console.log('[architecture] No Electron imports outside approved host/bridge paths.');
    } else {
        console.log('[architecture] Electron imports outside approved host/bridge paths:');
        violations.sort().forEach((filePath) => {
            console.log(`  - src/${filePath}`);
        });
        console.log(`\n[architecture] Electron baseline count: ${violations.length}`);
    }

    if (!browserPortabilityViolations.length) {
        console.log('[architecture] No Node builtin imports in browser-portable renderer/client paths.');
    } else {
        console.log('[architecture] Node builtin imports in browser-portable renderer/client paths:');
        browserPortabilityViolations.sort().forEach((filePath) => {
            console.log(`  - src/${filePath}`);
        });
        console.log(`\n[architecture] Browser-portability baseline count: ${browserPortabilityViolations.length}`);
    }

    if (violations.length || browserPortabilityViolations.length) {
        process.exit(1);
    }
};

main();
