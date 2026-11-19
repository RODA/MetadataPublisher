/** Compatibility facade that composes the focused codebook action modules. */

import { getBackend } from '../backend';
import * as fs from 'fs';
import * as path from 'path';
import { copyFileAtomic } from '../storage/atomicFileCopy';
import type { DocumentRecoveryStorage } from '../storage/documentRecoveryStorage';
import { writeStreamToPathAtomic } from '../storage/atomicStreamFile';
import { makeShadowPathForSource } from './io/codebookPaths';
import type { Backend } from '../backend';
import { createLogger } from '../../library/logger';
import { getExtension } from '../../library/sharedUtils';
import { getDDIElement } from './codebook';
import {
    getAllVarXmlOverrides,
    getDocumentLanguageState,
    getLoadedCodebookSourcePath,
    getLoadedCodebookRecoveryPath,
    getLoadedCodebook,
    getLoadedCodebookSavePath,
    getLoadedCodebookExportHintPath,
    getLoadedCodebookImportSource,
    isCodebookDirty,
    isVariableOrderEdited,
    getVarFragmentOrder,
    setLoadedCodebookSavePath,
    setLoadedCodebookExportHintPath,
    setLoadedCodebookImportSource,
    setCodebookDirty,
    setLoadedCodebookRecoveryPath,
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
import { loadEmbeddedDatasetB64Command, loadEmbeddedDatasetB64Request, setDatasetOriginCommand, setDatasetOriginRequest } from './runtime/rCommands';
import { runDocumentAction } from './runtime/documentOperations';
import { preserveDataset, captureDatasetCheckpoint } from './runtime/datasetCheckpoint';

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
    getDocumentRecoveryStorage?: () => DocumentRecoveryStorage | null;
    completeExport?: () => Promise<void>;
    resolveExportPath?: (path: string) => string;
    flushActiveRendererEdit?: typeof hostView.flushActiveRendererEdit;
    getMainWindow: () => hostView.CodebookHostWindow | null;
    dropTempDir: string;
    confirmDiscardUnsavedChanges: (saveWithinAction?: () => Promise<boolean>) => Promise<boolean>;
    promptExportPdf?: () => Promise<boolean>;
};

export { persistVarFragmentAndOrder, persistVarFragmentShadowVoid, setVarFragmentOrderAndPersistVoid };

