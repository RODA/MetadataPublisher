import { i18n } from '../../../i18n';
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
} from '../codebook';
import { dumpCodebookJson } from '../core/codebookDiagnostics';
import { commitNewCodebookSession } from '../io/codebookSession';
import * as hostView from '../../../host/electron/codebookHostView';

type CodebookSessionActionsDeps = {
    getWindow: () => hostView.CodebookHostWindow | null;
    dropTempDir: string;
    abortBackgroundIndex: () => void;
};

export const createCodebookSessionActions = (deps: CodebookSessionActionsDeps) => {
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
            const win = deps.getWindow();
            hostView.sendConsole(win, '[codebookActions] dumped loaded codebook to: ' + p);
            return p;
        } catch (err) {
            try { console.error('[codebookActions] failed to dump loaded codebook', err); } catch {}
            return null;
        }
    };

    const newCodebook = async (): Promise<void> => {
        const win = deps.getWindow();
        if (win) {
            hostView.sendCover(win, i18n.t('menu.file.new'));
        }

        try {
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
        newCodebook,
    };
};
