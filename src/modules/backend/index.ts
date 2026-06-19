import { nativeBackend } from './nativeR';
import type { Backend } from './types';

export const getBackend = (): Backend => {
    return nativeBackend;
};

export type {
    Backend,
    BackendBinaryResult,
    BackendMode,
    BackendRunOptions,
    BackendRunResult,
} from './types';
