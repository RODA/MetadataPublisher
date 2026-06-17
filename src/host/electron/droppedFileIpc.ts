import type { BrowserWindow, IpcMain } from 'electron';
import * as fs from 'fs';
import { IpcInvoke } from '../../transport/ipcRoutes';
import { createLogger } from '../../library/logger';
import * as utils from '../../library/utils';

const logger = createLogger('host:dropped-file');

type SafeSend = (win: BrowserWindow | null, channel: string, ...args: any[]) => void;

type BackendBootGate = {
    ensureBoot: () => Promise<void>;
    isBooting: () => boolean;
};

type CodebookLoader = {
    loadCodebookFile: (filePath: string) => Promise<unknown>;
};

type RegisterDroppedFileIpcOptions = {
    ipcMain: IpcMain;
    backendBoot: BackendBootGate;
    codebookActions: CodebookLoader;
    dropTempDir: string;
    getMainWindow: () => BrowserWindow | null;
    safeSend: SafeSend;
    t: (key: string) => string;
};

export const registerDroppedFileIpc = (options: RegisterDroppedFileIpcOptions): void => {
    options.ipcMain.handle(IpcInvoke.loadDroppedFile, async (_event, name: string, data: Uint8Array) => {
        const mainWindow = options.getMainWindow();
        if (options.backendBoot.isBooting()) {
            try {
                options.safeSend(mainWindow, 'addCover', options.t('messages.app.initializing'));
            } catch {}
            try { await options.backendBoot.ensureBoot(); } catch { return ''; }
        }

        const payload = Buffer.isBuffer(data) ? data : Buffer.from(data);
        try {
            const cleanName = utils.sanitizeFilename(name) || 'text-file';
            logger.debug('handling dropped file', { fileName: cleanName, bytes: payload.byteLength });
            const msg = `${options.t('page.main.loader')} ${cleanName}`;
            options.getMainWindow()?.webContents.send('addCover', msg);
        } catch {}

        const filePath = await utils.writeDroppedFile(options.dropTempDir, name, payload);
        try {
            await options.codebookActions.loadCodebookFile(filePath);
        } finally {
            try { await fs.promises.unlink(filePath); } catch {}
            try { options.getMainWindow()?.webContents.send('removeCover'); } catch {}
        }
        return filePath;
    });
};
