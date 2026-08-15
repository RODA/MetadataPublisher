/** Sends codebook state and UI cover events from the host to live renderer windows. */

import { BrowserWindow } from 'electron';
import { createLogger } from '../../library/logger';
import * as cdb from '../../modules/metadata/codebook';

const logger = createLogger('host:codebook-view');

export type CodebookHostWindow = BrowserWindow;

export const cloneCodebookForRenderer = <T>(codebook: T): T => {
    if (codebook === null || codebook === undefined) return codebook;
    try {
        return JSON.parse(JSON.stringify(codebook)) as T;
    } catch {
        return codebook;
    }
};

export const getLiveMainWindow = (
    getMainWindow: () => BrowserWindow | null
): BrowserWindow | null => {
    const win = getMainWindow();

    if (win && !win.isDestroyed()) return win;

    return null;
};

export const broadcastMonolangValue = (monolang: boolean) => {
    try {
        BrowserWindow.getAllWindows().forEach((win) => {
            if (!win.isDestroyed()) {
                win.webContents.send('monolangChanged', monolang);
            }
        });
    } catch (error) {
        logger.warn('failed to broadcast monolang state', { error });
    }
};

export const broadcastDocumentLanguageState = (state = cdb.getDocumentLanguageState()) => {
    try {
        BrowserWindow.getAllWindows().forEach((win) => {
            if (!win.isDestroyed()) {
                win.webContents.send('documentLanguageChanged', state);
            }
        });
    } catch (error) {
        logger.warn('failed to broadcast document language state', { error });
    }
};

export const broadcastLoadedCodebook = (codebook: unknown) => {
    try {
        const payload = cloneCodebookForRenderer(codebook);
        BrowserWindow.getAllWindows().forEach((win) => {
            if (!win.isDestroyed()) {
                win.webContents.send('xmlcodebook', payload);
            }
        });
    } catch (error) {
        logger.warn('failed to broadcast loaded codebook', { error });
    }
};

export const sendCover = (
    win: BrowserWindow | null,
    message: string
) => {
    if (!win || win.isDestroyed()) return;

    try {
        win.webContents.send('addCover', message);
    } catch (error) {
        logger.debug('failed to show renderer cover', { error });
    }
};

export const removeCover = (win: BrowserWindow | null) => {
    if (!win || win.isDestroyed()) return;

    try {
        win.webContents.send('removeCover');
    } catch (error) {
        logger.debug('failed to remove renderer cover', { error });
    }
};

export const sendConsole = (
    win: BrowserWindow | null,
    message: string
) => {
    if (!win || win.isDestroyed()) return;

    try {
        win.webContents.send('consolog', message);
    } catch (error) {
        logger.debug('failed to send renderer console message', { error });
    }
};

export const flushActiveRendererEdit = async (
    win: BrowserWindow
): Promise<void> => {
    const flushed = await win.webContents.executeJavaScript(
        `(() => {
            try {
                const a = document.activeElement;
                if (!a) return true;
                a.dispatchEvent(new Event('change', { bubbles: true }));
                a.blur();
                return true;
            } catch { return false; }
        })()`,
        true
    );
    if (flushed !== true) throw new Error('renderer-edit-flush-failed');
};
