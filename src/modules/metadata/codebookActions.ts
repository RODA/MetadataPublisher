/** Compatibility facade that composes the focused codebook action modules. */

import { getBackend } from '../backend';
import type { Backend } from '../backend';
import { createLogger } from '../../library/logger';
import { getExtension } from '../../library/sharedUtils';
import { getDDIElement } from './codebook';
import {
    getAllVarXmlOverrides,
    getDocumentLanguageState,
    getLoadedCodebookSourcePath,
    getShadowXmlPath,
    getVarXmlIndex,
    getVarXmlOverride,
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
import {
    loadCodebookResultWithDeps,
    loadCodebookWithDeps,
    loadCodebookXmlStreamResultWithDeps,
    loadCodebookXmlStreamWithDeps,
} from './io/codebookLoad';
import * as appEnvironment from '../../host/electron/appEnvironment';
import * as hostView from '../../host/electron/codebookHostView';
import { createShadowRebuildController } from './fragments/shadowXml';
import { createBackgroundVarIndexController } from './fragments/backgroundVarIndex';
import { primeVariableLanguageProjections } from './fragments/variableLanguageProjectionCache';
import { runMetadataCommandOrThrowNoUi } from './runtime/rBackend';
import { loadEmbeddedDatasetB64Command, loadEmbeddedDatasetB64Request } from './runtime/rCommands';

const timingLogger = createLogger('metadata:timing');
const shadowLogger = createLogger('metadata:shadow-rebuild');
const backgroundIndexLogger = createLogger('metadata:background-index');
const tnow = () => Date.now();
const timingLog = (label: string, details?: Record<string, unknown>) => {
    timingLogger.debug(label, details);
};

export { updateDatasetVarSignalsBatchVoid } from './fragments/backgroundVarIndex';
export const loadCodebookResult: Types.LoadCodebookResultLoader = (backend, hostFilePath, opts) => {
    return loadCodebookResultWithDeps(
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

export const loadCodebookXmlStreamResult = (
    backend: Backend,
    xmlStream: ReadableStream<Uint8Array | string>,
    opts?: Parameters<Types.LoadCodebook>[2]
) => {
    return loadCodebookXmlStreamResultWithDeps(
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
    flushActiveRendererEdit?: typeof hostView.flushActiveRendererEdit;
    getMainWindow: () => hostView.CodebookHostWindow | null;
    dropTempDir: string;
    confirmDiscardUnsavedChanges: () => Promise<boolean>;
    promptExportPdf?: () => Promise<boolean>;
};

export { persistVarFragmentAndOrder, persistVarFragmentShadowVoid, setVarFragmentOrderAndPersistVoid };

const runtimeActions = createCodebookRuntimeActions({
    getSourcePath: getLoadedCodebookSourcePath,
    loadCodebook,
});

// Backend queries share one recovery path: if R has lost the active dataset,
// reload it from the session source and retry the original operation once.
const backendActions = createCodebookBackendActions({
    reloadLoadedDataset: runtimeActions.reloadCurrentDatasetIntoBackend,
});

export const loadDDIBundle = backendActions.loadDDIBundle;
export const loadDDIBundleResult = backendActions.loadDDIBundleResult;
export const listVariableNames = backendActions.listVariableNames;
export const listVariableMetadata = backendActions.listVariableMetadata;
export const getVariableMetadataBatch = backendActions.getVariableMetadataBatch;
export const getVariableMetadataOne = backendActions.getVariableMetadataOne;
export const describeVariable = backendActions.describeVariable;
export const describeVariableStats = backendActions.describeVariableStats;
export const updateVariableMeta = backendActions.updateVariableMeta;
export const updateVariableCategories = backendActions.updateVariableCategories;
export const updateVariableDocState = backendActions.updateVariableDocState;
export const getDatasetContent = backendActions.getDatasetContent;
export const updateDatasetCell = backendActions.updateDatasetCell;
export const addDatasetColumn = backendActions.addDatasetColumn;
export const removeDatasetColumn = backendActions.removeDatasetColumn;
export const insertRow = backendActions.insertRow;
export const removeRow = backendActions.removeRow;
export const updateRowName = backendActions.updateRowName;
export const sortRows = backendActions.sortRows;

const exportActions = createCodebookExportActions({
    listVariableNames,
    getVariableMetadataBatch,
    runMetadataCommandOrRecoverLoadedDataset: runtimeActions.runMetadataCommandOrRecoverLoadedDataset,
    runOrRecoverLoadedDataset: runtimeActions.runOrRecoverLoadedDataset,
});

// These controllers live for the lifetime of the main process. Individual
// windows only schedule or cancel work; replacing a window must not discard
// the fragment index that belongs to the loaded session.
const backgroundVarIndex = createBackgroundVarIndexController({
    getBackend,
    setVarXmlIndex,
    readFragment,
    setVarXmlFragment,
    persistVarFragmentAndOrder,
    getVarXmlOverride,
    primeLanguageProjections: (name, xml) => {
        primeVariableLanguageProjections(name, xml, getDocumentLanguageState().languages);
    },
    isUserActive,
    onResult: (result) => {
        if (!result.ok) {
            backgroundIndexLogger.warn('background variable indexing failed', { error: result.error });
        } else if (result.status === 'completed' && result.failures > 0) {
            backgroundIndexLogger.warn('background variable indexing completed with failures', {
                processed: result.processed,
                failures: result.failures,
            });
        }
    },
});

const shadowRebuild = createShadowRebuildController({
    getSourcePath: getLoadedCodebookSourcePath,
    getShadowPath: getShadowXmlPath,
    getIndex: getVarXmlIndex,
    getOverrides: getAllVarXmlOverrides,
    shouldPause: () => isUserActive(1200),
    onResult: (result) => {
        if (result.ok) return;
        // A queued rebuild can legitimately outlive the session that queued it.
        // Missing state is therefore a stale job, not an error shown to users.
        if (result.error === 'missing-state') {
            shadowLogger.debug('scheduled shadow rebuild skipped because state is incomplete');
            return;
        }
        shadowLogger.warn('scheduled shadow rebuild failed', { error: result.error });
    },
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
    return shadowRebuild.schedule();
};

export const createCodebookActions = (deps: CodebookActionsDeps) => {
    // Resolve the window at call time. Electron may have destroyed and
    // recreated it since this action collection was assembled.
    const getWindow = () => {
        return hostView.getLiveMainWindow(deps.getMainWindow);
    };

    const sessionActions = createCodebookSessionActions({
        getWindow,
        dropTempDir: deps.dropTempDir,
        abortBackgroundIndex: async () => {
            backgroundVarIndex.abort();
            await backgroundVarIndex.waitForIdle();
        },
        confirmDiscardUnsavedChanges: deps.confirmDiscardUnsavedChanges,
        flushActiveRendererEdit: deps.flushActiveRendererEdit,
        clearBackendDataset: async () => {
            await runMetadataCommandOrThrowNoUi(getBackend(),
                loadEmbeddedDatasetB64Request(''), loadEmbeddedDatasetB64Command(''),
                { returnValue: false });
        },
    });

    const saveActions = createCodebookSaveActions({
        getWindow,
        exportDdiXmlToPath,
        flushActiveRendererEdit: deps.flushActiveRendererEdit,
        ensureXmlIndexReady: async () => {
            if (getExtension(getLoadedCodebookSourcePath() || '') !== 'xml') return;
            const result = await backgroundVarIndex.waitForIdle();
            if (!result.ok) throw new Error(result.error);
        },
    });

    const loadActions = createCodebookLoadActions({
        getWindow,
        dropTempDir: deps.dropTempDir,
        loadCodebook,
        loadCodebookResult,
        reconnectBackend: runtimeActions.reconnectBackend,
        runMetadataCommandOrRecoverLoadedDataset: runtimeActions.runMetadataCommandOrRecoverLoadedDataset,
        runOrRecoverLoadedDataset: runtimeActions.runOrRecoverLoadedDataset,
        abortBackgroundIndex: backgroundVarIndex.abort,
        pauseBackgroundIndex: backgroundVarIndex.pause,
        scheduleXmlIndex: backgroundVarIndex.schedule,
        broadcastMonolang: sessionActions.broadcastMonolang,
        broadcastDocumentLanguageState: sessionActions.broadcastDocumentLanguageState,
        timingLog,
        now: tnow,
        confirmDiscardUnsavedChanges: sessionActions.confirmReplaceCurrentDocument,
    });

    let actionInFlight = false;
    const exclusive = async <T>(action: () => Promise<T>): Promise<T> => {
        if (actionInFlight) throw new Error('Wait for the current document action to finish.');
        actionInFlight = true;
        try { return await action(); } finally { actionInFlight = false; }
    };

    return {
        broadcastMonolang: sessionActions.broadcastMonolang,
        dumpLoadedCodebook: sessionActions.dumpLoadedCodebook,
        loadCodebookFile: (...args: Parameters<typeof loadActions.loadCodebookFile>) => exclusive(() => loadActions.loadCodebookFile(...args)),
        newCodebook: () => exclusive(sessionActions.newCodebook),
        closeCodebook: () => exclusive(sessionActions.closeCodebook),
        persistVarFragmentShadowVoid,
        setVarFragmentOrderAndPersistVoid,
        promptLoadCodebook: () => exclusive(loadActions.promptLoadCodebook),
        promptSaveDDIXml: () => exclusive(saveActions.promptSaveDDIXml),
        promptSaveAsDDIXml: () => exclusive(saveActions.promptSaveAsDDIXml),
        promptExportPdf: deps.promptExportPdf,
        // backward-compatible alias (to be removed)
        promptExportDDIXml: () => exclusive(saveActions.promptSaveAsDDIXml),
    };
};
