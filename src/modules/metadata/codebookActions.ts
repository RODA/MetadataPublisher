import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { i18n } from '../../i18n';
import * as utils from '../../library/utils';
import { getBackend } from '../backend';
import type { Backend } from '../backend';
import { SUPPORTED_CODEBOOK_EXTENSIONS } from './codebook.constants';
import { getDDIElement, getLoadedCodebook, getLoadedCodebookExportHintPath, getLoadedCodebookImportSource, getLoadedCodebookSavePath, getMonolang, isCodebookDirty, isDataDscrTouched, setCodebookDirty, setDataDscrTouched, setLoadedCodebook, setLoadedCodebookExportHintPath, setLoadedCodebookImportSource, setLoadedCodebookSavePath } from './codebook';
import {
    clearVarFragmentStore,
    clearVarXmlOverrides,
    clearVarXmlFragments,
    getAllVarXmlFragments,
    getAllVarXmlOverrides,
    getVarFragmentOrder,
    getVarFragmentStoreDir,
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
import * as metadataRBackend from './rBackend';
import * as varFragmentStore from './varFragmentStore';
import { loadCodebookWithDeps } from './codebookLoad';
import { loadWithReconnectRetry } from './codebookLoadRetry';
import { schedulePostLoadMetadataWork } from './codebookPostLoad';
import { dumpCodebookJson } from './codebookDiagnostics';
import { exportDdiXmlToPathWithDeps } from './codebookExport';
import { commitLoadedCodebookSession, commitNewCodebookSession } from './codebookSession';
import { saveDdiXmlDocument } from './codebookSave';
import { resolveDdiSaveDialogDefaults } from './codebookSaveTarget';
import * as appEnvironment from '../../host/electron/appEnvironment';
import * as hostDialogs from '../../host/electron/codebookFileDialogs';
import * as hostView from '../../host/electron/codebookHostView';
import { createShadowRebuildController } from './shadowXml';
import { createBackgroundVarIndexController } from './backgroundVarIndex';
import {
    createStableImportSource
} from './codebookPaths';
import {
    invalidateForeignDataDscrCache,
    scheduleForeignDataDscrPrebuild,
} from './dataDscrExport';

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

export const loadDDIBundle: Types.LoadDDIBundle = (backend) => {
    return metadataRBackend.loadDDIBundle(backend);
};

export const listVariableNames: Types.ListVariableNames = (backend) => {
    return metadataRBackend.listVariableNames(backend, reloadCurrentDatasetIntoBackend);
};

export const listVariableMetadata: Types.ListVariableMetadata = (backend) => {
    return metadataRBackend.listVariableMetadata(backend, reloadCurrentDatasetIntoBackend);
};

export const getVariableMetadataBatch: Types.GetVariableMetadataBatch = (backend, names) => {
    return metadataRBackend.getVariableMetadataBatch(
        backend,
        names,
        reloadCurrentDatasetIntoBackend
    );
};

export const getVariableMetadataOne: Types.GetVariableMetadataOne = (backend, name) => {
    return metadataRBackend.getVariableMetadataOne(
        backend,
        name,
        reloadCurrentDatasetIntoBackend
    );
};

export const describeVariable: Types.DescribeVariable = (backend, name, weightVariableName) => {
    return metadataRBackend.describeVariable(
        backend,
        name,
        weightVariableName,
        reloadCurrentDatasetIntoBackend
    );
};

export const describeVariableStats: Types.DescribeVariableStats = (backend, name, weightVariableName) => {
    return metadataRBackend.describeVariableStats(
        backend,
        name,
        weightVariableName,
        reloadCurrentDatasetIntoBackend
    );
};

export const updateVariableMeta: Types.UpdateVariableMeta = (backend, name, patch) => {
    return metadataRBackend.updateVariableMeta(
        backend,
        name,
        patch,
        reloadCurrentDatasetIntoBackend
    );
};

export const updateVariableCategories: Types.UpdateVariableCategories = (backend, name, payload) => {
    return metadataRBackend.updateVariableCategories(
        backend,
        name,
        payload,
        reloadCurrentDatasetIntoBackend
    );
};

export const updateVariableDocState: Types.UpdateVariableDocState = (backend, name, docState) => {
    return metadataRBackend.updateVariableDocState(
        backend,
        name,
        docState,
        reloadCurrentDatasetIntoBackend
    );
};

export const applyCodebookCommand: Types.ApplyCodebookCommand = (backend, cmdJson) => {
    return metadataRBackend.applyCodebookCommand(backend, cmdJson);
};

export const applyVariableDocCommand = (
    backend: Backend,
    name: string,
    cmdJson: string
) => {
    return metadataRBackend.applyVariableDocCommand(backend, name, cmdJson);
};

export const applyVariableDocCommandToFragmentB64 = (
    backend: Backend,
    name: string,
    varB64: string,
    xmlns: string,
    cmdJson: string
) => {
    return metadataRBackend.applyVariableDocCommandToFragmentB64(
        backend,
        name,
        varB64,
        xmlns,
        cmdJson
    );
};

export const persistVarHashesJsonVoid = (
    backend: Backend,
    hashesJson: string
) => {
    return metadataRBackend.persistVarHashesJsonVoid(backend, hashesJson);
};

type CodebookActionsDeps = {
    getMainWindow: () => hostView.CodebookHostWindow | null;
    dropTempDir: string;
};

const readFragment = varFragmentStore.readFragment;
const varFragFileName = varFragmentStore.varFragFileName;
const persistVarFragmentAndOrder = varFragmentStore.persistVarFragmentAndOrder;

export const persistVarFragmentShadowVoid = async (varName: string, xml: string) => {
    return varFragmentStore.persistVarFragmentShadowVoid(varName, xml);
};

export const setVarFragmentOrderAndPersistVoid = async (order: string[]) => {
    return varFragmentStore.setVarFragmentOrderAndPersistVoid(order);
};

const ensureVarFragmentStoreComplete = async (opts?: {
    onProgress?: (done: number, total: number) => void;
}) => {
    return varFragmentStore.ensureVarFragmentStoreComplete(opts);
};

const reconnectBackend = async (backend: Backend): Promise<boolean> => {
    return metadataRBackend.reconnectBackend(backend);
};

const reloadCurrentDatasetIntoBackend = async (backend: Backend): Promise<boolean> => {
    const sourcePath = getLoadedCodebookSourcePath();
    if (!sourcePath) return false;
    try {
        await fs.promises.access(sourcePath, fs.constants.R_OK);
    } catch {
        return false;
    }
    try {
        const reloaded = await loadCodebook(backend, sourcePath);
        return !!reloaded;
    } catch {
        return false;
    }
};

const runOrRecoverLoadedDataset = async (
    backend: Backend,
    cmd: string,
    opts?: { returnValue?: boolean }
): Promise<unknown> => {
    return metadataRBackend.runOrRecoverLoadedDataset(
        backend,
        cmd,
        reloadCurrentDatasetIntoBackend,
        opts
    );
};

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

export const exportDdiXmlToPath = async (backend: any, outPath: string) => {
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
        listVariableNames,
        getVariableMetadataBatch,
        runOrRecoverLoadedDataset,
        runCommand: metadataRBackend.runOrThrowNoUi,
    });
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

    const loadCodebookFile = async (hostFilePath: string) => {
        const totalStart = tnow();
        timingLog('loadCodebookFile:start', { hostFilePath });
        if (!utils.isSupportedFile(hostFilePath, SUPPORTED_CODEBOOK_EXTENSIONS)) {
            hostDialogs.showErrorBox(
                i18n.t('messages.load.failed'),
                i18n.t('messages.load.unsupported')
            );
            timingLog('loadCodebookFile:unsupported', { ms: tnow() - totalStart });
            return;
        }

        const backend = getBackend();
        const win = getWindow();
        const ext = path.extname(hostFilePath || '').toLowerCase();
        const isXmlInput = ext === '.xml';
        if (win) {
            try {
                const fname = path.basename(hostFilePath || '');
                const msg = isXmlInput
                    ? (fname ? `${i18n.t('page.main.loader')} ${fname}` : i18n.t('page.main.loader'))
                    : (fname ? `${i18n.t('page.main.loader')} ${fname}` : i18n.t('page.main.loader'));
                hostView.sendCover(win, msg);
            } catch {
                hostView.sendCover(win, i18n.t('page.main.loader'));
            }
        }

        try {
            // If the caller might delete the file (ex. drop temp dir), create a durable copy and treat it as source.
            let stableSourcePath = hostFilePath;
            try {
                const copyStart = tnow();
                const stableImport = await createStableImportSource({
                    hostFilePath,
                    dropTempDir: deps.dropTempDir,
                    userDataDir: appEnvironment.getHostUserDataDir(),
                });
                stableSourcePath = stableImport.stableSourcePath;
                if (stableImport.copied) {
                    timingLog('loadCodebookFile:stable-copy', { ms: tnow() - copyStart });
                }
            } catch {
                stableSourcePath = hostFilePath;
            }

            const effectiveLoadPath = stableSourcePath;

            const loadOnce = async () => loadCodebook(backend, effectiveLoadPath, {
                onStage: (stage) => {
                    if (!win || win.isDestroyed()) return;
                    try {
                        const fname = path.basename(effectiveLoadPath || '');
                        const msg = fname ? `${i18n.t('page.main.loader')} ${fname}` : i18n.t('page.main.loader');
                        hostView.sendCover(win, msg);
                    } catch {}
                },
            });
            const codebook = await loadWithReconnectRetry({
                loadOnce,
                reconnect: () => reconnectBackend(backend),
                onReconnect: () => hostView.sendCover(win, i18n.t('messages.native.reconnecting')),
                timingLog,
                now: tnow,
            });
            if (!codebook) {
                hostDialogs.showErrorBox(i18n.t('messages.load.failed'), i18n.t('messages.native.connectionLost'));
                timingLog('loadCodebookFile:no-codebook', { ms: tnow() - totalStart });
                return;
            }
            const shadowStart = tnow();
            await commitLoadedCodebookSession({
                codebook,
                effectiveLoadPath,
                stableSourcePath,
                isXmlInput,
                userDataDir: appEnvironment.getHostUserDataDir(),
                setLoadedCodebook,
                setLoadedCodebookSourcePath,
                setLoadedCodebookExportHintPath,
                setLoadedCodebookSavePath,
                setCodebookDirty,
                setDataDscrTouched,
                invalidateForeignDataDscrCache,
                clearVarXmlOverrides,
                clearVarXmlFragments,
                clearVarFragmentStore,
                setShadowXmlPath,
                setVarFragmentStoreDir,
                setVarFragmentOrder,
            });
            timingLog('loadCodebookFile:shadow-copy', { ms: tnow() - shadowStart });
            schedulePostLoadMetadataWork({
                backend,
                effectiveLoadPath,
                isXmlInput,
                enableForeignDataDscrPrebuild: ENABLE_FOREIGN_DATADSCR_PREBUILD,
                scheduleXmlIndex: backgroundVarIndex.schedule,
                scheduleForeignDataDscrPrebuild,
                runOrRecoverLoadedDataset,
                isUserActive,
            });
            broadcastMonolang();
            hostView.broadcastLoadedCodebook(getLoadedCodebook());
            timingLog('loadCodebookFile:done', { ms: tnow() - totalStart });
        } finally {
            hostView.removeCover(win);
        }
    };

    const promptLoadCodebook = async (): Promise<void> => {
        const win = getWindow();
        if (!win) return;
        const filePath = await hostDialogs.promptOpenCodebookFile(win, {
            title: i18n.t('menu.file.loadtitle'),
            filterName: i18n.t('menu.file.loadfilter'),
            extensions: SUPPORTED_CODEBOOK_EXTENSIONS,
        });
        if (!filePath) return;
        // Remember load source so export default directory can follow UX expectations.
        try { setLoadedCodebookImportSource('menu'); } catch {}
        await loadCodebookFile(filePath);
    };

    const doSaveToPath = async (filePath: string): Promise<boolean> => {
        const win = getWindow();
        if (!win) return false;
        // Commit any in-progress inline edit before export (change+blur), so
        // Documentation/Variables drafts are materialized to backend state.
        try {
            await hostView.flushActiveRendererEdit(win);
        } catch {}
        try {
            try {
                const fname = path.basename(filePath || '');
                const msg = fname ? `Exporting ${fname}...` : i18n.t('page.main.loader');
                hostView.sendCover(win, msg);
            } catch {
                hostView.sendCover(win, i18n.t('page.main.loader'));
            }
            const res = await saveDdiXmlDocument({
                filePath,
                getLoadedCodebook,
                getSourcePath: getLoadedCodebookSourcePath,
                hasXmlIndex: () => !!getVarXmlIndex(),
                ensureVarFragmentStoreComplete,
                onFragmentProgress: (done, total) => {
                    if (total > 0) {
                        hostView.sendCover(win, `Preparing variable XML ${done}/${total}...`);
                    }
                },
                exportDdiXmlToPath: (targetPath) => exportDdiXmlToPath(getBackend(), targetPath),
                setLoadedCodebookSavePath,
                setCodebookDirty,
                noCodebookMessage: i18n.t('messages.export.nocodebook'),
            });
            if (!res.ok) {
                hostDialogs.showErrorBox(i18n.t('messages.export.failed'), res.error);
                return false;
            }
            return true;
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            hostDialogs.showErrorBox(i18n.t('messages.export.failed'), msg);
            return false;
        } finally {
            hostView.removeCover(win);
        }
    };

    const promptSaveAsDDIXml = async (): Promise<boolean> => {
        const win = getWindow();
        if (!win) return false;
        const sourcePath = getLoadedCodebookExportHintPath() || getLoadedCodebookSourcePath();
        const currentSave = getLoadedCodebookSavePath();
        const saveDefaults = resolveDdiSaveDialogDefaults({
            sourcePath,
            importSource: getLoadedCodebookImportSource(),
            currentSavePath: currentSave,
            homeDir: os.homedir(),
        });
        const filePath = await hostDialogs.promptSaveDdiXmlFile(win, {
            title: i18n.t('menu.file.saveastitle'),
            defaultPath: saveDefaults.defaultPath,
            filterName: i18n.t('menu.file.savefilter'),
        });
        if (!filePath) return false;
        return await doSaveToPath(filePath);
    };

    const promptSaveDDIXml = async (): Promise<boolean> => {
        const currentSave = getLoadedCodebookSavePath();
        if (!currentSave) return await promptSaveAsDDIXml();
        return await doSaveToPath(currentSave);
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
        loadCodebookFile,
        newCodebook,
        persistVarFragmentShadowVoid,
        setVarFragmentOrderAndPersistVoid,
        promptLoadCodebook,
        promptSaveDDIXml,
        promptSaveAsDDIXml,
        // backward-compatible alias (to be removed)
        promptExportDDIXml: promptSaveAsDDIXml,
    };
};
