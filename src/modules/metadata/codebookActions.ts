import { i18n } from '../../i18n';
import { getBackend } from '../backend';
import type { Backend } from '../backend';
import { getDDIElement, getLoadedCodebook, getMonolang, setCodebookDirty, setDataDscrTouched, setLoadedCodebook, setLoadedCodebookExportHintPath, setLoadedCodebookImportSource, setLoadedCodebookSavePath } from './codebook';
import {
    clearVarFragmentStore,
    clearVarXmlOverrides,
    clearVarXmlFragments,
    getAllVarXmlOverrides,
    getLoadedCodebookSourcePath,
    getShadowXmlPath,
    getVarXmlIndex,
    setVarFragmentOrder,
    setVarFragmentStoreDir,
    setVarXmlFragment,
    setLoadedCodebookSourcePath,
    setShadowXmlPath,
    setVarXmlIndex,
} from './codebook';
import { isUserActive } from './codebook';
import * as Types from './codebook.types';
import { createCodebookBackendActions } from './codebookBackendActions';
import { createCodebookExportActions } from './codebookExportActions';
import { createCodebookLoadActions } from './codebookLoadActions';
import { createCodebookRuntimeActions } from './codebookRuntimeActions';
import { createCodebookSaveActions } from './codebookSaveActions';
import {
    persistVarFragmentAndOrder,
    persistVarFragmentShadowVoid,
    readFragment,
    setVarFragmentOrderAndPersistVoid,
} from './codebookFragmentActions';
import { loadCodebookWithDeps } from './codebookLoad';
import { dumpCodebookJson } from './codebookDiagnostics';
import { commitNewCodebookSession } from './codebookSession';
import * as appEnvironment from '../../host/electron/appEnvironment';
import * as hostView from '../../host/electron/codebookHostView';
import { createShadowRebuildController } from './shadowXml';
import { createBackgroundVarIndexController } from './backgroundVarIndex';
import { invalidateForeignDataDscrCache } from './dataDscrExport';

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

export { updateDatasetVarSignalsBatchVoid } from './backgroundVarIndex';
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

    const broadcastMonolang = () => {
        hostView.broadcastMonolangValue(getMonolang());
    };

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
        broadcastMonolang,
        enableForeignDataDscrPrebuild: ENABLE_FOREIGN_DATADSCR_PREBUILD,
        timingLog,
        now: tnow,
    });

    const dumpLoadedCodebook = async (label = 'loaded-codebook'): Promise<string | null> => {
        const current = getLoadedCodebook();
        try {
            const p = await dumpCodebookJson({
                codebook: current,
                label,
                dropTempDir: deps.dropTempDir,
            });
            if (!p) return null;
            const win = getWindow();
            hostView.sendConsole(win, '[codebookActions] dumped loaded codebook to: ' + p);
            return p;
        } catch (err) {
            try { console.error('[codebookActions] failed to dump loaded codebook', err); } catch {}
            return null;
        }
    };

    const newCodebook = async (): Promise<void> => {
        const win = getWindow();
        if (win) {
            hostView.sendCover(win, i18n.t('menu.file.new'));
        }

        try {
            backgroundVarIndex.abort();
            commitNewCodebookSession({
                setLoadedCodebook,
                setLoadedCodebookSourcePath,
                setLoadedCodebookExportHintPath,
                setLoadedCodebookSavePath,
                setLoadedCodebookImportSource,
                setCodebookDirty,
                setDataDscrTouched,
                clearVarXmlOverrides,
                clearVarXmlFragments,
                clearVarFragmentStore,
                setShadowXmlPath,
                setVarXmlIndex,
            });

            broadcastMonolang();
            hostView.broadcastLoadedCodebook(getLoadedCodebook());
        } finally {
            hostView.removeCover(win);
        }
    };

    return {
        broadcastMonolang,
        dumpLoadedCodebook,
        invalidateForeignDataDscrCache,
        loadCodebookFile: loadActions.loadCodebookFile,
        newCodebook,
        persistVarFragmentShadowVoid,
        setVarFragmentOrderAndPersistVoid,
        promptLoadCodebook: loadActions.promptLoadCodebook,
        promptSaveDDIXml: saveActions.promptSaveDDIXml,
        promptSaveAsDDIXml: saveActions.promptSaveAsDDIXml,
        // backward-compatible alias (to be removed)
        promptExportDDIXml: saveActions.promptSaveAsDDIXml,
    };
};
