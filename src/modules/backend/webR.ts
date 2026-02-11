import * as fs from 'fs';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { dialog } from 'electron';
import { ungzip } from 'pako';
import { resolveBundledRDir } from '../appPaths';
import type { Backend, BackendRunOptions, BackendRunResult } from './types';
import { parseRunResult } from './rUtils';

const development = process.env.NODE_ENV === 'development';
const webrDebug = development || process.env.MP_WEBR_DEBUG === '1';

let webR: WebR | null = null;
let webRInitPromise: Promise<void> | null = null;
let webRInitialized = false;
let workerPathPatched = false;
let webRCtor: any = null;
let webRWindowsPatched = false;

type WebR = any;

const patchNodeWorkerPath = () => {
    if (workerPathPatched) return;
    workerPathPatched = true;
    try {
        // WebR may pass worker filenames in forms that Node ESM worker loading rejects:
        // - Windows absolute paths ("C:\\...")
        // - file:// URLs as plain strings (must be wrapped in new URL(...))
        // Normalize them here as a safety net.
        const workerThreads = require('worker_threads');
        const NativeWorker = workerThreads.Worker;
        if (!NativeWorker) return;

        class URLAwareWorker extends NativeWorker {
            constructor(filename: any, options?: any) {
                let target = filename;
                const before = (() => {
                    try {
                        if (typeof filename === 'string') return filename;
                        if (filename && typeof filename === 'object' && typeof (filename as any).href === 'string') {
                            return String((filename as any).href);
                        }
                        return String(filename);
                    } catch {
                        return '<unprintable>';
                    }
                })();
                if (typeof target === 'string' && /^file:\/\//i.test(target)) {
                    target = new URL(target);
                }
                if (typeof target === 'string' && /^[A-Za-z]:[\\/]/.test(target)) {
                    target = pathToFileURL(target);
                }
                if (
                    target &&
                    typeof target === 'object' &&
                    typeof (target as any).protocol === 'string' &&
                    /^[A-Za-z]:$/i.test(String((target as any).protocol))
                ) {
                    const raw = String((target as any).href ?? '');
                    if (raw) {
                        const normalized = raw.replace(/\\/g, '/');
                        target = /^\/[A-Za-z]:\//.test(normalized)
                            ? normalized.slice(1)
                            : normalized;
                    }
                }
                // Keep file:// URLs as URL objects for module workers on Windows.
                if (webrDebug) {
                    const after = (() => {
                        try {
                            if (typeof target === 'string') return target;
                            if (target && typeof target === 'object' && typeof (target as any).href === 'string') {
                                return String((target as any).href);
                            }
                            return String(target);
                        } catch {
                            return '<unprintable>';
                        }
                    })();
                    try {
                        console.log('[WebR worker patch] Worker filename normalization', {
                            before,
                            after,
                            beforeType: typeof filename,
                            afterType: typeof target,
                        });
                    } catch {}
                }
                super(target, options);
                if (webrDebug) {
                    this.on('error', (err: unknown) => {
                        try { console.error('[WebR worker patch] Worker error', err); } catch {}
                    });
                    this.on('exit', (code: number) => {
                        try { console.log('[WebR worker patch] Worker exit', { code }); } catch {}
                    });
                }
            }
        }

        workerThreads.Worker = URLAwareWorker as any;
        (globalThis as any).Worker = URLAwareWorker as any;
        if (webrDebug) {
            try { console.log('[WebR worker patch] Installed Node Worker normalization shim.'); } catch {}
        }
    } catch {
        // noop: best effort only
        if (webrDebug) {
            try { console.warn('[WebR worker patch] Failed to install Node Worker normalization shim.'); } catch {}
        }
    }
};

const getWebRCtor = (): any => {
    if (webRCtor) return webRCtor;
    patchWebRWindowsImport();
    // Load webR only after worker patching so it captures the wrapped Worker ctor.
    const mod = require('webr');
    webRCtor = mod?.WebR ?? mod?.default?.WebR;
    if (!webRCtor) {
        throw new Error('Failed to load WebR constructor from "webr" module.');
    }
    return webRCtor;
};

