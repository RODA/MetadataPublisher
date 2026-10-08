/**
 * Supervises the persistent R worker, prioritized commands, and binary dataset
 * streaming that implement the desktop metadata backend.
 */

import * as fs from 'fs';
import { writeStreamToPathAtomic } from '../storage/atomicStreamFile';
import * as os from 'os';
import * as path from 'path';
import { spawn, spawnSync } from 'child_process';
import type { ChildProcess } from 'child_process';
import { Readable } from 'stream';
import * as readline from 'readline';
import { i18n } from '../../i18n';
import { createLogger } from '../../library/logger';
import * as hostDialogs from '../../host/electron/codebookFileDialogs';
import { R_HELPER_REQUIRED_FILES, resolveBundledRDir, resolveBundledRscriptPath } from '../appPaths';
import type {
    Backend,
    BackendBinaryResult,
    BackendInitStatus,
    BackendRunOptions,
    BackendRunResult,
} from './types';
import { buildMetadataCommandCall, buildRunCommandCall, parseRunResult } from './rUtils';
import { createPriorityTaskQueue, type TaskPriority } from './priorityTaskQueue';

const logger = createLogger('backend:r');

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

type PendingNativeRequest = {
    resolve: (value: unknown) => void;
    reject: (error: Error) => void;
    timeout: NodeJS.Timeout | null;
};

const DEFAULT_NATIVE_COMMAND_TIMEOUT_MS = 120000;

const resolveNativeCommandTimeoutMs = (): number => {
    const raw = Number(process.env.MP_NATIVE_R_COMMAND_TIMEOUT_MS);
    if (Number.isFinite(raw) && raw > 0) {
        return Math.max(100, Math.trunc(raw));
    }

    return DEFAULT_NATIVE_COMMAND_TIMEOUT_MS;
};

const resolveNativeRBinaryPath = (rscript: string): string => {
    if (process.platform === 'darwin') {
        const launcherCandidate = path.join(path.dirname(rscript), 'R');
        if (fs.existsSync(launcherCandidate)) return launcherCandidate;
    }
    const resolvedRscript = (() => {
        try {
            return fs.realpathSync(rscript);
        } catch {
            return rscript;
        }
    })();
    if (process.platform !== 'win32') {
        return resolvedRscript.replace(/Rscript(?:\.exe)?$/i, 'R');
    }

    const scriptDir = path.dirname(resolvedRscript);
    const candidates = [
        path.join(scriptDir, 'Rterm.exe'),
        path.join(scriptDir, 'x64', 'Rterm.exe'),
        path.join(scriptDir, 'R.exe'),
        path.join(scriptDir, 'x64', 'R.exe'),
    ];

    for (const candidate of candidates) {
        if (fs.existsSync(candidate)) return candidate;
    }

    return resolvedRscript.replace(/Rscript(?:\.exe)?$/i, 'R.exe');
};

const prependEnvPath = (currentValue: string | undefined, valueToAdd: string, separator: string): string => {
    const values = [valueToAdd, currentValue || ''].filter(Boolean);
    return values.join(separator);
};

const buildRuntimeEnv = (
    rscript: string,
    runtimeLibraryDir?: string,
    options: { useBundledRuntimeEnv?: boolean } = {}
): NodeJS.ProcessEnv => {
    const env: NodeJS.ProcessEnv = { ...process.env };
    const useBundledRuntimeEnv = options.useBundledRuntimeEnv ?? false;
    const runtimeDir = path.resolve(path.dirname(rscript), '..');

    if (!useBundledRuntimeEnv) {
        return env;
    }

    env.R_HOME = runtimeDir;

    if (runtimeLibraryDir && fs.existsSync(runtimeLibraryDir)) {
        env.R_LIBS_SITE = runtimeLibraryDir;
        env.R_LIBS_USER = runtimeLibraryDir;
    }

    const runtimeBinDir = path.join(runtimeDir, 'bin');
    env.PATH = prependEnvPath(env.PATH, runtimeBinDir, path.delimiter);

    if (process.platform !== 'win32') {
        const runtimeLibDir = path.join(runtimeDir, 'lib');
        if (fs.existsSync(runtimeLibDir)) {
            env.LD_LIBRARY_PATH = prependEnvPath(env.LD_LIBRARY_PATH, runtimeLibDir, ':');
        }
    }

    return env;
};

