import { WebR } from 'webr';
import * as fs from 'fs';
import * as path from 'path';
import { createLogger } from '../../library/logger';
import {
    prepareWebRPackageLibrary,
    type PreparedWebRPackageLibrary,
} from './webRPackageLibraryCache';
import type {
    Backend,
    BackendBinaryResult,
    BackendInitStatus,
    BackendRunOptions,
    BackendRunResult,
} from './types';
import { buildMetadataCommandCall, buildRunCommandCall, parseRunResult } from './rUtils';
import { createBrowserCheckpointStorage } from '../storage/checkpointStorage';
const runtimeRequirements: { DDIwR: { minimumVersion: string; namespaceFunctions: string[] } } =
    require('../../../runtime-package-requirements.json');

const logger = createLogger('backend:webr');
const packageLibraryMountpoint = '/.dialogr-library';
const requiredPackages = ['jsonlite', 'xml2', 'digest', 'declared', 'admisc', 'DDIwR'];

export type WebRBackendOptions = {
    webrUrl?: string;
    repoUrl?: string;
    scriptsBaseUrl?: string;
    packageLibraryBaseUrl?: string;
    onStatusChange?: (status: string) => void;
};

class WebRBackend implements Backend {
    public readonly checkpointStorage = createBrowserCheckpointStorage();
    public readonly mode = 'web';
    public readonly capabilities = {
        supportsHostMounts: false,
        supportsLocalFilesystem: false,
        supportsBinaryPayloads: true,
    };

    private webR: WebR | null = null;
    private initialized = false;
    private initPromise: Promise<BackendInitStatus> | null = null;
    private commandTail: Promise<void> = Promise.resolve();
    private generation = 0;
    private initializationTail: Promise<void> = Promise.resolve();
    private packageLibraryPreparation: Promise<PreparedWebRPackageLibrary> | null = null;

    constructor(private options: WebRBackendOptions = {}) {}

    async ensureReady(): Promise<BackendInitStatus> {
        if (this.initialized && this.webR) {
            return 'ready';
        }
        if (this.initPromise) {
            return this.initPromise;
        }

        const generation = this.generation;
        this.initPromise = this.initializationTail.then(() => generation === this.generation
            ? this.initWebR(generation) : 'refused');
        this.initializationTail = this.initPromise.then(() => {}, () => {});
        return this.initPromise;
    }

    async restart(): Promise<BackendInitStatus> {
        this.shutdown();
        return this.ensureReady();
    }

    async run(cmd: string, opts?: BackendRunOptions): Promise<BackendRunResult> {
        return this.enqueue(() => this.runSerial(cmd, opts));
    }

    private async runSerial(cmd: string, opts?: BackendRunOptions): Promise<BackendRunResult> {
        const generation = this.generation;
        const status = await this.ensureReady();
        if (status !== 'ready' || !this.webR || generation !== this.generation) {
            return { ok: false, error: 'WebR backend is not ready' };
        }

        try {
            const raw = await this.webR.evalRString(buildRunCommandCall(cmd, opts));
            return parseRunResult(raw);
        } catch (error) {
            return {
                ok: false,
                error: error instanceof Error ? error.message : String(error),
            };
        }
    }

    async runMetadataCommand(request: unknown, opts?: BackendRunOptions): Promise<BackendRunResult> {
        return this.enqueue(() => this.runMetadataSerial(request, opts));
    }

    private enqueue<T extends { ok: boolean }>(task: () => Promise<T>): Promise<T | { ok: false; error: string }> {
        const generation = this.generation;
        const result = this.commandTail.then(async () => {
            if (generation !== this.generation) return { ok: false as const, error: 'R session changed' };
            const answer = await task();
            return generation === this.generation ? answer : { ok: false as const, error: 'R session changed' };
        });
        this.commandTail = result.then(() => {}, () => {});
        return result;
    }

