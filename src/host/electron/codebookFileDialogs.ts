/** Centralizes native open/save dialogs and normalizes cancellation to null. */

import { BrowserWindow, dialog } from 'electron';
import { createLogger } from '../../library/logger';
import { isUnattendedRun } from '../../library/runMode';
import type { CodebookPdfFrequencyTableStyle } from '../../modules/metadata/pdf/codebookPdfModel';

const logger = createLogger('host:dialogs');

export const showErrorBox = (
    title: string,
    message: string
) => {
    // Modal and synchronous: with nobody to dismiss it, an unattended run wedges here
    // indefinitely and the error being reported never reaches the log.
    if (isUnattendedRun()) {
        logger.error('suppressed modal error dialog', { title, message });
        return;
    }

    dialog.showErrorBox(title, message);
};

export const promptOpenCodebookFile = async (
    win: BrowserWindow,
    opts: {
        title: string;
        filterName: string;
        extensions: string[];
    }
): Promise<string | null> => {
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
        title: opts.title,
        filters: [
            {
                name: opts.filterName,
                extensions: opts.extensions,
            },
        ],
        properties: ['openFile'],
    });

    if (canceled || !filePaths || filePaths.length === 0) {
        return null;
    }

    return filePaths[0];
};

export const promptSaveDdiXmlFile = async (
    win: BrowserWindow,
    opts: {
        title: string;
        defaultPath: string;
        filterName: string;
    }
): Promise<string | null> => {
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
        title: opts.title,
        defaultPath: opts.defaultPath,
        filters: [{ name: opts.filterName, extensions: ['xml'] }],
    });

    if (canceled || !filePath) {
        return null;
    }

    return filePath;
};

export const promptSavePdfFile = async (
    win: BrowserWindow,
    opts: {
        title: string;
        defaultPath: string;
        filterName: string;
    }
): Promise<string | null> => {
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
        title: opts.title,
        defaultPath: opts.defaultPath,
        filters: [{ name: opts.filterName, extensions: ['pdf'] }],
    });
    return canceled || !filePath ? null : filePath;
};

export const promptPdfFrequencyTableStyle = async (
    win: BrowserWindow,
    opts: {
        title: string;
        message: string;
        enrichedLabel: string;
        rLikeLabel: string;
        cancelLabel: string;
    },
): Promise<CodebookPdfFrequencyTableStyle | null> => {
    const { response } = await dialog.showMessageBox(win, {
        type: 'question',
        title: opts.title,
        message: opts.message,
        buttons: [opts.enrichedLabel, opts.rLikeLabel, opts.cancelLabel],
        defaultId: 0,
        cancelId: 2,
        noLink: true,
    });
    if (response === 0) return 'enriched';
    if (response === 1) return 'r-like';
    return null;
};
