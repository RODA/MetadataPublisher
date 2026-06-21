/** Re-exports the variable-fragment persistence operations used by host actions. */

import {
    ensureVarFragmentStoreComplete,
    persistVarFragmentAndOrder,
    persistVarFragmentShadowVoid,
    readFragment,
    setVarFragmentOrderAndPersistVoid,
    varFragFileName,
} from '../fragments/varFragmentStore';

export {
    ensureVarFragmentStoreComplete,
    persistVarFragmentAndOrder,
    persistVarFragmentShadowVoid,
    readFragment,
    setVarFragmentOrderAndPersistVoid,
    varFragFileName,
};