    private async runMetadataSerial(request: unknown, opts?: BackendRunOptions): Promise<BackendRunResult> {
        const generation = this.generation;
        const status = await this.ensureReady();
        if (status !== 'ready' || !this.webR || generation !== this.generation) {
            return { ok: false, error: 'WebR backend is not ready' };
        }

        try {
            await this.syncRequestFileToWebR(request);
            if (generation !== this.generation || !this.webR) throw new Error('R session changed');
            const raw = await this.webR.evalRString(buildMetadataCommandCall(request, opts));
            return parseRunResult(raw);
        } catch (error) {
            return {
                ok: false,
                error: error instanceof Error ? error.message : String(error),
            };
        }
    }

    async loadEmbeddedDataset(stream: ReadableStream<Uint8Array>): Promise<BackendRunResult> {
        return this.enqueue(() => this.loadEmbeddedDatasetSerial(stream));
    }

    private async loadEmbeddedDatasetSerial(stream: ReadableStream<Uint8Array>): Promise<BackendRunResult> {
        const generation = this.generation;
        const status = await this.ensureReady();
        if (status !== 'ready' || !this.webR || generation !== this.generation) {
            return { ok: false, error: 'WebR backend is not ready' };
        }

        const tempFilePath = '/tmp/dataset_load.bin';
        const runtime = this.webR;
        try {
            await this.writeBinaryStream(runtime, generation, stream, tempFilePath);
            if (generation !== this.generation) return { ok: false, error: 'R session changed' };

            const result = await this.runMetadataSerial({
                kind: 'load-embedded-dataset-binary-file',
                filePath: tempFilePath,
            }, { returnValue: true });

            return result;
        } catch (error) {
            return {
                ok: false,
                error: error instanceof Error ? error.message : String(error),
            };
        } finally {
            try {
                await runtime.FS.unlink(tempFilePath);
            } catch {}
        }
    }

    async getEmbeddedDataset(): Promise<BackendBinaryResult> {
        return this.enqueue(() => this.getEmbeddedDatasetSerial());
    }

    private async getEmbeddedDatasetSerial(): Promise<BackendBinaryResult> {
        const generation = this.generation;
        const status = await this.ensureReady();
        if (status !== 'ready' || !this.webR || generation !== this.generation) {
            return { ok: false, error: 'WebR backend is not ready' };
        }

        const tempFilePath = '/tmp/dataset_export.bin';
        const runtime = this.webR;
        try {
            const result = await this.runMetadataSerial({
                kind: 'write-embedded-dataset-binary-file',
                filePath: tempFilePath,
            }, { returnValue: true });

            if (!result.ok) {
                return {
                    ok: false,
                    error: result.error || 'Dataset export failed',
                };
            }
            if ((result.result as { written?: boolean } | undefined)?.written === false) {
                return { ok: true, stream: new ReadableStream<Uint8Array>({
                    start(controller) { controller.close(); },
                }) };
            }

            if (generation !== this.generation) return { ok: false, error: 'R session changed' };
            const data = new Uint8Array(await runtime.FS.readFile(tempFilePath));
            const stream = new ReadableStream<Uint8Array>({
                start(controller) {
                    controller.enqueue(data);
                    controller.close();
                },
            });

            return { ok: true, stream };
        } catch (error) {
            return {
                ok: false,
                error: error instanceof Error ? error.message : String(error),
            };
        } finally {
            try {
                await runtime.FS.unlink(tempFilePath);
            } catch {}
        }
    }

    shutdown(): void {
        this.generation++;
        if (this.webR) {
            try {
                this.webR.close();
            } catch (error) {
                logger.warn('Error closing WebR', { error });
            }
        }
        this.webR = null;
        this.initialized = false;
        this.initPromise = null;
    }

