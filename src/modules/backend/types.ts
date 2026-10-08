/** Host-neutral backend capabilities shared by native R and browser implementations. */
import type { CheckpointStorage } from '../storage/checkpointStorage';

export type BackendMode = 'nativer' | 'web';
export type BackendInitStatus = 'ready' | 'refused';

export type BackendCapabilities = {
    supportsHostMounts: boolean;
    supportsLocalFilesystem: boolean;
    supportsBinaryPayloads: boolean;
};

export type BackendRunResult = {
    ok: boolean;
    result?: unknown;
    error?: string;
};

export type BackendRunOptions = {
    returnValue?: boolean;
    priority?: 'foreground' | 'normal' | 'background';
};

export type BackendBinaryResult =
    | { ok: true; stream: ReadableStream<Uint8Array> }
    | { ok: false; error: string };

export interface Backend {
    checkpointStorage?: CheckpointStorage;
    mode: BackendMode;
    capabilities: BackendCapabilities;
    ensureReady(): Promise<BackendInitStatus>;
    restart?(): Promise<BackendInitStatus>;
    run(cmd: string, opts?: BackendRunOptions): Promise<BackendRunResult>;
    runMetadataCommand?: (request: unknown, opts?: BackendRunOptions) => Promise<BackendRunResult>;
    loadEmbeddedDataset?: (stream: ReadableStream<Uint8Array>) => Promise<BackendRunResult>;
    getEmbeddedDataset?: () => Promise<BackendBinaryResult>;
    mount?: (obj: { what: string; where: string }) => Promise<void>;
    getExecutablePath?: () => string | null;
    resetNotifications?: () => void;
    shutdown?: () => void;
}