class NativeRWorker {
    private proc: ChildProcess | null = null;
    private stdoutReader: readline.Interface | null = null;
    private stderrReader: readline.Interface | null = null;
    private pending = new Map<number, PendingNativeRequest>();
    private nextId = 1;
    private readyPromise: Promise<void> | null = null;
    private readyResolve: (() => void) | null = null;
    private readyReject: ((error: NativeWorkerInitError) => void) | null = null;
    private initialized = false;
    private stopping = false;
    private stopTimer: NodeJS.Timeout | null = null;

    start(rscript: string, _scriptPath: string, libraryDir: string, runtimeLibraryDir?: string): Promise<void> {
        if (this.readyPromise && !this.stopping) return this.readyPromise;
        // A long-lived worker avoids paying R startup and package-loading costs
        // for every metadata operation.
        this.nextId = 1;
        this.rejectAllPending(new Error('Native R session restarted'));
        this.stopping = false;
        this.clearStopTimer();
        const rbin = resolveNativeRBinaryPath(rscript);
        const args = ['--vanilla', '--quiet', '--no-save', '--no-restore', '--slave'];
        const useBundledRuntimeEnv = Boolean(runtimeLibraryDir && fs.existsSync(runtimeLibraryDir));
        this.proc = spawn(rbin, args, {
            stdio: ['pipe', 'pipe', 'pipe'],
            env: buildRuntimeEnv(rscript, runtimeLibraryDir, { useBundledRuntimeEnv }),
            detached: process.platform !== 'win32',
        });
        const proc = this.proc!;
        const stdout = proc.stdout!;
        const stderr = proc.stderr!;
        proc.stdin?.on('error', (error: Error) => {
            if (this.proc !== proc || this.stopping) return;
            logger.warn('native R stdin error', { error });
            this.rejectAllPending(error);
        });
        const stdoutReader = readline.createInterface({ input: stdout });
        const stderrReader = readline.createInterface({ input: stderr });
        this.stdoutReader = stdoutReader;
        this.stderrReader = stderrReader;
        let stderrBuf = '';
        stdoutReader.on('line', (line: string) => {
            this.handleLine(line);
        });
        stderrReader.on('line', (line: string) => {
            if (this.handleLine(line)) return;
            const msg = line.trim();
            if (!msg) return;
            stderrBuf += `${msg}\n`;
            logger.warn('native R stderr', { stderr: msg });
        });
        proc.on('exit', (code: number | null, signal: NodeJS.Signals | null) => {
            if (this.proc !== proc) return;
            this.clearStopTimer();
            if (!this.stopping && !this.initialized && this.readyReject) {
                const details: string[] = [];
                if (typeof code === 'number') details.push(`exit code ${code}`);
                if (signal) details.push(`signal ${signal}`);
                const suffix = details.length ? ` (${details.join(', ')})` : '';
                const stderrMessage = stderrBuf.trim();
                const message = stderrMessage
                    ? `The data processing component exited before initialization${suffix}\n\n${stderrMessage}`
                    : `The data processing component exited before initialization${suffix}`;
                this.readyReject(new NativeWorkerInitError(message));
            }
            const err = new Error('Native R session terminated');
            this.rejectAllPending(err);
            this.cleanup();
        });
        proc.on('error', (error: Error) => {
            if (this.proc !== proc) return;
            this.clearStopTimer();
            if (!this.stopping && !this.initialized && this.readyReject) {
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
                const err = new NativeWorkerInitError('The data processing component did not initialize in time');
                this.readyReject(err);
                try { this.stop(); } catch (error) {
                    logger.warn('failed to stop native R worker after init timeout', { error });
                }
            }
        }, 8000);
        this.readyPromise.then(
            () => clearTimeout(initTimeout),
            () => clearTimeout(initTimeout)
        );
        // If we launch a bundled runtime, force its library first for deterministic package loading.
        if (runtimeLibraryDir && fs.existsSync(runtimeLibraryDir)) {
            this.writeToStdin(proc, `.libPaths(c(${JSON.stringify(runtimeLibraryDir)}, .libPaths()))` + '\n');
        }
        // Bootstrap R: source dependencies.R which emits a single JSON init line
        const libDirLiteral = JSON.stringify(libraryDir);
        this.writeToStdin(proc, `source(file.path(${libDirLiteral}, "dependencies.R"))` + '\n');
        return this.readyPromise;
    }