    private async initWebR(generation: number): Promise<BackendInitStatus> {
        try {
            logger.info('Initializing WebR...');
            this.updateStatus('Initializing Webassembly R...');

            const webrOpts: any = {};
            if (this.options.webrUrl) {
                webrOpts.baseUrl = this.options.webrUrl;
            }
            if (this.options.repoUrl) {
                webrOpts.repoUrl = this.options.repoUrl;
            }

            const packageLibrary = this.preparePackageLibrary();
            const helperScripts = this.fetchHelperScripts();
            packageLibrary.catch(() => {});
            helperScripts.catch(() => {});

            const core = await this.createInitializedWebR(webrOpts);
            if (generation !== this.generation) { core.close(); return 'refused'; }
            this.webR = core;

            logger.info('WebR core ready. Loading package dependencies...');
            this.updateStatus('Loading package library...');
            await this.loadPackageDependencies(packageLibrary);
            if (generation !== this.generation) return 'refused';

            logger.info('Packages loaded. Fetching R helper scripts...');
            this.updateStatus('Loading R scripts...');

            const scripts = await helperScripts;
            if (generation !== this.generation) return 'refused';
            await this.sourceHelperScripts(scripts);
            if (generation !== this.generation) return 'refused';
            if (!await this.hasMetadataCommandRunner()) {
                logger.warn('Mounted WebR package library did not initialize MetadataPublisher helpers; retrying with WebR package installation.');
                this.updateStatus('Installing package dependencies...');
                try {
                    this.webR.close();
                } catch {}
                const replacement = await this.createInitializedWebR(webrOpts);
                if (generation !== this.generation) { replacement.close(); return 'refused'; }
                this.webR = replacement;
                await this.webR.installPackages(requiredPackages);
                if (generation !== this.generation) return 'refused';
                await this.sourceHelperScripts(scripts);
                if (!await this.hasMetadataCommandRunner()) {
                    throw new Error('MetadataPublisher R helpers did not initialize.');
                }
            }

            if (generation !== this.generation) return 'refused';
            const contract = runtimeRequirements.DDIwR;
            await this.webR.evalRVoid(`stopifnot(packageVersion("DDIwR") >= ${JSON.stringify(contract.minimumVersion)},
                all(vapply(c(${contract.namespaceFunctions.map(name => JSON.stringify(name)).join(',')}), exists, logical(1), envir = asNamespace("DDIwR"), mode = "function", inherits = FALSE)))`);
            if (generation !== this.generation) return 'refused';
            logger.info('WebR backend successfully initialized.');
            this.updateStatus('Ready');
            this.initialized = true;
            return 'ready';
        } catch (error) {
            logger.error('WebR backend failed to initialize', { error });
            this.updateStatus('Initialization failed');
            if (generation === this.generation) this.shutdown();
            return 'refused';
        }
    }

    private async ensureDirectory(path: string): Promise<void> {
        if (!this.webR) return;
        try {
            await this.webR.FS.mkdir(path);
        } catch {
            // Ignore if directory already exists
        }
    }

    private async createInitializedWebR(webrOpts: Record<string, unknown>): Promise<WebR> {
        const webR = new WebR(webrOpts);
        await webR.init();
        return webR;
    }

    private preparePackageLibrary(): Promise<PreparedWebRPackageLibrary> {
        if (!this.packageLibraryPreparation) {
            const baseUrl = this.options.packageLibraryBaseUrl || 'webr-library/';
            this.packageLibraryPreparation = prepareWebRPackageLibrary(baseUrl).catch((error) => {
                this.packageLibraryPreparation = null;
                throw error;
            });
        }
        return this.packageLibraryPreparation;
    }

    private async loadPackageDependencies(
        preparation: Promise<PreparedWebRPackageLibrary>
    ): Promise<void> {
        try {
            await this.mountPackageLibrary(await preparation);
            return;
        } catch (error) {
            logger.warn('Local WebR package library mount failed; falling back to installPackages.', { error });
        }

        this.updateStatus('Installing package dependencies...');
        await this.webR!.installPackages(requiredPackages);
    }

    private async mountPackageLibrary(prepared: PreparedWebRPackageLibrary): Promise<void> {
        if (!this.webR) {
            throw new Error('WebR is not initialized');
        }

        const mountpoint = packageLibraryMountpoint;

        try {
            await this.webR.FS.unmount(mountpoint);
        } catch {}

        await this.ensureDirectory(mountpoint);
        await this.webR.FS.mount('WORKERFS' as any, {
            packages: [
                {
                    metadata: prepared.metadata,
                    blob: prepared.blob,
                },
            ],
        } as any, mountpoint);

        const packageDescription = await this.webR.FS.analyzePath(`${mountpoint}/DDIwR/DESCRIPTION`);
        if (!packageDescription.exists) {
            throw new Error(`Mounted WebR package library does not contain ${mountpoint}/DDIwR/DESCRIPTION`);
        }

        await this.webR.evalRVoid(`.libPaths(unique(c(${JSON.stringify(mountpoint)}, .libPaths())))`);
    }

