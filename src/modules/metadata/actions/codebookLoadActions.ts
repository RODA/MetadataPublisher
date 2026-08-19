/** Coordinates open-file selection, backend readiness, loading, and renderer notifications. */

import * as fs from 'fs';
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
    setDocumentLanguages,
    setDocumentLanguageProfile,
} from '../codebook';
import * as Types from '../codebook.types';
import type { CodebookImportSource } from '../core/codebook.store';
import { loadWithReconnectRetry } from '../io/codebookLoadRetry';
import { schedulePostLoadMetadataWork } from '../io/codebookPostLoad';
import { commitLoadedCodebookSession } from '../io/codebookSession';
import * as appEnvironment from '../../../host/electron/appEnvironment';
import * as hostDialogs from '../../../host/electron/codebookFileDialogs';
import * as hostView from '../../../host/electron/codebookHostView';
import { createStableImportSource } from '../io/codebookPaths';
import type { MetadataRCommand } from '../runtime/rCommands';

type CodebookLoadActionsDeps = {
    getWindow: () => hostView.CodebookHostWindow | null;
    dropTempDir: string;
    loadCodebook: Types.LoadCodebook;
    loadCodebookResult?: Types.LoadCodebookResultLoader;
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
    abortBackgroundIndex: () => void;
    scheduleXmlIndex: (hostFilePath: string, delayMs?: number) => void;
    broadcastMonolang: () => void;
    broadcastLoadedCodebook?: (codebook: ReturnType<typeof getLoadedCodebook>) => void;
    broadcastDocumentLanguageState?: () => void;
    timingLog: (label: string, details?: Record<string, unknown>) => void;
    now: () => number;
    getUserDataDir?: () => string;
    confirmDiscardUnsavedChanges?: () => Promise<boolean>;
};

export type LoadCodebookFileActionResult =
    | { ok: true }
    | { ok: false; reason: string; error: string };

const isLoadedResult = (
    result: Types.LoadCodebookResult | null
): result is Extract<Types.LoadCodebookResult, { ok: true }> => {
    return !!result && result.ok;
};

const shouldRetryLoadResult = (
    result: Types.LoadCodebookResult | null
): boolean => {
    // Retry only failures that a fresh backend can plausibly repair. Invalid
    // input and other deterministic failures should be reported immediately.
    if (!result) return true;
    if (result.ok) return false;
    return result.reason === 'backend-not-ready' ||
        result.reason === 'foreign-convert-failed' ||
        result.reason === 'xml-load-failed';
};

