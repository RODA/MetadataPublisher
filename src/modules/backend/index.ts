import { nativeBackend } from './nativeR';
import { webRBackend } from './webR';
import type { Backend } from './types';
import { getBackendMode } from '../settings';

export const getBackend = (): Backend => {
    return getBackendMode() === 'webr' ? webRBackend : nativeBackend;
};

export type { Backend, BackendMode, BackendRunOptions, BackendRunResult } from './types';
