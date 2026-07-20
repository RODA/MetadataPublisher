import { nativeBackend } from './nativeR';
import { createWebRBackend } from './webRBackend';
import type { Backend } from './types';

let activeBackend: Backend | null = null;

export const registerBackend = (backend: Backend): void => {
    activeBackend = backend;
};

export const getBackend = (): Backend => {
    if (activeBackend) {
        return activeBackend;
    }
    if (typeof window !== 'undefined' && !(window as any).process) {
        activeBackend = createWebRBackend();
        return activeBackend;
    }
    return nativeBackend;
};

export type {
    Backend,
    BackendBinaryResult,
    BackendMode,
    BackendRunOptions,
    BackendRunResult,
} from './types';