export const createCodebookLoadActions = (deps: CodebookLoadActionsDeps) => {
    const loadCodebookFile = async (
        hostFilePath: string,
        importSource: CodebookImportSource = 'unknown',
    ): Promise<LoadCodebookFileActionResult> => {
        const totalStart = deps.now();
        deps.timingLog('loadCodebookFile:start', { hostFilePath });
        if (!utils.isSupportedFile(hostFilePath, SUPPORTED_CODEBOOK_EXTENSIONS)) {
            hostDialogs.showErrorBox(
                i18n.t('messages.load.failed'),
                i18n.t('messages.load.unsupported')
            );
            deps.timingLog('loadCodebookFile:unsupported', { ms: deps.now() - totalStart });
            return { ok: false, reason: 'unsupported-file', error: i18n.t('messages.load.unsupported') };
        }
        if (deps.confirmDiscardUnsavedChanges && !await deps.confirmDiscardUnsavedChanges()) {
            return { ok: false, reason: 'cancelled', error: '' };
        }
        // Indexing reads the previous session's fragments, so stop it before
        // any source paths or stores are replaced below.
        deps.abortBackgroundIndex();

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

        let failedStableCopyPath: string | null = null;
        try {
            // If the caller might delete the file (ex. drop temp dir), create a durable copy and treat it as source.
            let stableSourcePath = hostFilePath;
            const copyStart = deps.now();
            try {
                const stableImport = await createStableImportSource({
                    hostFilePath,
                    dropTempDir: deps.dropTempDir,
                    userDataDir: (deps.getUserDataDir ?? appEnvironment.getHostUserDataDir)(),
                });
                stableSourcePath = stableImport.stableSourcePath;
                if (stableImport.copied) {
                    failedStableCopyPath = stableSourcePath;
                    deps.timingLog('loadCodebookFile:stable-copy', { ms: deps.now() - copyStart });
                }
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                hostDialogs.showErrorBox(i18n.t('messages.load.failed'), message);
                deps.timingLog('loadCodebookFile:stable-copy-failed', {
                    ms: deps.now() - copyStart,
                    error: message,
                });
                return { ok: false, reason: 'stable-import-copy-failed', error: message };
            }

            const effectiveLoadPath = stableSourcePath;

            const loadOnce = async (): Promise<Types.LoadCodebookResult> => {
                // Newer loaders preserve structured failure reasons. The
                // fallback keeps injected legacy loaders usable in tests and
                // turns their nullable result into the same contract.
                if (deps.loadCodebookResult) {
                    return deps.loadCodebookResult(backend, effectiveLoadPath, {
                        onStage: () => {
                            if (!win || win.isDestroyed()) return;
                            try {
                                const fname = path.basename(effectiveLoadPath || '');
                                const msg = fname ? `${i18n.t('page.main.loader')} ${fname}` : i18n.t('page.main.loader');
                                hostView.sendCover(win, msg);
                            } catch {}
                        },
                    });
                }

                const codebook = await deps.loadCodebook(backend, effectiveLoadPath, {
                    onStage: () => {
                        if (!win || win.isDestroyed()) return;
                        try {
                            const fname = path.basename(effectiveLoadPath || '');
                            const msg = fname ? `${i18n.t('page.main.loader')} ${fname}` : i18n.t('page.main.loader');
                            hostView.sendCover(win, msg);
                        } catch {}
                    },
                });
                return codebook
                    ? { ok: true, codebook }
                    : { ok: false, reason: 'load-failed', error: i18n.t('messages.native.connectionLost') };
            };
            const loadResult = await loadWithReconnectRetry({
                loadOnce,
                isLoaded: isLoadedResult,
                shouldRetry: shouldRetryLoadResult,
                reconnect: () => deps.reconnectBackend(backend),
                onReconnect: () => hostView.sendCover(win, i18n.t('messages.native.reconnecting')),
                timingLog: deps.timingLog,
                now: deps.now,
            });
            const result = loadResult || {
                ok: false as const,
                reason: 'load-failed' as const,
                error: i18n.t('messages.native.connectionLost'),
            };
            const codebook = result.ok ? result.codebook : null;
            if (!codebook) {
                const reason = result.ok ? 'load-failed' : result.reason;
                const error = result.ok ? i18n.t('messages.native.connectionLost') : result.error;
                hostDialogs.showErrorBox(i18n.t('messages.load.failed'), error);
                deps.timingLog('loadCodebookFile:no-codebook', {
                    ms: deps.now() - totalStart,
                    reason,
                    error,
                });
                return { ok: false, reason, error };
            }
            const shadowStart = deps.now();
            // Loading the backend is not enough to publish a session. First
            // create its shadow copy and fragment store, then switch all global
            // state together so renderers cannot observe a half-loaded file.
            const committed = await commitLoadedCodebookSession({
                codebook,
                effectiveLoadPath,
                stableSourcePath,
                isXmlInput,
                userDataDir: (deps.getUserDataDir ?? appEnvironment.getHostUserDataDir)(),
                setLoadedCodebook,
                setLoadedCodebookSourcePath,
                setLoadedCodebookExportHintPath,
                setLoadedCodebookSavePath,
                setCodebookDirty,
                setDataDscrTouched,
                clearVarXmlOverrides,
                clearVarXmlFragments,
                clearVarFragmentStore,
                setShadowXmlPath,
                setVarFragmentStoreDir,
                setVarFragmentOrder,
                setDocumentLanguages,
                setDocumentLanguageProfile,
                documentLanguages: result.ok ? (result.documentLanguages ?? []) : [],
                languageProfile: result.ok ? (result.languageProfile ?? null) : null,
            });
            if (!committed.ok) {
                hostDialogs.showErrorBox(i18n.t('messages.load.failed'), committed.error);
                deps.timingLog('loadCodebookFile:session-commit-failed', {
                    ms: deps.now() - shadowStart,
                    error: committed.error,
                });
                return { ok: false, reason: 'session-commit-failed', error: committed.error };
            }
            failedStableCopyPath = null;
            setLoadedCodebookImportSource(importSource);
            deps.timingLog('loadCodebookFile:shadow-copy', { ms: deps.now() - shadowStart });
            schedulePostLoadMetadataWork({
                effectiveLoadPath,
                isXmlInput,
                scheduleXmlIndex: deps.scheduleXmlIndex,
            });
            deps.broadcastMonolang();
            deps.broadcastDocumentLanguageState?.();
            (deps.broadcastLoadedCodebook ?? hostView.broadcastLoadedCodebook)(getLoadedCodebook());
            deps.timingLog('loadCodebookFile:done', { ms: deps.now() - totalStart });
            return { ok: true };
        } finally {
            // A durable copy belongs to the session only after commit succeeds.
            // Remove abandoned copies, including those left by a failed load.
            if (failedStableCopyPath) {
                try { await fs.promises.unlink(failedStableCopyPath); } catch {}
            }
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
        await loadCodebookFile(filePath, 'menu');
    };

    return {
        loadCodebookFile,
        promptLoadCodebook,
    };
};
