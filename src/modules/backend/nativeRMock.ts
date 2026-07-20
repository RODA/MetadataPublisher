import type { Backend } from './types';

export const nativeBackend: Backend = {
    mode: 'nativer',
    capabilities: {
        supportsHostMounts: false,
        supportsLocalFilesystem: false,
        supportsBinaryPayloads: false,
    },
    async ensureReady() {
        return 'refused';
    },
    async run() {
        return { ok: false, error: 'Native R backend is not supported in the web portal.' };
    },
};
