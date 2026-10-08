/** Coordinates confirmed session replacement and publishes complete reset state. */

import { i18n } from '../../../i18n';
import { createLogger } from '../../../library/logger';
import {
    clearVarFragmentStore,
    clearVarXmlFragments,
    clearVarXmlOverrides,
    getLoadedCodebook,
    getMonolang,
    setCodebookDirty,
    setDataDscrTouched,
    setLoadedCodebook,
    setLoadedCodebookExportHintPath,
    setLoadedCodebookImportSource,
    setLoadedCodebookSavePath,
    setLoadedCodebookSourcePath,
    setLoadedCodebookRecoveryPath,
    setShadowXmlPath,
    setVarXmlIndex,
    setDocumentLanguages,
    setDocumentLanguageProfile,
    getDocumentLanguageState,
} from '../codebook';
import { dumpCodebookJson } from '../core/codebookDiagnostics';
import { prepareCodebookSessionReset } from '../io/codebookSession';
import * as hostView from '../../../host/electron/codebookHostView';
import { pauseRendererRequests } from '../runtime/documentOperations';

const logger = createLogger('metadata:session');

type CodebookSessionActionsDeps = {
    getWindow: () => hostView.CodebookHostWindow | null;
    dropTempDir: string;
    abortBackgroundIndex: () => void | Promise<void>;
    pauseBackgroundIndex?: () => Promise<() => void>;
    confirmDiscardUnsavedChanges: () => Promise<boolean>;
    flushActiveRendererEdit?: typeof hostView.flushActiveRendererEdit;
    clearBackendDataset: () => Promise<void>;
    withBackendRollback?: (operation: () => Promise<void>) => Promise<void>;
    prepareCheckpoint?: () => Promise<void>;
};

export const createCodebookSessionActions = (deps: CodebookSessionActionsDeps) => {
    const broadcastMonolang = () => {
        hostView.broadcastMonolangValue(getMonolang());
    };

    const broadcastDocumentLanguageState = () => {
        hostView.broadcastDocumentLanguageState(getDocumentLanguageState());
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
            const win = deps.getWindow();
            hostView.sendConsole(win, '[codebookActions] dumped loaded codebook to: ' + p);
            return p;
        } catch (err) {
            logger.error('failed to dump loaded codebook', { error: err });
            return null;
        }
    };

    const confirmReplaceCurrentDocument = async (): Promise<boolean> => {
        const win = deps.getWindow();
        if (getLoadedCodebook() && win) {
            await (deps.flushActiveRendererEdit ?? hostView.flushActiveRendererEdit)(win);
        }
        return deps.confirmDiscardUnsavedChanges();
    };

    const resetDocument = async (createNew: boolean): Promise<boolean> => {
        if (!await confirmReplaceCurrentDocument()) return false;
        const win = deps.getWindow();
        if (win) {
            hostView.sendCover(win, i18n.t(createNew ? 'menu.file.new' : 'menu.file.close'));
        }

        const resumeRenderer = await pauseRendererRequests();
        let resumeIndex: (() => void) | undefined;
        try {
            await deps.prepareCheckpoint?.();
            resumeIndex = await deps.pauseBackgroundIndex?.();
            // Clear R before publishing a reset; a failed clear leaves the
            // document and its index available. Then stop and drain work tied
            // to the old fragments before replacing the session.
            await (deps.withBackendRollback ?? (operation => operation()))(async () => {
                const publish = prepareCodebookSessionReset({
                    setLoadedCodebook,
                    setLoadedCodebookSourcePath,
                    setLoadedCodebookRecoveryPath,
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
                    setDocumentLanguages,
                    setDocumentLanguageProfile,
                }, createNew ? { name: 'codeBook', children: [] } : null);
                await deps.clearBackendDataset();
                await deps.abortBackgroundIndex();
                publish();
            });

            // Publish only after every session field has been reset, so both
            // renderer broadcasts describe the same clean codebook state.
            resumeRenderer();
            broadcastMonolang();
            broadcastDocumentLanguageState();
            hostView.broadcastLoadedCodebook(getLoadedCodebook());
            return true;
        } finally {
            resumeIndex?.();
            resumeRenderer();
            hostView.removeCover(win);
        }
    };

    return {
        broadcastMonolang,
        broadcastDocumentLanguageState,
        dumpLoadedCodebook,
        confirmReplaceCurrentDocument,
        newCodebook: () => resetDocument(true),
        closeCodebook: () => resetDocument(false),
    };
};
