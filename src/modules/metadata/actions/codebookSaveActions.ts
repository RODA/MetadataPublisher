/** Coordinates Save and Save As targets, export staging, and dirty-state updates. */

import * as os from 'os';
import * as path from 'path';

import { i18n } from '../../../i18n';
import { getBackend } from '../../backend';
import {
    getLoadedCodebook,
    getLoadedCodebookExportHintPath,
    getLoadedCodebookImportSource,
    getLoadedCodebookSavePath,
    getLoadedCodebookSourcePath,
    getVarXmlIndex,
    setCodebookDirty,
    setLoadedCodebookSavePath,
} from '../codebook';
import { ensureVarFragmentStoreComplete } from './codebookFragmentActions';
import { saveDdiXmlDocument } from '../io/codebookSave';
import { resolveDdiSaveDialogDefaults } from '../io/codebookSaveTarget';
import * as hostDialogs from '../../../host/electron/codebookFileDialogs';
import * as hostView from '../../../host/electron/codebookHostView';
import { pauseRendererRequests } from '../runtime/documentOperations';

type CodebookSaveActionsDeps = {
    recordExport?: (filePath: string) => Promise<void>;
    completeExport?: () => Promise<void>;
    ensureXmlIndexReady?: () => Promise<void>;
    getWindow: () => hostView.CodebookHostWindow | null;
    exportDdiXmlToPath: (backend: ReturnType<typeof getBackend>, outPath: string) => Promise<{ ok: boolean; error?: string }>;
    flushActiveRendererEdit?: typeof hostView.flushActiveRendererEdit;
    showErrorBox?: typeof hostDialogs.showErrorBox;
};

export const createCodebookSaveActions = (deps: CodebookSaveActionsDeps) => {
    const doSaveToPath = async (filePath: string): Promise<boolean> => {
        const win = deps.getWindow();
        if (!win) return false;
        // Commit any in-progress inline edit before export (change+blur), so
        // Documentation/Variables drafts are materialized to backend state.
        try {
            await (deps.flushActiveRendererEdit ?? hostView.flushActiveRendererEdit)(win);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            (deps.showErrorBox ?? hostDialogs.showErrorBox)(i18n.t('messages.export.failed'), message);
            return false;
        }
        let resumeRenderer: (() => void) | undefined;
        try {
            resumeRenderer = await pauseRendererRequests();
            try {
                const fname = path.basename(filePath || '');
                const msg = fname ? `Exporting ${fname}...` : i18n.t('page.main.loader');
                hostView.sendCover(win, msg);
            } catch {
                hostView.sendCover(win, i18n.t('page.main.loader'));
            }
            // The exporter can splice untouched variables from the fragment
            // store, but that store may still be filling in the background.
            // Complete it here before writing the final document.
            const res = await saveDdiXmlDocument({
                ensureXmlIndexReady: deps.ensureXmlIndexReady,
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
                exportDdiXmlToPath: (targetPath) => deps.exportDdiXmlToPath(getBackend(), targetPath),
                completeExport: deps.completeExport,
                recordExport: deps.recordExport,
                setLoadedCodebookSavePath,
                setCodebookDirty,
                noCodebookMessage: i18n.t('messages.export.nocodebook'),
            });
            if (!res.ok) {
                (deps.showErrorBox ?? hostDialogs.showErrorBox)(i18n.t('messages.export.failed'), res.error);
                return false;
            }
            return true;
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            (deps.showErrorBox ?? hostDialogs.showErrorBox)(i18n.t('messages.export.failed'), msg);
            return false;
        } finally {
            resumeRenderer?.();
            hostView.removeCover(win);
        }
    };

    const promptSaveAsDDIXml = async (): Promise<boolean> => {
        const win = deps.getWindow();
        if (!win) return false;
        const sourcePath = getLoadedCodebookExportHintPath() || getLoadedCodebookSourcePath();
        const currentSave = getLoadedCodebookSavePath();
        // Imported XML, converted datasets, and an existing Save As target have
        // different safe defaults; keep that policy out of the dialog wrapper.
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

    return {
        saveDdiXmlToPath: doSaveToPath,
        promptSaveAsDDIXml,
        promptSaveDDIXml,
    };
};
