import { getBackend } from '../backend';
import type { Backend } from '../backend';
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
import { loadCodebookWithDeps } from './io/codebookLoad';
import * as appEnvironment from '../../host/electron/appEnvironment';
import * as hostView from '../../host/electron/codebookHostView';
import { createShadowRebuildController } from './fragments/shadowXml';
import { createBackgroundVarIndexController } from './fragments/backgroundVarIndex';
import { invalidateForeignDataDscrCache } from './io/dataDscrExport';

const TIMING_LOGS = false; // process.env.MP_TIMING_LOGS === '1' || process.env.NODE_ENV === 'development';
const ENABLE_FOREIGN_DATADSCR_PREBUILD = process.env.MP_ENABLE_FOREIGN_DATADSCR_PREBUILD === '1';
const tnow = () => Date.now();
const timingLog = (label: string, details?: Record<string, unknown>) => {
    if (!TIMING_LOGS) return;
    try {
        // if (details) console.log(`[Timing] ${label}`, details);
        // else console.log(`[Timing] ${label}`);
    } catch {}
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
export const applyCodebookCommand = backendActions.applyCodebookCommand;
export const applyVariableDocCommand = backendActions.applyVariableDocCommand;
export const applyVariableDocCommandToFragmentB64 = backendActions.applyVariableDocCommandToFragmentB64;
export const persistVarHashesJsonVoid = backendActions.persistVarHashesJsonVoid;

const exportActions = createCodebookExportActions({
    listVariableNames,
    getVariableMetadataBatch,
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
