/** Centralizes native open/save dialogs and normalizes cancellation to null. */

import { BrowserWindow, dialog } from 'electron';

export const showErrorBox = (
    title: string,
    message: string
) => {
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