    private async unmountPackageLibrary(): Promise<void> {
        if (!this.webR) return;
        try {
            await this.webR.evalRVoid(`.libPaths(setdiff(.libPaths(), ${JSON.stringify(packageLibraryMountpoint)}))`);
        } catch {}
        try {
            await this.webR.FS.unmount(packageLibraryMountpoint);
        } catch {}
    }

    private async syncRequestFileToWebR(request: unknown): Promise<void> {
        if (!this.webR || !request || typeof request !== 'object') return;

        const filePath = (request as { filePath?: unknown }).filePath;
        if (typeof filePath !== 'string' || !filePath.startsWith('/virtual/')) return;

        const data = await fs.promises.readFile(filePath);
        await this.ensureVirtualDirectory(path.dirname(filePath));
        const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
        await this.webR.FS.writeFile(filePath, bytes);
    }

    private async fetchHelperScripts(): Promise<{ dependenciesR: string; utilsR: string }> {
        const baseUrl = this.options.scriptsBaseUrl || 'library/R/';
        const [dependenciesR, utilsR] = await Promise.all([
            this.fetchText(`${baseUrl}dependencies.R`),
            this.fetchText(`${baseUrl}utils.R`),
        ]);
        return { dependenciesR, utilsR };
    }

    private async sourceHelperScripts(scripts: { dependenciesR: string; utilsR: string }): Promise<void> {
        if (!this.webR) {
            throw new Error('WebR is not initialized');
        }

        await this.ensureDirectory('/library');
        await this.ensureDirectory('/library/R');

        const encoder = new TextEncoder();
        await this.webR.FS.writeFile('/library/R/dependencies.R', encoder.encode(scripts.dependenciesR));
        await this.webR.FS.writeFile('/library/R/utils.R', encoder.encode(scripts.utilsR));
        await this.webR.evalRVoid('setwd("/library/R")');
        await this.webR.evalRVoid('source("dependencies.R")');
    }

    private async hasMetadataCommandRunner(): Promise<boolean> {
        if (!this.webR) return false;
        const result = await this.webR.evalRString(
            'if (exists("run_metadata_command", mode = "function", inherits = TRUE)) "TRUE" else "FALSE"'
        );
        return String(result).trim() === 'TRUE';
    }

    private async ensureVirtualDirectory(directoryPath: string): Promise<void> {
        if (!this.webR) return;
        const normalized = directoryPath.replace(/\\/g, '/');
        const parts = normalized.split('/').filter(Boolean);
        let current = '';
        for (const part of parts) {
            current = `${current}/${part}`;
            await this.ensureDirectory(current);
        }
    }

    private async fetchText(url: string): Promise<string> {
        const response = await fetch(url);
        if (!response.ok) {
            throw new Error(`Failed to fetch ${url}: ${response.statusText}`);
        }
        return response.text();
    }

    private async writeBinaryStream(runtime: WebR, generation: number,
        stream: ReadableStream<Uint8Array>, target: string): Promise<void> {
        const reader = stream.getReader();
        let completed = false;
        try {
            await runtime.FS.writeFile(target, new Uint8Array(), 'w');
            while (true) {
                if (generation !== this.generation) throw new Error('R session changed');
                const { done, value } = await reader.read();
                if (done) break;
                if (generation !== this.generation) throw new Error('R session changed');
                if (value?.length) await runtime.FS.writeFile(target, value.slice(), 'a');
            }
            completed = true;
        } finally {
            if (!completed) { try { await reader.cancel(); } catch {} }
            reader.releaseLock();
        }
    }

    private updateStatus(status: string): void {
        if (this.options.onStatusChange) {
            this.options.onStatusChange(status);
        }
    }
}

export const createWebRBackend = (options?: WebRBackendOptions): Backend => {
    return new WebRBackend(options);
};
