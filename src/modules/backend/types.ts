export type BackendMode = 'nativer';
export type BackendInitStatus = 'ready' | 'refused';

export type BackendCapabilities = {
    supportsHostMounts: boolean;
};

export type BackendRunResult = {
    ok: boolean;
    result?: unknown;
    error?: string;
};

export type BackendRunOptions = {
    returnValue?: boolean;
};

export interface Backend {
    mode: BackendMode;
    capabilities: BackendCapabilities;
    ensureReady(): Promise<BackendInitStatus>;
    restart?(): Promise<BackendInitStatus>;
    run(cmd: string, opts?: BackendRunOptions): Promise<BackendRunResult>;
    mount?: (obj: { what: string; where: string }) => Promise<void>;
    getExecutablePath?: () => string | null;
    resetNotifications?: () => void;
    shutdown?: () => void;
}
