import * as path from 'path';

import { i18n } from '../../../i18n';
import * as utils from '../../../library/utils';
import { getBackend } from '../../backend';
import { SUPPORTED_CODEBOOK_EXTENSIONS } from '../codebook.constants';
import {
    clearVarFragmentStore,
    clearVarXmlFragments,
    clearVarXmlOverrides,
    getLoadedCodebook,
    setCodebookDirty,
    setDataDscrTouched,
    setLoadedCodebook,
    setLoadedCodebookExportHintPath,
    setLoadedCodebookImportSource,
    setLoadedCodebookSavePath,
    setLoadedCodebookSourcePath,
    setShadowXmlPath,
    setVarFragmentOrder,
    setVarFragmentStoreDir,
} from '../codebook';
import * as Types from '../codebook.types';
import { loadWithReconnectRetry } from '../io/codebookLoadRetry';
import { schedulePostLoadMetadataWork } from '../io/codebookPostLoad';
import { commitLoadedCodebookSession } from '../io/codebookSession';
import * as appEnvironment from '../../../host/electron/appEnvironment';
import * as hostDialogs from '../../../host/electron/codebookFileDialogs';
import * as hostView from '../../../host/electron/codebookHostView';
import { createStableImportSource } from '../io/codebookPaths';
import {
    invalidateForeignDataDscrCache,
    scheduleForeignDataDscrPrebuild,
} from '../io/dataDscrExport';
import { isUserActive } from '../codebook';
import type { MetadataRCommand } from '../runtime/rCommands';

type CodebookLoadActionsDeps = {
    getWindow: () => hostView.CodebookHostWindow | null;
    dropTempDir: string;
    loadCodebook: Types.LoadCodebook;
    reconnectBackend: (backend: ReturnType<typeof getBackend>) => Promise<boolean>;
    runOrRecoverLoadedDataset: (
        backend: ReturnType<typeof getBackend>,
        cmd: string,
        opts?: { returnValue?: boolean }
    ) => Promise<unknown>;
    runMetadataCommandOrRecoverLoadedDataset: (
        backend: ReturnType<typeof getBackend>,
        request: MetadataRCommand,
        fallbackCommand: string,
        opts?: { returnValue?: boolean }
    ) => Promise<unknown>;
    scheduleXmlIndex: (hostFilePath: string, delayMs?: number) => void;
    broadcastMonolang: () => void;
    enableForeignDataDscrPrebuild: boolean;
    timingLog: (label: string, details?: Record<string, unknown>) => void;
    now: () => number;
};

export const createCodebookLoadActions = (deps: CodebookLoadActionsDeps) => {
    const loadCodebookFile = async (hostFilePath: string) => {
        const totalStart = deps.now();
        deps.timingLog('loadCodebookFile:start', { hostFilePath });
        if (!utils.isSupportedFile(hostFilePath, SUPPORTED_CODEBOOK_EXTENSIONS)) {
            hostDialogs.showErrorBox(
                i18n.t('messages.load.failed'),
                i18n.t('messages.load.unsupported')
            );
            deps.timingLog('loadCodebookFile:unsupported', { ms: deps.now() - totalStart });
            return;
        }

        const backend = getBackend();
        const win = deps.getWindow();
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
                const copyStart = deps.now();
                const stableImport = await createStableImportSource({
                    hostFilePath,
                    dropTempDir: deps.dropTempDir,
                    userDataDir: appEnvironment.getHostUserDataDir(),
                });
                stableSourcePath = stableImport.stableSourcePath;
                if (stableImport.copied) {
                    deps.timingLog('loadCodebookFile:stable-copy', { ms: deps.now() - copyStart });
                }
            } catch {
                stableSourcePath = hostFilePath;
            }

            const effectiveLoadPath = stableSourcePath;

            const loadOnce = async () => deps.loadCodebook(backend, effectiveLoadPath, {
                onStage: () => {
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
                reconnect: () => deps.reconnectBackend(backend),
                onReconnect: () => hostView.sendCover(win, i18n.t('messages.native.reconnecting')),
                timingLog: deps.timingLog,
                now: deps.now,
            });
            if (!codebook) {
                hostDialogs.showErrorBox(i18n.t('messages.load.failed'), i18n.t('messages.native.connectionLost'));
                deps.timingLog('loadCodebookFile:no-codebook', { ms: deps.now() - totalStart });
                return;
            }
            const shadowStart = deps.now();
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
            deps.timingLog('loadCodebookFile:shadow-copy', { ms: deps.now() - shadowStart });
            schedulePostLoadMetadataWork({
                backend,
                effectiveLoadPath,
                isXmlInput,
                enableForeignDataDscrPrebuild: deps.enableForeignDataDscrPrebuild,
                scheduleXmlIndex: deps.scheduleXmlIndex,
                scheduleForeignDataDscrPrebuild,
                runMetadataCommandOrRecoverLoadedDataset: deps.runMetadataCommandOrRecoverLoadedDataset,
                runOrRecoverLoadedDataset: deps.runOrRecoverLoadedDataset,
                isUserActive,
            });
            deps.broadcastMonolang();
            hostView.broadcastLoadedCodebook(getLoadedCodebook());
            deps.timingLog('loadCodebookFile:done', { ms: deps.now() - totalStart });
        } finally {
            hostView.removeCover(win);
        }
    };

    const promptLoadCodebook = async (): Promise<void> => {
        const win = deps.getWindow();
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

    return {
        loadCodebookFile,
        promptLoadCodebook,
    };
};