    private handleLine(line: string): boolean {
        if (!line) return false;
        let payload: NativeWorkerResponse;
        try {
            payload = JSON.parse(line);
        } catch {
            return false;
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
            return true;
        }
        if (!this.initialized) return false;
        if (payload.type !== 'mp-result') return false;
        const id = payload.id;
        if (typeof id !== 'number') return false;
        const pending = this.pending.get(id);
        if (!pending) return true;
        this.clearPending(id);
        if (payload.status === 'ok') {
            pending.resolve(payload.result);
        } else {
            pending.reject(new Error(payload.message || 'Data processing error'));
        }
        return true;
    }

    // Execute a bare R expression, ignore its value
    evalRVoid(expr: string): Promise<void> {
        if (!this.proc || !this.initialized) {
            return Promise.reject(new Error('Native R session is not initialized'));
        }
        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            this.setPending(id, { resolve: () => resolve(), reject });
            const wrapped = `({ .mp_payload <- tryCatch({ ${expr} ; list(type="mp-result",id=${id},status="ok") }, error=function(e) list(type="mp-result",id=${id},status="error",message=conditionMessage(e))) ; cat(jsonlite::toJSON(.mp_payload, auto_unbox=TRUE, null="null"),"\\n", file=stderr()) })`;
            const ok = this.writeToStdin(this.proc!, wrapped + '\n');
            if (!ok) {
                this.clearPending(id);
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
            this.setPending(id, { resolve: (res) => resolve(String(res ?? '')), reject });
            const wrapped = `({ .mp_payload <- tryCatch({ .mp_res <- ( ${expr} ) ; list(type="mp-result",id=${id},status="ok",result=.mp_res) }, error=function(e) list(type="mp-result",id=${id},status="error",message=conditionMessage(e))) ; cat(jsonlite::toJSON(.mp_payload, auto_unbox=TRUE, null="null"),"\\n", file=stderr()) })`;
            const ok = this.writeToStdin(this.proc!, wrapped + '\n');
            if (!ok) {
                this.clearPending(id);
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
            this.setPending(id, { resolve: (res) => resolve(res as T), reject });
            const wrapped = `({ .mp_payload <- tryCatch({ .mp_res <- ( ${expr} ) ; list(type="mp-result",id=${id},status="ok",result=.mp_res) }, error=function(e) list(type="mp-result",id=${id},status="error",message=conditionMessage(e))) ; cat(jsonlite::toJSON(.mp_payload, auto_unbox=TRUE, null="null"),"\\n", file=stderr()) })`;
            const ok = this.writeToStdin(this.proc!, wrapped + '\n');
            if (!ok) {
                this.clearPending(id);
                reject(new Error('Failed to send expression to native R'));
            }
        });
    }

    isReady(): boolean {
        return !!this.proc && this.initialized && !this.proc.killed;
    }

    stop() {
        const proc = this.proc;
        this.stopping = true;
        this.rejectAllPending(new Error('Native R session stopped'));
        if (!proc) {
            this.cleanup();
            return;
        }

        try {
            this.writeToStdin(proc, 'q("no", status = 0, runLast = FALSE)\n');
            if (this.canWriteToStdin(proc)) {
                proc.stdin?.end();
            }
        } catch (error) {
            logger.warn('failed to request native R shutdown', { error });
        }

        this.initialized = false;
        this.readyPromise = null;
        this.readyResolve = null;
        this.readyReject = null;
        this.closeReaders();

        this.killProcess(proc, 'SIGTERM');
        this.stopTimer = setTimeout(() => {
            this.killProcess(proc, 'SIGKILL');
            if (this.proc === proc) {
                this.cleanup();
            }
        }, 1500);
    }

