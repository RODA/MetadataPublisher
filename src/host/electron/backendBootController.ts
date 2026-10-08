/**
 * Coordinates asynchronous backend startup with renderer readiness and the startup
 * cover, while allowing cached DDI metadata to shorten the critical path.
 */

import { BrowserWindow } from 'electron';
import { createLogger } from '../../library/logger';
import type { Backend } from '../../modules/backend';
import { getOrBuildDDITree } from '../../modules/metadata/dditree';
import * as cdb from '../../modules/metadata/codebook';
import * as cdbact from '../../modules/metadata/codebookActions';

type SafeSend = (win: BrowserWindow | null, channel: string, ...args: any[]) => void;

type BackendBootControllerOptions = {
    recoverInterruptedDocument?: () => Promise<unknown>;
    getBackend: () => Backend;
    getMainWindow: () => BrowserWindow | null;
    safeSend: SafeSend;
    rebuildApplicationMenu: () => void;
    showBootError: (message: string) => void;
};

export type BackendBootController = {
    ensureBoot: () => Promise<void>;
    isBooting: () => boolean;
    markMainWindowReady: () => void;
};

const log = createLogger('host:backend-boot');

const broadcastDDIBundleParts = (): void => {
    const elements = cdb.getDDIElements();
    if (elements) {
        try {
            BrowserWindow.getAllWindows().forEach((win) => {
                if (!win.isDestroyed()) win.webContents.send('ddi-elements', elements);
            });
        } catch (error) {
            log.warn('failed to broadcast DDI elements', { error });
        }
    }

    const globals = cdb.getDDIGlobalAttributes();
    if (globals) {
        try {
            BrowserWindow.getAllWindows().forEach((win) => {
                if (!win.isDestroyed()) win.webContents.send('ddi-global-attributes', globals);
            });
        } catch (error) {
            log.warn('failed to broadcast DDI global attributes', { error });
        }
    }
};

export const createBackendBootController = (
    options: BackendBootControllerOptions
): BackendBootController => {
    let uiReady = false;
    let booting = true;
    let pendingBootComplete = false;
    let backendInitStarted = false;
    let backendInitPromise: Promise<void> | null = null;

    const initializeBackend = async (): Promise<void> => {
        const backend = options.getBackend();
        try {
            // Load the DDI spec from cache if available, so startup does not block on native R init.
            const payload = await getOrBuildDDITree(async () => {
                const init = await backend.ensureReady();
                if (init !== 'ready') {
                    throw new Error('Backend not ready');
                }
                const bundleResult = await cdbact.loadDDIBundleResult(backend);
                if (!bundleResult.ok) {
                    throw new Error(`DDI bundle load failed (${bundleResult.reason}): ${bundleResult.error}`);
                }
                return bundleResult.bundle;
            });

            const isBundle = !!payload && typeof payload === 'object' && ('tree' in (payload as any)) && ('elements' in (payload as any));
            if (isBundle) {
                cdb.setDDIBundle(payload as any);
            }

            // Keep startup blocked until the backend is truly ready so the initialization
            // cover reflects reality and users cannot start loading files prematurely.
            const ready = await backend.ensureReady();
            if (ready !== 'ready') {
                throw new Error('Backend not ready');
            }

            await options.recoverInterruptedDocument?.();

            broadcastDDIBundleParts();
        } catch (error) {
            log.warn('backend boot initialization failed', { error });
            throw error;
        } finally {
            booting = false;
            options.rebuildApplicationMenu();

            const mainWindow = options.getMainWindow();
            if (mainWindow && !mainWindow.isDestroyed()) {
                if (uiReady) {
                    options.safeSend(mainWindow, 'removeCover');
                } else {
                    pendingBootComplete = true;
                }
            }
        }
    };

    const ensureBoot = async (): Promise<void> => {
        if (backendInitPromise) {
            await backendInitPromise;
            return;
        }
        backendInitStarted = true;
        backendInitPromise = initializeBackend().catch((error) => {
            const errorMessage = error instanceof Error ? error.message : String(error);
            options.showBootError(errorMessage);
            throw error;
        }).finally(() => {
            backendInitPromise = null;
        });
        await backendInitPromise;
    };

    const markMainWindowReady = (): void => {
        uiReady = true;

        if (!backendInitStarted) {
            void ensureBoot().catch(() => {});
        }

        if (pendingBootComplete || !booting) {
            pendingBootComplete = false;
            setTimeout(() => {
                options.safeSend(options.getMainWindow(), 'removeCover');
            }, 200);
        }
    };

    return {
        ensureBoot,
        isBooting: () => booting,
        markMainWindowReady,
    };
};
