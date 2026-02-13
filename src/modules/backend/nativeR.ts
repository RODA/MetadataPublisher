import { dialog } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import { execFile, spawn } from 'child_process';
import type { ChildProcess } from 'child_process';
import * as readline from 'readline';
import { i18n } from '../../i18n';
import { resolveBundledRDir } from '../appPaths';
import type { Backend, BackendInitStatus, BackendRunOptions, BackendRunResult } from './types';
import { parseRunResult } from './rUtils';

const Windows_OS = process.platform === 'win32';

class NativeWorkerInitError extends Error {
    public missingPackages: string[];
    constructor(message: string, missingPackages: string[] = []) {
        super(message);
        this.missingPackages = missingPackages;
        Object.setPrototypeOf(this, NativeWorkerInitError.prototype);
    }
}

type NativeWorkerResponse = {
    id?: number;
    type?: string;
    status?: string;
    missing?: string[];
    message?: string;
    result?: unknown;
};

class NativeRWorker {
    private proc: ChildProcess | null = null;
    private reader: readline.Interface | null = null;
    private pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
    private nextId = 1;
    private readyPromise: Promise<void> | null = null;
    private readyResolve: (() => void) | null = null;
    private readyReject: ((error: NativeWorkerInitError) => void) | null = null;
    private initialized = false;

    start(rscript: string, _scriptPath: string, libraryDir: string): Promise<void> {
        if (this.readyPromise) return this.readyPromise;
        this.nextId = 1;
        this.pending.clear();
        // Derive the R binary from the Rscript path
        const rbin = rscript.replace(/Rscript(?:\.exe)?$/i, 'R');
        const args = ['--vanilla', '--quiet', '--no-save', '--no-restore', '--slave'];
        this.proc = spawn(rbin, args, { stdio: ['pipe', 'pipe', 'pipe'] });
        const proc = this.proc!;
        const stdout = proc.stdout!;
        const rl = readline.createInterface({ input: stdout });
        this.reader = rl;
        let stderrBuf = '';
        rl.on('line', (line: string) => this.handleLine(line));
        proc.stderr!.on('data', (chunk: Buffer) => {
            const msg = chunk.toString();
            stderrBuf += msg;
            if (/^\s*$/.test(msg)) return;
            console.error('[NativeR stderr]', msg.trim());
        });
        proc.on('exit', () => {
            if (!this.initialized && this.readyReject) {
                this.readyReject(new NativeWorkerInitError('Native R exited before initialization'));
            }
            const err = new Error('Native R session terminated');
            this.rejectAllPending(err);
            this.cleanup();
        });
        proc.on('error', (error: Error) => {
            if (!this.initialized && this.readyReject) {
                this.readyReject(new NativeWorkerInitError(error.message));
            }
            this.rejectAllPending(error);
            this.cleanup();
        });
        this.readyPromise = new Promise((resolve, reject) => {
            this.readyResolve = resolve;
            this.readyReject = (err: NativeWorkerInitError) => reject(err);
        });
        // Fail fast if init JSON not received in time
        const initTimeout = setTimeout(() => {
            if (!this.initialized && this.readyReject) {
                const err = new NativeWorkerInitError('Native R did not initialize in time');
                this.readyReject(err);
                try { this.stop(); } catch {}
            }
        }, 8000);
        this.readyPromise.finally(() => clearTimeout(initTimeout));
        // Bootstrap R: source dependencies.R which emits a single JSON init line
        const libDirLiteral = JSON.stringify(libraryDir);
        this.proc.stdin?.write(`source(file.path(${libDirLiteral}, "dependencies.R"))` + '\n');
        return this.readyPromise;
    }

    private handleLine(line: string) {
        if (!line) return;
        let payload: NativeWorkerResponse;
        try {
            payload = JSON.parse(line);
        } catch {
            return;
        }
        if (!this.initialized && payload.type === 'init') {
            if (payload.status === 'ok') {
                this.initialized = true;
                this.readyResolve?.();
            } else {
                const missingRaw: unknown = (payload as any).missing;
                const missingList: string[] = Array.isArray(missingRaw)
                    ? (missingRaw as unknown[]).map(String)
                    : (typeof missingRaw === 'string' && missingRaw ? [missingRaw] : []);
                // If we have a concrete missing list, suppress the generic message
                const msg = missingList.length ? '' : (payload.message ?? 'Native R initialization failed');
                const err = new NativeWorkerInitError(msg, missingList);
                this.readyReject?.(err);
                this.stop();
            }
            return;
        }
        if (!this.initialized) return;
        const id = payload.id;
        if (typeof id !== 'number') return;
        const pending = this.pending.get(id);
        if (!pending) return;
        this.pending.delete(id);
        if (payload.status === 'ok') {
            pending.resolve(payload.result);
        } else {
            pending.reject(new Error(payload.message || 'Native R error'));
        }
    }

