/** Stable mutation facade consumed by host IPC and legacy callers. */

export { applyCodebookCommandJs, applyCommandToVarXmlJs } from './codebookCommandMutations';
export {
    applyVariableCategoriesPatchToVarXmlJs,
    applyVariableMetaPatchToVarXmlJs,
    normalizeVarXmlFragmentJs,
} from './codebookVarPatchMutations';
export { deriveVarSignalsFromVarXmlJs, type VarCategorySignal, type VarSignalPayload } from './codebookVarSignals';