    private rejectAllPending(error: Error) {
        for (const pending of this.pending.values()) {
            if (pending.timeout) {
                clearTimeout(pending.timeout);
                pending.timeout = null;
            }
            const { reject } = pending;
            reject(error);
        }
        this.pending.clear();
    }

    private setPending(
        id: number,
        callbacks: Pick<PendingNativeRequest, 'resolve' | 'reject'>
    ): void {
        const timeoutMs = resolveNativeCommandTimeoutMs();
        const timeout = setTimeout(() => {
            const pending = this.pending.get(id);
            if (!pending) return;
            pending.timeout = null;
            this.pending.delete(id);
            const error = new Error(`Native R command timed out after ${timeoutMs}ms`);
            logger.warn('native R command timed out', { id, timeoutMs });
            pending.reject(error);
            try {
                this.stop();
            } catch (stopError) {
                logger.warn('failed to stop native R worker after command timeout', { id, error: stopError });
            }
        }, timeoutMs);
        this.pending.set(id, {
            resolve: callbacks.resolve,
            reject: callbacks.reject,
            timeout,
        });
    }

    private clearPending(id: number): PendingNativeRequest | null {
        const pending = this.pending.get(id);
        if (!pending) return null;
        if (pending.timeout) {
            clearTimeout(pending.timeout);
            pending.timeout = null;
        }
        this.pending.delete(id);
        return pending;
    }

    private cleanup() {
        this.clearStopTimer();
        this.proc = null;
        this.initialized = false;
        this.stopping = false;
        this.readyPromise = null;
        this.readyResolve = null;
        this.readyReject = null;
        this.closeReaders();
    }

    private closeReaders() {
        if (this.stdoutReader) {
            this.stdoutReader.close();
            this.stdoutReader = null;
        }
        if (this.stderrReader) {
            this.stderrReader.close();
            this.stderrReader = null;
        }
    }

    private clearStopTimer() {
        if (this.stopTimer) {
            clearTimeout(this.stopTimer);
            this.stopTimer = null;
        }
    }

    private canWriteToStdin(proc: ChildProcess | null = this.proc): boolean {
        const stdin = proc?.stdin;
        if (!stdin) return false;
        if (stdin.destroyed || stdin.writableEnded || stdin.writableFinished) return false;
        return true;
    }

    private writeToStdin(proc: ChildProcess, line: string): boolean {
        if (!this.canWriteToStdin(proc)) return false;
        try {
            return proc.stdin!.write(line);
        } catch (error) {
            logger.warn('failed to write to native R stdin', { error });
            return false;
        }
    }

    private killProcess(proc: ChildProcess, signal: NodeJS.Signals) {
        if (!proc.pid) return;
        let groupError: unknown = null;
        try {
            if (process.platform !== 'win32') {
                process.kill(-proc.pid, signal);
                return;
            }
        } catch (error) {
            groupError = error;
        }

        try {
            proc.kill(signal);
        } catch (error) {
            if ((error as NodeJS.ErrnoException)?.code === 'ESRCH') return;
            logger.warn('failed to kill native R process', { signal, groupError, error });
        }
    }
}

const nativeRWorker = new NativeRWorker();
let nativeRscriptPath: string | null = null;
let nativeRInitialized = false;
let nativeNotFoundNotified = false;
let nativeMissingPackagesNotified = false;
let nativeInitFailedNotified = false;
let nativeReadyPromise: Promise<BackendInitStatus> | null = null;
const backendRunQueue = createPriorityTaskQueue();

const enqueueBackendRun = <T>(
    task: () => Promise<T>,
    priority: TaskPriority = 'normal',
    barrier = false
): Promise<T> => backendRunQueue.enqueue(task, priority, barrier);

const metadataCommandPriority = (request: unknown): TaskPriority => {
    const kind = request && typeof request === 'object'
        ? String((request as { kind?: unknown }).kind ?? '')
        : '';
    if (kind === 'describe-variable' || kind === 'describe-variable-stats') return 'foreground';
    if (kind === 'update-dataset-var-signals-batch') return 'background';
    return 'normal';
};

