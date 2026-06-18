import { getBackend } from '../backend';
import type { Backend } from '../backend';
import { createLogger } from '../../library/logger';
import { getDDIElement } from './codebook';
import {
    getAllVarXmlOverrides,
    getLoadedCodebookSourcePath,
    getShadowXmlPath,
    getVarXmlIndex,
    setVarXmlFragment,
    setVarXmlIndex,
} from './codebook';
import { isUserActive } from './codebook';
import * as Types from './codebook.types';
import { createCodebookBackendActions } from './actions/codebookBackendActions';
import { createCodebookExportActions } from './actions/codebookExportActions';
import { createCodebookLoadActions } from './actions/codebookLoadActions';
import { createCodebookRuntimeActions } from './actions/codebookRuntimeActions';
import { createCodebookSaveActions } from './actions/codebookSaveActions';
import { createCodebookSessionActions } from './actions/codebookSessionActions';
import {
    persistVarFragmentAndOrder,
    persistVarFragmentShadowVoid,
    readFragment,
    setVarFragmentOrderAndPersistVoid,
} from './actions/codebookFragmentActions';
import { loadCodebookWithDeps, loadCodebookXmlStreamWithDeps } from './io/codebookLoad';
import * as appEnvironment from '../../host/electron/appEnvironment';
import * as hostView from '../../host/electron/codebookHostView';
import { createShadowRebuildController } from './fragments/shadowXml';
import { createBackgroundVarIndexController } from './fragments/backgroundVarIndex';
import { invalidateForeignDataDscrCache } from './io/dataDscrExport';

const timingLogger = createLogger('metadata:timing');
const ENABLE_FOREIGN_DATADSCR_PREBUILD = process.env.MP_ENABLE_FOREIGN_DATADSCR_PREBUILD === '1';
const tnow = () => Date.now();
const timingLog = (label: string, details?: Record<string, unknown>) => {
    timingLogger.debug(label, details);
};

export { updateDatasetVarSignalsBatchVoid } from './fragments/backgroundVarIndex';
export const loadCodebook: Types.LoadCodebook = (backend, hostFilePath, opts) => {
    return loadCodebookWithDeps(
        backend,
        hostFilePath,
        {
            appVersion: appEnvironment.getHostAppVersion(),
            getDdiElement: getDDIElement,
            timingLog,
        },
        opts
    );
};

export const loadCodebookXmlStream = (
    backend: Backend,
    xmlStream: ReadableStream<Uint8Array | string>,
    opts?: Parameters<Types.LoadCodebook>[2]
) => {
    return loadCodebookXmlStreamWithDeps(
        backend,
        xmlStream,
        {
            appVersion: appEnvironment.getHostAppVersion(),
            getDdiElement: getDDIElement,
            timingLog,
        },
        opts
    );
};

type CodebookActionsDeps = {
    getMainWindow: () => hostView.CodebookHostWindow | null;
    dropTempDir: string;
};

export { persistVarFragmentShadowVoid, setVarFragmentOrderAndPersistVoid };

const runtimeActions = createCodebookRuntimeActions({
    getSourcePath: getLoadedCodebookSourcePath,
    loadCodebook,
});

const backendActions = createCodebookBackendActions({
    reloadLoadedDataset: runtimeActions.reloadCurrentDatasetIntoBackend,
});

export const loadDDIBundle = backendActions.loadDDIBundle;
export const listVariableNames = backendActions.listVariableNames;
export const listVariableMetadata = backendActions.listVariableMetadata;
export const getVariableMetadataBatch = backendActions.getVariableMetadataBatch;
export const getVariableMetadataOne = backendActions.getVariableMetadataOne;
export const describeVariable = backendActions.describeVariable;
export const describeVariableStats = backendActions.describeVariableStats;
export const updateVariableMeta = backendActions.updateVariableMeta;
export const updateVariableCategories = backendActions.updateVariableCategories;
export const updateVariableDocState = backendActions.updateVariableDocState;

const exportActions = createCodebookExportActions({
    listVariableNames,
    getVariableMetadataBatch,
    runMetadataCommandOrRecoverLoadedDataset: runtimeActions.runMetadataCommandOrRecoverLoadedDataset,
    runOrRecoverLoadedDataset: runtimeActions.runOrRecoverLoadedDataset,
});

const backgroundVarIndex = createBackgroundVarIndexController({
    getBackend,
    setVarXmlIndex,
    readFragment,
    setVarXmlFragment,
    persistVarFragmentAndOrder,
    isUserActive,
});

const shadowRebuild = createShadowRebuildController({
    getSourcePath: getLoadedCodebookSourcePath,
    getShadowPath: getShadowXmlPath,
    getIndex: getVarXmlIndex,
    getOverrides: getAllVarXmlOverrides,
    shouldPause: () => isUserActive(1200),
});

export const rebuildShadowXmlFromState = async () => {
    return shadowRebuild.rebuildFromState();
};

export const exportDdiXmlToPath = async (backend: Backend, outPath: string) => {
    return exportActions.exportDdiXmlToPath(backend, outPath);
};

export const exportDdiXmlText = async (backend: Backend) => {
    return exportActions.exportDdiXmlText(backend);
};

export const exportDdiXmlStream = async (backend: Backend) => {
    return exportActions.exportDdiXmlStream(backend);
};

export const scheduleShadowRebuild = () => {
    shadowRebuild.schedule();
};

export const createCodebookActions = (deps: CodebookActionsDeps) => {
    const getWindow = () => {
        return hostView.getLiveMainWindow(deps.getMainWindow);
    };

    const sessionActions = createCodebookSessionActions({
        getWindow,
        dropTempDir: deps.dropTempDir,
        abortBackgroundIndex: backgroundVarIndex.abort,
    });

    const saveActions = createCodebookSaveActions({
        getWindow,
        exportDdiXmlToPath,
    });

    const loadActions = createCodebookLoadActions({
        getWindow,
        dropTempDir: deps.dropTempDir,
        loadCodebook,
        reconnectBackend: runtimeActions.reconnectBackend,
        runMetadataCommandOrRecoverLoadedDataset: runtimeActions.runMetadataCommandOrRecoverLoadedDataset,
        runOrRecoverLoadedDataset: runtimeActions.runOrRecoverLoadedDataset,
        scheduleXmlIndex: backgroundVarIndex.schedule,
        broadcastMonolang: sessionActions.broadcastMonolang,
        enableForeignDataDscrPrebuild: ENABLE_FOREIGN_DATADSCR_PREBUILD,
        timingLog,
        now: tnow,
    });

    return {
        broadcastMonolang: sessionActions.broadcastMonolang,
        dumpLoadedCodebook: sessionActions.dumpLoadedCodebook,
        invalidateForeignDataDscrCache,
        loadCodebookFile: loadActions.loadCodebookFile,
        newCodebook: sessionActions.newCodebook,
        persistVarFragmentShadowVoid,
        setVarFragmentOrderAndPersistVoid,
        promptLoadCodebook: loadActions.promptLoadCodebook,
        promptSaveDDIXml: saveActions.promptSaveDDIXml,
        promptSaveAsDDIXml: saveActions.promptSaveAsDDIXml,
        // backward-compatible alias (to be removed)
        promptExportDDIXml: saveActions.promptSaveAsDDIXml,
    };
};
