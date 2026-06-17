import type { Backend } from '../../backend';
import * as appEnvironment from '../../../host/electron/appEnvironment';
import {
    getAllVarXmlFragments,
    getAllVarXmlOverrides,
    getDDIElement,
    getLoadedCodebook,
    getLoadedCodebookSourcePath,
    getShadowXmlPath,
    getVarFragmentOrder,
    getVarFragmentStoreDir,
    getVarXmlIndex,
    isCodebookDirty,
    isDataDscrTouched,
    setVarXmlFragment,
} from '../codebook';
import {
    persistVarFragmentAndOrder,
    setVarFragmentOrderAndPersistVoid,
    varFragFileName,
} from './codebookFragmentActions';
import { exportDdiXmlToPathWithDeps } from '../io/codebookExport';
import * as metadataRBackend from '../runtime/rBackend';

type CodebookExportActionsDeps = {
    listVariableNames: (backend: Backend) => Promise<string[]>;
    getVariableMetadataBatch: (backend: Backend, names: string[]) => Promise<unknown[]>;
    runOrRecoverLoadedDataset: (
        backend: Backend,
        cmd: string,
        opts?: { returnValue?: boolean }
    ) => Promise<unknown>;
};

export const createCodebookExportActions = (deps: CodebookExportActionsDeps) => {
    const exportDdiXmlToPath = async (backend: Backend, outPath: string) => {
        return exportDdiXmlToPathWithDeps(backend, outPath, {
            appVersion: appEnvironment.getHostAppVersion(),
            getDdiElement: getDDIElement,
            getLoadedCodebook,
            getSourcePath: getLoadedCodebookSourcePath,
            getShadowPath: getShadowXmlPath,
            getIndex: getVarXmlIndex,
            getOverrides: getAllVarXmlOverrides,
            getPreferredVarOrder: getVarFragmentOrder,
            getFragmentCache: getAllVarXmlFragments,
            getFragmentStoreDir: getVarFragmentStoreDir,
            isCodebookDirty,
            isDataDscrTouched,
            varFragFileName,
            setVarXmlFragment,
            persistVarFragmentAndOrder,
            setVarFragmentOrderAndPersist: setVarFragmentOrderAndPersistVoid,
            listVariableNames: deps.listVariableNames,
            getVariableMetadataBatch: deps.getVariableMetadataBatch,
            runOrRecoverLoadedDataset: deps.runOrRecoverLoadedDataset,
            runCommand: metadataRBackend.runOrThrowNoUi,
        });
    };

    return {
        exportDdiXmlToPath,
    };
};
