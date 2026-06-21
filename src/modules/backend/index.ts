/** Selects the active metadata backend and re-exports its host-neutral contract. */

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
