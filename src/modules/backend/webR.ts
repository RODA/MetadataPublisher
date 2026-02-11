import * as fs from 'fs';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { dialog } from 'electron';
import { WebR } from 'webr';
import { ungzip } from 'pako';
import { resolveBundledRDir } from '../appPaths';
import type { Backend, BackendRunOptions, BackendRunResult } from './types';
import { parseRunResult } from './rUtils';

const development = process.env.NODE_ENV === 'development';

let webR: WebR | null = null;
let webRInitPromise: Promise<void> | null = null;
let webRInitialized = false;

const resolveWebRBaseUrl = (): string | undefined => {
    try {
        // Point WebR to its own dist directory so worker URLs resolve consistently
        // across platforms (Windows requires file:// URLs for ESM worker loading).
        const workerPath = require.resolve('webr/dist/webr-worker.js');
        const dir = path.dirname(workerPath);
        const dirWithSep = dir.endsWith(path.sep) ? dir : dir + path.sep;
        return pathToFileURL(dirWithSep).href;
    } catch {
        return undefined;
    }
};

const getWebR = (): WebR => {
    if (!webR) {
        const baseUrl = resolveWebRBaseUrl();
        webR = new WebR({
            interactive: false,
            ...(baseUrl ? { baseUrl } : {}),
        });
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