const runtimeActions = createCodebookRuntimeActions({
    getSourcePath: () => getLoadedCodebookRecoveryPath() || getLoadedCodebookSourcePath(),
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

export const ensureVarXmlIndexReady = async (): Promise<void> => {
    if (getExtension(getLoadedCodebookSourcePath() || '') !== 'xml') return;
    const result = await backgroundVarIndex.waitForIdle();
    if (!result.ok) throw new Error(result.error);
};

export const currentDocumentVariableOrder = async (backend: Backend): Promise<string[]> => {
    const cached = getVarFragmentOrder();
    if (isVariableOrderEdited() || (!getLoadedCodebookSourcePath() && cached.length)) return [...cached];
    await ensureVarXmlIndexReady();
    const index = getVarXmlIndex();
    return index ? Array.from(index.vars.keys()) : listVariableNames(backend);
};

export const createCodebookActions = (deps: CodebookActionsDeps) => {
    let recoveringDocument = false;
    let recoveryFailure: Error | null = null;
    const prepareCheckpoint = async () => {
        if (deps.getDocumentRecoveryStorage?.() && !recoveringDocument && getLoadedCodebook()) {
            await ensureVarXmlIndexReady();
        }
    };
    const captureCheckpoint: typeof captureDatasetCheckpoint = async backend => {
        const checkpoint = await captureDatasetCheckpoint(backend);
        const storage = deps.getDocumentRecoveryStorage?.();
        if (!storage || recoveringDocument || !getLoadedCodebook()) return checkpoint;
        try {
            const origin = await backend.runMetadataCommand?.({ kind: 'get-dataset-origin' });
            if (!origin?.ok || !['xml', 'foreign', 'unknown'].includes(String(origin.result))) {
                throw new Error('The document recovery origin could not be captured.');
            }
            const xml = await exportDdiXmlStream(backend);
            if (!xml.ok) throw new Error(xml.error);
            await storage.capture(xml.stream, {
                checkpointId: checkpoint.storageId ?? null,
                savePath: getLoadedCodebookSavePath(),
                exportHint: getLoadedCodebookExportHintPath(),
                importSource: getLoadedCodebookImportSource(),
                origin: origin.result as 'xml' | 'foreign' | 'unknown',
                dirty: isCodebookDirty(),
            });
        } catch (error) { try { await checkpoint.dispose(); } catch {} throw error; }
        return {
            restore: checkpoint.restore,
            dispose: async () => { await checkpoint.dispose(); await storage.clear(); },
        };
    };
    // Resolve the window at call time. Electron may have destroyed and
    // recreated it since this action collection was assembled.
    const getWindow = () => {
        return hostView.getLiveMainWindow(deps.getMainWindow);
    };

    const sessionActions = createCodebookSessionActions({
        prepareCheckpoint,
        getWindow,
        dropTempDir: deps.dropTempDir,
        abortBackgroundIndex: async () => {
            backgroundVarIndex.abort();
            await backgroundVarIndex.waitForIdle();
        },
        pauseBackgroundIndex: backgroundVarIndex.pause,
        withBackendRollback: operation => preserveDataset(getBackend(), operation, undefined, captureCheckpoint),
        // Saving from this confirmation belongs to the accepted replacement;
        // unrelated Save menu requests still pass through the action lock.
        confirmDiscardUnsavedChanges: () => deps.confirmDiscardUnsavedChanges(saveActions.promptSaveDDIXml),
        flushActiveRendererEdit: deps.flushActiveRendererEdit,
        clearBackendDataset: async () => {
            await runMetadataCommandOrThrowNoUi(getBackend(),
                loadEmbeddedDatasetB64Request(''), loadEmbeddedDatasetB64Command(''),
                { returnValue: false });
        },
    });

    const saveActions = createCodebookSaveActions({
        recordExport: async requestedPath => {
            const shadow = getShadowXmlPath() || makeShadowPathForSource(appEnvironment.getHostUserDataDir(), requestedPath);
            const snapshot = `${shadow}.saved.xml`;
            await fs.promises.mkdir(path.dirname(snapshot), { recursive: true });
            await copyFileAtomic(deps.resolveExportPath?.(requestedPath) ?? requestedPath, snapshot, fs);
            setLoadedCodebookRecoveryPath(snapshot);
        },
        getWindow,
        exportDdiXmlToPath: (backend, filePath) => exportDdiXmlToPath(backend, deps.resolveExportPath?.(filePath) ?? filePath),
        completeExport: deps.completeExport,
        flushActiveRendererEdit: deps.flushActiveRendererEdit,
        ensureXmlIndexReady: ensureVarXmlIndexReady,
    });

    const loadActions = createCodebookLoadActions({
        prepareCheckpoint,
        captureDatasetCheckpoint: captureCheckpoint,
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

    const exclusive = <T>(action: () => Promise<T>) => {
        if (recoveryFailure) return Promise.reject(recoveryFailure);
        return runDocumentAction(action);
    };

    const recoverInterruptedDocument = () => runDocumentAction(async () => {
        const storage = deps.getDocumentRecoveryStorage?.();
        if (!storage) return false;
        let saved;
        try { saved = await storage.load(); }
        catch (error) {
            recoveryFailure = new Error(`The interrupted document must be recovered before replacement: ${error instanceof Error ? error.message : String(error)}`);
            throw recoveryFailure;
        }
        if (!saved) return false;
        const stage = makeShadowPathForSource(appEnvironment.getHostUserDataDir(), 'recovered-document.xml');
        recoveringDocument = true;
        try {
            await fs.promises.mkdir(path.dirname(stage), { recursive: true });
            await writeStreamToPathAtomic(saved.stream, stage, fs);
            const loaded = await loadActions.loadCodebookFile(stage, saved.info.importSource, { showSourceName: false });
            if (!loaded.ok) throw new Error(`Interrupted document recovery failed: ${loaded.error}`);
            await ensureVarXmlIndexReady();
            await runMetadataCommandOrThrowNoUi(getBackend(), setDatasetOriginRequest(saved.info.origin),
                setDatasetOriginCommand(saved.info.origin), { returnValue: false });
            setLoadedCodebookSavePath(saved.info.savePath);
            setLoadedCodebookExportHintPath(saved.info.exportHint);
            setLoadedCodebookImportSource(saved.info.importSource);
            setCodebookDirty(saved.info.dirty);
            sessionActions.broadcastMonolang();
            sessionActions.broadcastDocumentLanguageState();
            hostView.broadcastLoadedCodebook(getLoadedCodebook());
            if (saved.info.checkpointId) await getBackend().checkpointStorage?.discard?.(saved.info.checkpointId);
            await storage.clear();
            recoveryFailure = null;
            return true;
        } catch (error) {
            recoveryFailure = new Error(`The interrupted document must be recovered before replacement: ${error instanceof Error ? error.message : String(error)}`);
            throw recoveryFailure;
        } finally {
            recoveringDocument = false;
            try { await saved.stream.cancel(); } catch {}
            try { await fs.promises.unlink(stage); } catch {}
        }
    });

    return {
        recoverInterruptedDocument,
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
        promptExportPdf: deps.promptExportPdf ? () => exclusive(deps.promptExportPdf!) : undefined,
        // backward-compatible alias (to be removed)
        promptExportDDIXml: () => exclusive(saveActions.promptSaveAsDDIXml),
    };
};