const isMetadataCommandBarrier = (request: unknown): boolean => {
    const kind = request && typeof request === 'object'
        ? String((request as { kind?: unknown }).kind ?? '')
        : '';
    return new Set([
        'set-dataset-origin',
        'load-embedded-dataset-b64',
        'load-embedded-dataset-b64-file',
        'load-embedded-dataset-binary-file',
        'convert-dataset',
        'normalize-codebook',
        'update-variable-meta',
        'update-variable-categories',
        'update-variable-doc-state',
        'update-dataset-var-signals-batch',
    ]).has(kind);
};
const runCmd = (cmd: string, opts?: BackendRunOptions): Promise<BackendRunResult> => {
    return nativeRWorker
        .evalRString(buildRunCommandCall(cmd, opts))
        .then((raw) => parseRunResult(raw));
};

const runMetadataCommand = (request: unknown, opts?: BackendRunOptions): Promise<BackendRunResult> => {
    return nativeRWorker
        .evalRString(buildMetadataCommandCall(request, opts))
        .then((raw) => parseRunResult(raw));
};

const binaryTempPath = (label: string): string => {
    return path.join(
        os.tmpdir(),
        `mp-${label}-${Date.now()}-${Math.random().toString(36).slice(2)}.bin`
    );
};

const readableBinaryFile = (filePath: string): ReadableStream<Uint8Array> => {
    const nodeStream = fs.createReadStream(filePath);
    const removeFile = () => {
        fs.promises.unlink(filePath).catch((error) => {
            logger.warn('failed to remove backend binary payload', { filePath, error });
        });
    };
    nodeStream.once('close', removeFile);
    return Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;
};

const loadEmbeddedDataset = async (
    stream: ReadableStream<Uint8Array>
): Promise<BackendRunResult> => {
    return enqueueBackendRun(async () => {
        const init = await ensureReady();
        if (init !== 'ready') return { ok: false, error: 'Backend not ready' };
        const filePath = binaryTempPath('dataset-load');
        try {
            await writeStreamToPathAtomic(stream, filePath, fs);
            return await runMetadataCommand({
                kind: 'load-embedded-dataset-binary-file',
                filePath,
            }, { returnValue: true });
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            return { ok: false, error: message };
        } finally {
            try { await fs.promises.unlink(filePath); } catch {}
        }
    }, 'normal', true);
};

const getEmbeddedDataset = async (): Promise<BackendBinaryResult> => {
    return enqueueBackendRun(async () => {
        const init = await ensureReady();
        if (init !== 'ready') return { ok: false, error: 'Backend not ready' };
        const filePath = binaryTempPath('dataset-export');
        try {
            const result = await runMetadataCommand({
                kind: 'write-embedded-dataset-binary-file',
                filePath,
            }, { returnValue: true });
            if (!result.ok) {
                try { await fs.promises.unlink(filePath); } catch {}
                return { ok: false, error: result.error || 'Embedded dataset export failed' };
            }
            if (!fs.existsSync(filePath)) {
                return {
                    ok: true,
                    stream: new ReadableStream<Uint8Array>({
                        start(controller) { controller.close(); },
                    }),
                };
            }
            return { ok: true, stream: readableBinaryFile(filePath) };
        } catch (error) {
            try { await fs.promises.unlink(filePath); } catch {}
            return {
                ok: false,
                error: error instanceof Error ? error.message : String(error),
            };
        }
    }, 'normal');
};

const resetNativeReadyState = () => {
    nativeRInitialized = false;
};

const notifyNoNativeR = async () => {
    if (nativeNotFoundNotified) return;
    nativeNotFoundNotified = true;
    try {
        hostDialogs.showErrorBox(i18n.t('messages.rerror'), i18n.t('messages.native.notfound'));
    } catch (error) {
        logger.warn('failed to show missing native R dialog', { error });
    }
};

const notifyNativeMissingPackages = async (missing: string[]) => {
    if (nativeMissingPackagesNotified) return;
    nativeMissingPackagesNotified = true;
    const packages = missing.length ? missing.join(', ') : i18n.t('messages.native.unknownPackages');
    const message = i18n.t('messages.native.missing', { packages });
    try {
        hostDialogs.showErrorBox(i18n.t('messages.rerror'), message);
    } catch (error) {
        logger.warn('failed to show missing native R packages dialog', { missing, error });
    }
};

