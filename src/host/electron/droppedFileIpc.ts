/** Receives sandboxed drag-and-drop bytes, stages them safely, and starts codebook loading. */

import type { BrowserWindow, IpcMain } from 'electron';
import * as fs from 'fs';
import { IpcInvoke } from '../../transport/ipcRoutes';
import type { IpcResult } from '../../transport/ipcContracts';
import { createLogger } from '../../library/logger';
import * as utils from '../../library/utils';

const logger = createLogger('host:dropped-file');

type SafeSend = (win: BrowserWindow | null, channel: string, ...args: any[]) => void;

type BackendBootGate = {
    ensureBoot: () => Promise<void>;
    isBooting: () => boolean;
};

type CodebookLoader = {
    loadCodebookFile: (filePath: string, importSource?: 'unknown' | 'menu' | 'dragdrop') => Promise<IpcResult>;
};

type RegisterDroppedFileIpcOptions = {
    ipcMain: IpcMain;
    backendBoot: BackendBootGate;
    codebookActions: CodebookLoader;
    dropTempDir: string;
    getMainWindow: () => BrowserWindow | null;
    safeSend: SafeSend;
    t: (key: string) => string;
    writeDroppedFile?: typeof utils.writeDroppedFile;
};

export const registerDroppedFileIpc = (options: RegisterDroppedFileIpcOptions): void => {
    options.ipcMain.handle(IpcInvoke.loadDroppedFile, async (_event, name: string, data: Uint8Array): Promise<IpcResult> => {
        const mainWindow = options.getMainWindow();
        if (options.backendBoot.isBooting()) {
            try {
                options.safeSend(mainWindow, 'addCover', options.t('messages.app.initializing'));
            } catch (error) {
                logger.warn('failed to show backend initialization cover for dropped file', { error });
            }
            try {
                await options.backendBoot.ensureBoot();
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                try { options.safeSend(mainWindow, 'removeCover'); } catch (sendError) {
                    logger.warn('failed to remove cover after backend boot failure', { sendError });
                }
                return {
                    ok: false,
                    reason: 'backend-boot-failed',
                    error: message,
                };
            }
        }

        let payload: Uint8Array;
        try {
            const input: unknown = data;
            if (input instanceof Uint8Array) {
                payload = input;
            }
            else if (ArrayBuffer.isView(input)) {
                payload = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
            }
            else if (input instanceof ArrayBuffer) {
                payload = new Uint8Array(input);
            }
            else {
                payload = new Uint8Array(input as ArrayLike<number>);
            }
        } catch (error) {
            return {
                ok: false,
                reason: 'invalid-payload',
                error: error instanceof Error ? error.message : String(error),
            };
        }
        try {
            const cleanName = utils.sanitizeFilename(String(name ?? '')) || 'text-file';
            logger.debug('handling dropped file', { fileName: cleanName, bytes: payload.byteLength });
            const msg = `${options.t('page.main.loader')} ${cleanName}`;
            options.getMainWindow()?.webContents.send('addCover', msg);
        } catch (error) {
            logger.warn('failed to show dropped-file loading cover', { error });
        }

        let filePath: string | null = null;
        try {
            try {
                filePath = await (options.writeDroppedFile ?? utils.writeDroppedFile)(
                    options.dropTempDir,
                    String(name ?? ''),
                    payload
                );
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                logger.error('failed to create dropped-file staging path', { error, name });
                return { ok: false, reason: 'drop-write-failed', error: message };
            }
            try {
                return await options.codebookActions.loadCodebookFile(filePath, 'dragdrop');
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                logger.error('dropped-file load rejected', { error, filePath });
                return { ok: false, reason: 'load-failed', error: message };
            }
        } finally {
            if (filePath) {
                try { await fs.promises.unlink(filePath); } catch (error) {
                    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
                        logger.warn('failed to remove dropped-file staging path', { error, filePath });
                    }
                }
            }
            try { options.getMainWindow()?.webContents.send('removeCover'); } catch (error) {
                logger.warn('failed to remove dropped-file loading cover', { error });
            }
        }
    });
};
