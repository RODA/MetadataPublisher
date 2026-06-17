import type {
    Backend,
    BackendInitStatus,
    BackendRunOptions,
    BackendRunResult,
} from './types';

export type WebBackendCommandRunner = (
    cmd: string,
    opts?: BackendRunOptions
) => Promise<BackendRunResult | unknown>;

export type WebBackendOptions = {
    runCommand?: WebBackendCommandRunner;
};

const normalizeRunResult = (value: BackendRunResult | unknown): BackendRunResult => {
    if (value && typeof value === 'object' && 'ok' in value) {
        return value as BackendRunResult;
    }

    return {
        ok: true,
        result: value,
    };
};

export const createWebBackend = (options: WebBackendOptions = {}): Backend => {
    const ensureReady = async (): Promise<BackendInitStatus> => {
        return options.runCommand ? 'ready' : 'refused';
    };

    return {
        mode: 'web',
        capabilities: {
            supportsHostMounts: false,
            supportsLocalFilesystem: false,
        },
        ensureReady,
        run: async (cmd: string, opts?: BackendRunOptions): Promise<BackendRunResult> => {
            if (!options.runCommand) {
                return {
                    ok: false,
                    error: 'Web backend command runner is not configured',
                };
            }

            try {
                return normalizeRunResult(await options.runCommand(cmd, opts));
            } catch (error) {
                return {
                    ok: false,
                    error: error instanceof Error ? error.message : String(error),
                };
            }
        },
    };
};

export const webBackend = createWebBackend();
