/** Creates new sessions and exposes session-level state changes to renderer windows. */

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
    setShadowXmlPath,
    setVarXmlIndex,
    setDocumentLanguages,
    setDocumentLanguageProfile,
    getDocumentLanguageState,
} from '../codebook';
import { dumpCodebookJson } from '../core/codebookDiagnostics';
import { commitNewCodebookSession } from '../io/codebookSession';
import * as hostView from '../../../host/electron/codebookHostView';

const logger = createLogger('metadata:session');

type CodebookSessionActionsDeps = {
    getWindow: () => hostView.CodebookHostWindow | null;
    dropTempDir: string;
    abortBackgroundIndex: () => void;
    confirmDiscardUnsavedChanges: () => Promise<boolean>;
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

    const newCodebook = async (): Promise<boolean> => {
        if (!await deps.confirmDiscardUnsavedChanges()) return false;
        const win = deps.getWindow();
        if (win) {
            hostView.sendCover(win, i18n.t('menu.file.new'));
        }

        try {
            // Stop work tied to the old fragment store before clearing the
            // session. A late index result must not populate the new codebook.
            deps.abortBackgroundIndex();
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
                setDocumentLanguages,
                setDocumentLanguageProfile,
            });

            // Publish only after every session field has been reset, so both
            // renderer broadcasts describe the same clean codebook state.
            broadcastMonolang();
            broadcastDocumentLanguageState();
            hostView.broadcastLoadedCodebook(getLoadedCodebook());
            return true;
        } finally {
            hostView.removeCover(win);
        }
    };

    return {
        broadcastMonolang,
        broadcastDocumentLanguageState,
        dumpLoadedCodebook,
        newCodebook,
    };
};