    // Execute a bare R expression, ignore its value
    evalRVoid(expr: string): Promise<void> {
        if (!this.proc || !this.initialized) {
            return Promise.reject(new Error('Native R session is not initialized'));
        }
        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            this.pending.set(id, { resolve: (_v: unknown) => resolve(), reject });
            const wrapped = `try(({ ${expr} ; cat(jsonlite::toJSON(list(id=${id},status = "ok"), auto_unbox=TRUE),"\\n") }), silent=TRUE)`;
            const ok = this.proc!.stdin!.write(wrapped + '\n');
            if (!ok) {
                this.pending.delete(id);
                reject(new Error('Failed to send expression to native R'));
            }
        });
    }

    // Execute a bare R expression and return its value serialized by jsonlite
    evalRString(expr: string): Promise<string> {
        if (!this.proc || !this.initialized) {
            return Promise.reject(new Error('Native R session is not initialized'));
        }
        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            this.pending.set(id, { resolve: (res) => resolve(String(res ?? '')), reject });
            const wrapped = `try(({ .mp_res <- ( ${expr} ) ; cat(jsonlite::toJSON(list(id=${id},status="ok",result=.mp_res), auto_unbox=TRUE),"\\n") }), silent=TRUE)`;
            const ok = this.proc!.stdin!.write(wrapped + '\n');
            if (!ok) {
                this.pending.delete(id);
                reject(new Error('Failed to send expression to native R'));
            }
        });
    }

    // Execute an R expression and return the parsed JSON result field directly
    // Usage: pass an expression that evaluates to an R object (list/data.frame/etc.).
    // The transport envelope is still JSON, but we do not coerce the result to string here.
    evalRJson<T = unknown>(expr: string): Promise<T> {
        if (!this.proc || !this.initialized) {
            return Promise.reject(new Error('Native R session is not initialized'));
        }
        const id = this.nextId++;
        return new Promise<T>((resolve, reject) => {
            this.pending.set(id, { resolve: (res) => resolve(res as T), reject });
            const wrapped = `try(({ .mp_res <- ( ${expr} ) ; cat(jsonlite::toJSON(list(id=${id},status=\"ok\",result=.mp_res), auto_unbox=TRUE),"\\n") }), silent=TRUE)`;
            const ok = this.proc!.stdin!.write(wrapped + '\n');
            if (!ok) {
                this.pending.delete(id);
                reject(new Error('Failed to send expression to native R'));
            }
        });
    }

    stop() {
        if (this.proc && !this.proc.killed) {
            this.proc.kill();
        }
        this.rejectAllPending(new Error('Native R session stopped'));
        this.cleanup();
    }

    private rejectAllPending(error: Error) {
        for (const { reject } of this.pending.values()) {
            reject(error);
        }
        this.pending.clear();
    }

    private cleanup() {
        this.proc = null;
        this.initialized = false;
        this.readyPromise = null;
        this.readyResolve = null;
        this.readyReject = null;
        if (this.reader) {
            this.reader.close();
            this.reader = null;
        }
    }
}

const nativeRWorker = new NativeRWorker();
let nativeRscriptPath: string | null = null;
let nativeRInitialized = false;
let nativeNotFoundNotified = false;
let nativeMissingPackagesNotified = false;
let nativeInitFailedNotified = false;
let backendRunQueue: Promise<void> = Promise.resolve();

const enqueueBackendRun = async <T>(task: () => Promise<T>): Promise<T> => {
    const prev = backendRunQueue;
    let release!: () => void;
    backendRunQueue = new Promise<void>((resolve) => {
        release = resolve;
    });
    await prev.catch(() => {});
    try {
        return await task();
    } finally {
        try { release(); } catch {}
    }
};
const runCmd = (cmd: string, opts?: BackendRunOptions): Promise<BackendRunResult> => {
    const returnFlag = opts?.returnValue === false ? 'FALSE' : 'TRUE';
    return nativeRWorker
        // Use JSON encoding to safely embed arbitrary text as an R string literal.
        // This avoids quoting/escaping issues when `cmd` itself contains quotes/backslashes.
        .evalRString(`run_cmd(${JSON.stringify(cmd)}, return = ${returnFlag})`)
        .then((raw) => parseRunResult(raw));
};

const notifyNoNativeR = async () => {
    if (nativeNotFoundNotified) return;
    nativeNotFoundNotified = true;
    try {
        dialog.showErrorBox(i18n.t('messages.rerror'), i18n.t('messages.native.notfound'));
    } catch {}
};

const notifyNativeMissingPackages = async (missing: string[]) => {
    if (nativeMissingPackagesNotified) return;
    nativeMissingPackagesNotified = true;
    const packages = missing.length ? missing.join(', ') : i18n.t('messages.native.unknownPackages');
    const message = i18n.t('messages.native.missing', { packages });
    try {
        dialog.showErrorBox(i18n.t('messages.rerror'), message);
    } catch {}
};

