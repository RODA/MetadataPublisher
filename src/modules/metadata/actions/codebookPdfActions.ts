/** Coordinates the native PDF save dialog and the complete codebook export workflow. */

import * as os from 'os';
import { i18n } from '../../../i18n';
import * as hostDialogs from '../../../host/electron/codebookFileDialogs';
import * as hostView from '../../../host/electron/codebookHostView';
import type { Backend } from '../../backend';
import {
    getDocumentLanguageState,
    getLoadedCodebook,
    getLoadedCodebookExportHintPath,
    getLoadedCodebookSavePath,
    getLoadedCodebookSourcePath,
    getVarXmlIndex,
} from '../codebook';
import { ensureVarFragmentStoreComplete } from './codebookFragmentActions';
import { exportCodebookPdfDocument } from '../pdf/codebookPdfDocument';
import { resolveCodebookPdfDialogDefaults } from '../pdf/codebookPdfTarget';
import { pauseRendererRequests } from '../runtime/documentOperations';

type CodebookPdfActionsDeps = {
    ensureXmlIndexReady?: () => Promise<void>;
    getWindow: () => hostView.CodebookHostWindow | null;
    flushActiveRendererEdit?: typeof hostView.flushActiveRendererEdit;
    showErrorBox?: typeof hostDialogs.showErrorBox;
    promptPdfFrequencyTableStyle?: typeof hostDialogs.promptPdfFrequencyTableStyle;
    promptSavePdfFile?: typeof hostDialogs.promptSavePdfFile;
    exportPdfDocument?: typeof exportCodebookPdfDocument;
    getPdfLanguage?: () => string;
    getBackend?: () => Backend;
    getVariableMetadataBatch?: (backend: Backend, names: string[]) => Promise<unknown[]>;
};

const semanticTypes = new Set(['char', 'catchar', 'num', 'numcat', 'cat', 'catnum']);

export const readPdfVariableSemanticTypes = async (
    deps: Pick<CodebookPdfActionsDeps, 'getBackend' | 'getVariableMetadataBatch'>,
    names: string[],
): Promise<Record<string, string>> => {
    if (!deps.getBackend || !deps.getVariableMetadataBatch || names.length === 0) return {};
    try {
        const rows = await deps.getVariableMetadataBatch(deps.getBackend(), names);
        const result: Record<string, string> = {};
        for (const row of rows) {
            if (!row || typeof row !== 'object') continue;
            const name = String((row as { name?: unknown }).name ?? '').trim();
            const semanticType = String((row as { semantic_type?: unknown }).semantic_type ?? '').trim().toLowerCase();
            if (name && semanticTypes.has(semanticType)) result[name] = semanticType;
        }
        return result;
    } catch {
        // XML-only codebooks remain exportable when no dataset is mounted in R.
        return {};
    }
};

export const createCodebookPdfActions = (deps: CodebookPdfActionsDeps) => {
    const promptExportPdf = async (): Promise<boolean> => {
        const win = deps.getWindow();
        if (!win) return false;
        if (!getLoadedCodebook()) {
            (deps.showErrorBox ?? hostDialogs.showErrorBox)(
                i18n.t('messages.pdf.failed'),
                i18n.t('messages.export.nocodebook'),
            );
            return false;
        }

        const frequencyTableStyle = await (
            deps.promptPdfFrequencyTableStyle ?? hostDialogs.promptPdfFrequencyTableStyle
        )(win, {
            title: i18n.t('messages.pdf.frequencyStyle.title'),
            message: i18n.t('messages.pdf.frequencyStyle.message'),
            enrichedLabel: i18n.t('messages.pdf.frequencyStyle.enriched'),
            rLikeLabel: i18n.t('messages.pdf.frequencyStyle.rLike'),
            cancelLabel: i18n.t('messages.close.cancel'),
        });
        if (!frequencyTableStyle) return false;

        const sourcePath = getLoadedCodebookSavePath()
            || getLoadedCodebookExportHintPath()
            || getLoadedCodebookSourcePath();
        const target = resolveCodebookPdfDialogDefaults({
            sourcePath,
            homeDir: os.homedir(),
        });
        const filePath = await (deps.promptSavePdfFile ?? hostDialogs.promptSavePdfFile)(win, {
            title: i18n.t('menu.file.exportPdftitle'),
            defaultPath: target.defaultPath,
            filterName: i18n.t('menu.file.exportPdffilter'),
        });
        if (!filePath) return false;

        let resumeRenderer: (() => void) | undefined;
        try {
            await (deps.flushActiveRendererEdit ?? hostView.flushActiveRendererEdit)(win);
            resumeRenderer = await pauseRendererRequests();
            hostView.sendCover(win, i18n.t('messages.pdf.preparing'));
            await deps.ensureXmlIndexReady?.();
            const languageState = getDocumentLanguageState();
            const codebookLanguage = languageState.selectedLanguage || languageState.languages[0] || 'en';
            const pdfLanguage = (deps.getPdfLanguage ?? i18n.getLocale)() || 'en';
            const result = await (deps.exportPdfDocument ?? exportCodebookPdfDocument)({
                filePath,
                codebookLanguage,
                pdfLanguage,
                frequencyTableStyle,
                translate: (key) => i18n.tForLocale(key, pdfLanguage),
                getLoadedCodebook,
                getSourcePath: getLoadedCodebookSourcePath,
                hasXmlIndex: () => !!getVarXmlIndex(),
                ensureVarFragmentStoreComplete,
                onFragmentProgress: (done, total) => {
                    if (total > 0) {
                        hostView.sendCover(win, i18n.t('messages.pdf.variables', {
                            done: String(done),
                            total: String(total),
                        }));
                    }
                },
                readVariableSemanticTypes: (names) => readPdfVariableSemanticTypes(deps, names),
                noCodebookMessage: i18n.t('messages.export.nocodebook'),
            });
            if (!result.ok) {
                (deps.showErrorBox ?? hostDialogs.showErrorBox)(i18n.t('messages.pdf.failed'), result.error);
                return false;
            }
            return true;
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            (deps.showErrorBox ?? hostDialogs.showErrorBox)(i18n.t('messages.pdf.failed'), message);
            return false;
        } finally {
            resumeRenderer?.();
            hostView.removeCover(win);
        }
    };

    return { promptExportPdf };
};
