import { BrowserWindow } from 'electron';

export type CodebookHostWindow = BrowserWindow;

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
    } catch {}
};

export const broadcastLoadedCodebook = (codebook: unknown) => {
    try {
        BrowserWindow.getAllWindows().forEach((win) => {
            if (!win.isDestroyed()) {
                win.webContents.send('xmlcodebook', codebook);
            }
        });
    } catch {}
};

export const sendCover = (
    win: BrowserWindow | null,
    message: string
) => {
    if (!win || win.isDestroyed()) return;

    try {
        win.webContents.send('addCover', message);
    } catch {}
};

export const removeCover = (win: BrowserWindow | null) => {
    if (!win || win.isDestroyed()) return;

    try {
        win.webContents.send('removeCover');
    } catch {}
};

export const sendConsole = (
    win: BrowserWindow | null,
    message: string
) => {
    if (!win || win.isDestroyed()) return;

    try {
        win.webContents.send('consolog', message);
    } catch {}
};

export const flushActiveRendererEdit = async (
    win: BrowserWindow
): Promise<void> => {
    try {
        await win.webContents.executeJavaScript(
            `(() => {
                try {
                    const a = document.activeElement;
                    if (!a) return true;
                    try { a.dispatchEvent(new Event('change', { bubbles: true })); } catch {}
                    try { a.blur(); } catch {}
                    return true;
                } catch { return false; }
            })()`,
            true
        );
    } catch {}
};