const notifyNativeInitFailed = async (errorMessage?: string) => {
    if (nativeInitFailedNotified) return;
    nativeInitFailedNotified = true;
    const msg = errorMessage ? `${i18n.t('messages.native.initfailed')}\n\n${errorMessage}` : i18n.t('messages.native.initfailed');
    try {
        dialog.showErrorBox(i18n.t('messages.rerror'), msg);
    } catch {}
};

const findNativeRscript = async (): Promise<string | null> => {
    const exe = Windows_OS ? 'Rscript.exe' : 'Rscript';

    const envCandidates: string[] = [];
    const envRscript = (process.env.RSCRIPT_PATH || process.env.RSCRIPT || '').trim();
    if (envRscript) envCandidates.push(envRscript);
    const envRHome = (process.env.R_HOME || '').trim();
    if (envRHome) envCandidates.push(path.join(envRHome, 'bin', exe));

    for (const candidate of envCandidates) {
        if (candidate && fs.existsSync(candidate)) return candidate;
    }

    const finder = Windows_OS ? 'where' : 'which';
    const fromPath = await new Promise<string | null>((resolve) => {
        execFile(finder, ['Rscript'], (error, stdout) => {
            if (error || !stdout) {
                resolve(null);
                return;
            }
            const lines = stdout.toString().split(/\r?\n/);
            const candidate = (lines[0] || '').trim();
            resolve(candidate || null);
        });
    });
    if (fromPath) return fromPath;

    if (Windows_OS) {
        const windowsDirs = [
            process.env.ProgramFiles ? path.join(process.env.ProgramFiles, 'R') : '',
            process.env['ProgramFiles(x86)'] ? path.join(process.env['ProgramFiles(x86)'] as string, 'R') : '',
            process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs', 'R') : '',
        ].filter(Boolean) as string[];
        for (const baseDir of windowsDirs) {
            try {
                const entries = fs.readdirSync(baseDir, { withFileTypes: true });
                const versions = entries
                    .filter((entry) => entry.isDirectory() && /^R-/i.test(entry.name))
                    .map((entry) => entry.name)
                    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
                for (const name of versions) {
                    const candidate = path.join(baseDir, name, 'bin', exe);
                    if (fs.existsSync(candidate)) return candidate;
                }
            } catch {
                // ignore missing or inaccessible base dirs
            }
        }
        return null;
    }

    const unixCandidates = process.platform === 'darwin'
        ? [
            '/opt/homebrew/bin/Rscript',
            '/usr/local/bin/Rscript',
            '/Library/Frameworks/R.framework/Resources/bin/Rscript',
            '/Applications/R.app/Contents/Resources/bin/Rscript',
        ]
        : [
            '/usr/bin/Rscript',
            '/usr/local/bin/Rscript',
            '/opt/local/bin/Rscript',
            '/snap/bin/Rscript',
        ];

    for (const candidate of unixCandidates) {
        if (fs.existsSync(candidate)) return candidate;
    }

    return null;
};

const ensureReady = async (): Promise<BackendInitStatus> => {
    if (nativeRInitialized) {
        return 'ready';
    }

    if (!nativeRscriptPath) {
        try {
            nativeRscriptPath = await findNativeRscript();
        } catch {}
    }

    if (!nativeRscriptPath) {
        await notifyNoNativeR();
        return 'refused';
    }

    try {
        const nativeRLibraryDir = resolveBundledRDir({ fromDir: __dirname, allowAsar: false });
        await nativeRWorker.start(nativeRscriptPath, '', nativeRLibraryDir);
        nativeRInitialized = true;
        return 'ready';
    } catch (error) {
        nativeRInitialized = false;
        nativeRWorker.stop();
        const missing = error instanceof NativeWorkerInitError ? error.missingPackages : [];
        if (missing && missing.length) {
            await notifyNativeMissingPackages(missing);
        } else {
            const errMsg = error instanceof Error ? error.message : String(error);
            await notifyNativeInitFailed(errMsg);
        }
        return 'refused';
    }
};

const run = async (cmd: string, opts?: BackendRunOptions): Promise<BackendRunResult> => {
    return enqueueBackendRun(async () => {
        const init = await ensureReady();
        if (init !== 'ready') {
            return { ok: false, error: 'Backend not ready' };
        }
        return runCmd(cmd, opts);
    });
};

export const nativeBackend: Backend = {
    mode: 'nativer',
    capabilities: {
        supportsHostMounts: false,
    },
    ensureReady,
    run,
    getExecutablePath: () => nativeRscriptPath,
    resetNotifications: () => {
        nativeNotFoundNotified = false;
        nativeMissingPackagesNotified = false;
        nativeInitFailedNotified = false;
    },
};
