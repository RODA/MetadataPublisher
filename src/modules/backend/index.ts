import { nativeBackend } from './nativeR';
import type { Backend } from './types';

export const getBackend = (): Backend => {
    return nativeBackend;
};

export type { Backend, BackendMode, BackendRunOptions, BackendRunResult } from './types';