const notifyNativeInitFailed = async (errorMessage?: string) => {
    if (nativeInitFailedNotified) return;
    nativeInitFailedNotified = true;
    const msg = errorMessage ? `${i18n.t('messages.native.initfailed')}\n\n${errorMessage}` : i18n.t('messages.native.initfailed');
    try {
        hostDialogs.showErrorBox(i18n.t('messages.rerror'), msg);
    } catch (error) {
        logger.warn('failed to show native R init failure dialog', { errorMessage, error });
    }
};

const resolveRuntimeLibraryDirFromRscript = (rscriptPath: string | null): string | null => {
    if (!rscriptPath) return null;
    try {
        const runtimeDir = path.resolve(path.dirname(rscriptPath), '..');
        const libDir = path.join(runtimeDir, 'library');
        return fs.existsSync(libDir) ? libDir : null;
    } catch (error) {
        logger.debug('failed to resolve runtime library dir from Rscript path', { rscriptPath, error });
        return null;
    }
};

type RscriptCandidate = {
    rscriptPath: string;
    runtimeLibraryDir?: string;
    label: 'bundled' | 'system';
};

const findSystemRscript = (): string | null => {
    const lookup = process.platform === 'win32' ? 'where' : 'which';
    try {
        const res = spawnSync(lookup, ['Rscript'], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
        });
        const first = (res.stdout || '')
            .split(/\r?\n/)
            .map((line) => line.trim())
            .find(Boolean);
        return first || null;
    } catch {
        return null;
    }
};

const getNativeRscriptCandidates = async (): Promise<RscriptCandidate[]> => {
    const bundledCandidates: RscriptCandidate[] = [];
    const bundled = resolveBundledRscriptPath({ fromDir: __dirname });
    if (bundled) {
        const runtimeLibraryDir = resolveRuntimeLibraryDirFromRscript(bundled);
        bundledCandidates.push({
            rscriptPath: bundled,
            runtimeLibraryDir: runtimeLibraryDir || undefined,
            label: 'bundled',
        });
    }
    const systemCandidates: RscriptCandidate[] = [];
    const system = findSystemRscript();
    if (system && !bundledCandidates.some((candidate) => path.resolve(candidate.rscriptPath) === path.resolve(system))) {
        systemCandidates.push({
            rscriptPath: system,
            label: 'system',
        });
    }
    return process.env.MP_NATIVE_R_PREFER_SYSTEM === 'true'
        ? [...systemCandidates, ...bundledCandidates]
        : [...bundledCandidates, ...systemCandidates];
};

const initializeNativeR = async (): Promise<BackendInitStatus> => {
    resetNativeReadyState();

    const candidates = await getNativeRscriptCandidates().catch(() => [] as RscriptCandidate[]);
    if (!candidates.length) {
        await notifyNoNativeR();
        return 'refused';
    }

    const nativeRLibraryDir = resolveBundledRDir({
        fromDir: __dirname,
        allowAsar: false,
        requiredFiles: R_HELPER_REQUIRED_FILES,
    });

    let firstInitError: string | null = null;
    let missingPackages: string[] = [];

    for (const candidate of candidates) {
        nativeRscriptPath = candidate.rscriptPath;
        try {
            await nativeRWorker.start(candidate.rscriptPath, '', nativeRLibraryDir, candidate.runtimeLibraryDir);
            nativeRInitialized = true;
            return 'ready';
        } catch (error) {
            nativeRInitialized = false;
            nativeRWorker.stop();
            const missing = error instanceof NativeWorkerInitError ? error.missingPackages : [];
            if (missing.length && !missingPackages.length) {
                missingPackages = missing;
            }
            if (!firstInitError) {
                const errMsg = error instanceof Error ? error.message : String(error);
                firstInitError = candidate.label === 'bundled'
                    ? `The bundled data processing component failed (${candidate.rscriptPath}).\n\n${errMsg}`
                    : `The fallback data processing component failed (${candidate.rscriptPath}).\n\n${errMsg}`;
            }
        }
    }

    if (missingPackages.length) {
        await notifyNativeMissingPackages(missingPackages);
    } else {
        await notifyNativeInitFailed(firstInitError || undefined);
    }
    return 'refused';
};