const patchWebRWindowsImport = () => {
    if (webRWindowsPatched || process.platform !== 'win32') return;
    webRWindowsPatched = true;
    try {
        const webrEntry = require.resolve('webr');
        const webrDistDir = path.dirname(webrEntry);
        const workerJs = path.join(webrDistDir, 'webr-worker.js');
        const src = fs.readFileSync(workerJs, 'utf8');
        const needle = 'else if(L)Tt=async e=>{await import((await import("path")).default.resolve(e))};';
        if (!src.includes(needle)) {
            if (webrDebug) {
                try { console.warn('[WebR windows patch] Expected import snippet not found; skipping patch.'); } catch {}
            }
            return;
        }
        const replacement = 'else if(L)Tt=async e=>{let r=(await import("path")).default.resolve(e),t=(await import("url")).pathToFileURL(r);await import(t.href)};';
        const out = src.replace(needle, replacement);
        if (out !== src) {
            fs.writeFileSync(workerJs, out, 'utf8');
            if (webrDebug) {
                try { console.log('[WebR windows patch] Patched webr-worker.js for file:// import on Windows.'); } catch {}
            }
        }
    } catch (error) {
        if (webrDebug) {
            try { console.warn('[WebR windows patch] Failed to patch webr-worker.js:', error); } catch {}
        }
    }
};

const getWebR = (): WebR => {
    if (!webR) {
        patchNodeWorkerPath();
        const WebR = getWebRCtor();
        const options: any = { interactive: false };
        // WebR worker internals in Node resolve R.js via path.resolve(baseUrl + "R.js"),
        // so baseUrl must be a filesystem path, not a file:// URL.
        // The Worker shim normalizes this path to a file URL when needed.
        try {
            const webrEntry = require.resolve('webr');
            let distDir = path.dirname(webrEntry);
            if (!distDir.endsWith(path.sep)) distDir += path.sep;
            options.baseUrl = distDir;
            if (webrDebug) {
                try { console.log('[Main] WebR options', { platform: process.platform, baseUrl: options.baseUrl }); } catch {}
            }
        } catch {}

        webR = new WebR(options);
    }
    return webR;
};

const mount = async (obj: { what: string; where: string }): Promise<void> => {
    const webR = getWebR();
    try {
        await webR.FS.unmount(obj.where);
    } catch (error) {
        try {
            await webR.FS.mkdir(obj.where);
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            dialog.showErrorBox('Failed to make ' + obj.where, errorMessage);
            throw error;
        }
    }

    try {
        await webR.FS.mount(
            'NODEFS',
            { root: obj.what },
            obj.where
        );
    } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        dialog.showErrorBox('Failed to mount ' + obj.what + ' to ' + obj.where, errorMessage);
        throw error;
    }
};

const initWebR = async (): Promise<void> => {
    const webR = getWebR();
    if (development) console.log('[Main] WebR init start');
    if (webrDebug) {
        try { console.log('[Main] WebR init config', { interactive: false, platform: process.platform }); } catch {}
    }
    await webR.init();
    if (development) console.log('[Main] WebR core initialized');

    const appRDir = resolveBundledRDir({ fromDir: __dirname, allowAsar: false });

    // mount a virtual filesystem containing contributed R packages
    const buffer = Buffer.from(ungzip(fs.readFileSync(
        path.join(appRDir, 'library.data.gz')
    )));
    const data = new Blob([buffer]);

    const metadata = JSON.parse(
        fs.readFileSync(
            path.join(appRDir, 'library.js.metadata'),
            'utf-8'
        )
    );

    const options = {
        packages: [{
            blob: data,
            metadata: metadata,
        }],
    };

    await webR.FS.mkdir('/my-library');
    await webR.FS.mount(
        'WORKERFS',
        options,
        '/my-library'
    );

    await mount({ what: appRDir, where: '/app' });
    await webR.evalRVoid('source("/app/utils.R")');

    await webR.evalRVoid(`.libPaths(c(.libPaths(), "/my-library"))`);
    await webR.evalRVoid('library(DDIwR)');

    if (development) console.log('[Main] WebR library ready');
};

const ensureReady = async (): Promise<'ready' | 'refused'> => {
    if (webRInitialized) return 'ready';
    if (!webRInitPromise) {
        webRInitPromise = initWebR().then(() => {
            webRInitialized = true;
        }).catch((error) => {
            webRInitPromise = null;
            throw error;
        });
    }
    await webRInitPromise;
    return 'ready';
};

const run = async (cmd: string, opts?: BackendRunOptions): Promise<BackendRunResult> => {
    await ensureReady();
    const returnFlag = opts?.returnValue === false ? 'FALSE' : 'TRUE';
    const webR = getWebR();
    // Use JSON encoding to safely embed arbitrary text as an R string literal.
    const raw = await webR.evalRString(`run_cmd(${JSON.stringify(cmd)}, return = ${returnFlag})`);
    return parseRunResult(raw);
};

export const webRBackend: Backend = {
    mode: 'webr',
    capabilities: {
        supportsHostMounts: true,
    },
    ensureReady,
    run,
    mount,
};
