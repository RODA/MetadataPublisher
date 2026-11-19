/** Coordinates user-facing export commands and their backend/file-storage dependencies. */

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
    isVariableOrderEdited,
    setVarXmlFragment,
} from '../codebook';
import {
    persistVarFragmentAndOrder,
    setVarFragmentOrderAndPersistVoid,
    varFragFileName,
} from './codebookFragmentActions';
import {
    buildDdiXmlForExportWithDeps,
    buildDdiXmlStreamForExportWithDeps,
    exportDdiXmlToPathWithDeps,
} from '../io/codebookExport';
import * as metadataRBackend from '../runtime/rBackend';
import type { MetadataRCommand } from '../runtime/rCommands';

type CodebookExportActionsDeps = {
    listVariableNames: (backend: Backend) => Promise<string[]>;
    getVariableMetadataBatch: (backend: Backend, names: string[]) => Promise<unknown[]>;
    runMetadataCommandOrRecoverLoadedDataset: (
        backend: Backend,
        request: MetadataRCommand,
        fallbackCommand: string,
        opts?: { returnValue?: boolean }
    ) => Promise<unknown>;
    runOrRecoverLoadedDataset: (
        backend: Backend,
        cmd: string,
        opts?: { returnValue?: boolean }
    ) => Promise<unknown>;
};

export const createCodebookExportActions = (deps: CodebookExportActionsDeps) => {
    const makeExportDeps = () => ({
        // Read session state for each export instead of capturing a snapshot
        // here; the same action object survives open, edit, and save cycles.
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
        isVariableOrderEdited,
        varFragFileName,
        setVarXmlFragment,
        persistVarFragmentAndOrder,
        setVarFragmentOrderAndPersist: setVarFragmentOrderAndPersistVoid,
        listVariableNames: deps.listVariableNames,
        getVariableMetadataBatch: deps.getVariableMetadataBatch,
        runMetadataCommandOrRecoverLoadedDataset: deps.runMetadataCommandOrRecoverLoadedDataset,
        runOrRecoverLoadedDataset: deps.runOrRecoverLoadedDataset,
        runCommand: metadataRBackend.runOrThrowNoUi,
    });

    const exportDdiXmlText = async (backend: Backend) => {
        // Text and stream exports intentionally enter the same pipeline. That
        // keeps fragment ordering and backend-recovery behavior identical.
        return buildDdiXmlForExportWithDeps(backend, makeExportDeps());
    };

    const exportDdiXmlStream = async (backend: Backend) => {
        return buildDdiXmlStreamForExportWithDeps(backend, makeExportDeps());
    };

    const exportDdiXmlToPath = async (backend: Backend, outPath: string) => {
        return exportDdiXmlToPathWithDeps(backend, outPath, makeExportDeps());
    };

    return {
        exportDdiXmlStream,
        exportDdiXmlText,
        exportDdiXmlToPath,
    };
};