const ensureReady = (): Promise<BackendInitStatus> => {
    if (nativeRInitialized && nativeRWorker.isReady()) {
        return Promise.resolve('ready');
    }
    // Boot, the dataset editor, and other early consumers may all request R at
    // once. They must share the complete candidate-selection attempt, not just
    // the worker's current process promise, because fallback stops that process.
    if (nativeReadyPromise) return nativeReadyPromise;

    const pending = initializeNativeR();
    const tracked = pending.finally(() => {
        if (nativeReadyPromise === tracked) {
            nativeReadyPromise = null;
        }
    });
    nativeReadyPromise = tracked;
    return tracked;
};

const run = async (cmd: string, opts?: BackendRunOptions): Promise<BackendRunResult> => {
    return enqueueBackendRun(async () => {
        const init = await ensureReady();
        if (init !== 'ready') {
            return { ok: false, error: 'Backend not ready' };
        }
        try {
            return await runCmd(cmd, opts);
        } catch (error) {
            resetNativeReadyState();
            const message = error instanceof Error ? error.message : String(error);
            return { ok: false, error: message || 'Backend not ready' };
        }
    }, opts?.priority ?? 'normal', true);
};

const runTypedMetadataCommand = async (
    request: unknown,
    opts?: BackendRunOptions
): Promise<BackendRunResult> => {
    return enqueueBackendRun(async () => {
        const init = await ensureReady();
        if (init !== 'ready') {
            return { ok: false, error: 'Backend not ready' };
        }
        try {
            return await runMetadataCommand(request, opts);
        } catch (error) {
            resetNativeReadyState();
            const message = error instanceof Error ? error.message : String(error);
            return { ok: false, error: message || 'Backend not ready' };
        }
    }, opts?.priority ?? metadataCommandPriority(request), isMetadataCommandBarrier(request));
};

const restart = async (): Promise<BackendInitStatus> => enqueueBackendRun(async () => {
    nativeRWorker.stop();
    resetNativeReadyState();
    nativeNotFoundNotified = false;
    nativeMissingPackagesNotified = false;
    nativeInitFailedNotified = false;
    return ensureReady();
}, 'control', true);

export const nativeBackend: Backend = {
    checkpointStorage: {
        async discard(id) {
            if (!/^mp-checkpoint-[a-zA-Z0-9]+$/.test(id)) throw new Error('Invalid native checkpoint identity.');
            await fs.promises.rm(path.join(os.tmpdir(), id), { recursive: true, force: true });
        },
        async capture(stream) {
            let directory: string;
            try { directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mp-checkpoint-')); }
            catch (error) { try { await stream.cancel(); } catch {} throw error; }
            const file = path.join(directory, 'dataset.bin');
            try { await writeStreamToPathAtomic(stream, file, fs); }
            catch (error) { await fs.promises.rm(directory, { recursive: true, force: true }); throw error; }
            let disposed = false;
            return {
                id: path.basename(directory),
                async open() {
                    if (disposed) throw new Error('Dataset checkpoint has been released.');
                    return Readable.toWeb(fs.createReadStream(file)) as ReadableStream<Uint8Array>;
                },
                async dispose() {
                    if (disposed) return;
                    await fs.promises.rm(directory, { recursive: true, force: true });
                    disposed = true;
                },
            };
        },
    },
    mode: 'nativer',
    capabilities: {
        supportsHostMounts: false,
        supportsLocalFilesystem: true,
        supportsBinaryPayloads: true,
    },
    ensureReady,
    restart,
    run,
    runMetadataCommand: runTypedMetadataCommand,
    loadEmbeddedDataset,
    getEmbeddedDataset,
    getExecutablePath: () => nativeRscriptPath,
    resetNotifications: () => {
        nativeNotFoundNotified = false;
        nativeMissingPackagesNotified = false;
        nativeInitFailedNotified = false;
    },
    shutdown: () => {
        nativeRWorker.stop();
        resetNativeReadyState();
    },
};
