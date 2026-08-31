/**
 * Checks for, downloads, and installs application updates.
 *
 * Ported from DialogCreator's update service. The one substantive difference is the
 * update channel: DialogCreator ships a single universal build and so reads the default
 * `latest-mac.yml`, while this application ships a separate build per architecture to
 * avoid carrying two portable R runtimes. electron-builder only puts an architecture in
 * that filename on Linux, so both macOS builds would otherwise write and read the same
 * metadata; each build publishes its own channel instead, and the channel selected here
 * has to match the one its build wrote.
 */

import type { App, BrowserWindow } from 'electron';
import { autoUpdater as electronAutoUpdater } from 'electron-updater';
import type { AppUpdater, ProgressInfo, UpdateInfo } from 'electron-updater';
import { createLogger } from '../../../library/logger';
import { IpcEvent } from '../../../transport/ipcRoutes';

const logger = createLogger('host:updater');

export type AppUpdateButtonMode = 'available' | 'downloading' | 'downloaded' | 'hidden';

export type AppUpdateState = {
    mode: AppUpdateButtonMode;
    percent: number;
    version: string;
};

export type ElectronUpdateServiceOptions = {
    app: App;
    enabled: boolean;
    getMainWindow(): BrowserWindow | null;
    reportError(error: unknown): void;
    /** Reports that an install the user asked for could not be completed. */
    reportInstallFailure(detail: string): void;
};

export type ElectronUpdateService = {
    checkForUpdates(): void;
    /** The toolbar button was pressed: install the update it is offering. */
    handleUpdateButton(): void;
};

const DEFAULT_FEED_URL = 'https://github.com/dusadrian/binaries/releases/download/DDI';

/** Matches the channel the matching build published; see the note at the top. */
const updateChannelForThisBuild = (): string => {
    return process.arch === 'arm64' ? 'latest-arm64' : 'latest-x64';
};

const formatVersion = (info: UpdateInfo | null): string => {
    return String(info?.version || '').trim();
};

/**
 * A release that carries no update metadata yet is the normal state before the first
 * published update, not a fault worth reporting to the user.
 */
const isMissingUpdateMetadataError = (error: unknown): boolean => {
    const message = String(
        error instanceof Error ? `${error.name} ${error.message}` : error || ''
    ).toLowerCase();

    const referencesUpdateMetadata = message.includes('latest.yml')
        || message.includes('-mac.yml')
        || message.includes('latest-linux.yml')
        || message.includes('app-update.yml')
        || message.includes('channel file');
    const indicatesMissing = message.includes('status 404')
        || message.includes(' 404')
        || message.includes('not found')
        || message.includes('enoent')
        || message.includes('cannot find channel');

    return referencesUpdateMetadata && indicatesMissing;
};

export const createElectronUpdateService = (
    options: ElectronUpdateServiceOptions
): ElectronUpdateService => {
    const autoUpdater: AppUpdater = electronAutoUpdater;
    // electron-updater reports a missing metadata file as an error of its own, which
    // would put a stack trace in the log on every launch until the first update is
    // published. Its own reporting is downgraded for that one case only.
    autoUpdater.logger = {
        debug: (message: unknown) => logger.debug(String(message)),
        info: (message: unknown) => logger.info(String(message)),
        warn: (message: unknown) => logger.warn(String(message)),
        error: (message: unknown) => {
            if (isMissingUpdateMetadataError(message)) {
                logger.info('no update metadata published yet', { detail: String(message) });
                return;
            }
            logger.error(String(message));
        },
    } as unknown as AppUpdater['logger'];
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.channel = updateChannelForThisBuild();

    let checking = false;
    let available = false;
    let downloading = false;
    let downloaded = false;
    let installRequested = false;
    let availableInfo: UpdateInfo | null = null;

    const sendState = (state: AppUpdateState): void => {
        const win = options.getMainWindow();
        if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
        win.webContents.send(IpcEvent.appUpdateState, state);
    };

    const setProgress = (percent: number): void => {
        const win = options.getMainWindow();
        if (!win || win.isDestroyed()) return;
        win.setProgressBar(Math.max(0, Math.min(100, percent || 0)) / 100);
    };

    const clearProgress = (): void => {
        const win = options.getMainWindow();
        if (!win || win.isDestroyed()) return;
        win.setProgressBar(-1);
    };

    const resetTransientState = (): void => {
        checking = false;
        available = false;
        downloading = false;
        clearProgress();
        sendState({ mode: 'hidden', percent: 0, version: '' });
    };

    // The download is offered rather than started: the package runs to hundreds of
    // megabytes, which is not something to spend on someone's connection uninvited.
    autoUpdater.on('update-available', (info) => {
        availableInfo = info;
        available = true;
        downloaded = false;
        downloading = false;
        sendState({ mode: 'available', percent: 0, version: formatVersion(info) });
    });

    autoUpdater.on('update-not-available', () => {
        resetTransientState();
        logger.info('no update available');
    });

    autoUpdater.on('download-progress', (progress: ProgressInfo) => {
        const percent = progress.percent || 0;
        setProgress(percent);
        sendState({
            mode: 'downloading',
            percent,
            version: formatVersion(availableInfo),
        });
    });

    autoUpdater.on('update-downloaded', (info) => {
        availableInfo = info;
        downloaded = true;
        downloading = false;
        available = false;
        clearProgress();
        // The toolbar button becomes the offer to install; nothing interrupts the user.
        sendState({ mode: 'downloaded', percent: 100, version: formatVersion(info) });
    });

    autoUpdater.on('error', (error) => {
        const failedWhileInstalling = installRequested;
        installRequested = false;

        if (isMissingUpdateMetadataError(error)) {
            resetTransientState();
            logger.info('no update metadata published yet', { error: String(error) });
            return;
        }

        // An install the user asked for is the one failure they are waiting on. Hiding
        // the button here, as every other error does, would leave them with a control
        // that vanished and nothing to show for it.
        if (downloading) {
            downloading = false;
            available = true;
            clearProgress();
            logger.error('failed to download the update', { error: String(error) });
            sendState({
                mode: 'available',
                percent: 0,
                version: formatVersion(availableInfo),
            });
            options.reportError(error);
            return;
        }

        if (failedWhileInstalling) {
            logger.error('failed to install the update', { error: String(error) });
            clearProgress();
            sendState({
                mode: 'downloaded',
                percent: 100,
                version: formatVersion(availableInfo),
            });
            options.reportInstallFailure(
                error instanceof Error ? error.message : String(error)
            );
            return;
        }

        resetTransientState();
        options.reportError(error);
    });

    return {
        checkForUpdates(): void {
            if (!options.app.isPackaged) {
                // An unpackaged run has no embedded configuration to read, so point it at
                // the same release the packaged build would use.
                autoUpdater.setFeedURL({ provider: 'generic', url: DEFAULT_FEED_URL });
                autoUpdater.forceDevUpdateConfig = true;
            }

            if (!options.enabled || checking || available || downloading || downloaded) return;

            checking = true;
            logger.info('checking for updates', { channel: autoUpdater.channel });

            void autoUpdater.checkForUpdates()
                .catch((error) => {
                    if (isMissingUpdateMetadataError(error)) {
                        logger.info('no update metadata published yet');
                        return;
                    }
                    options.reportError(error);
                })
                .finally(() => {
                    checking = false;
                });
        },

        handleUpdateButton(): void {
            // One button, two jobs: it fetches the update it is offering, and once that
            // is on disk the same press installs it.
            if (downloaded) {
                if (installRequested) return;
                installRequested = true;
                // isForceRunAfter, so the application comes back by itself once the
                // update is in place. Without it Windows and Linux install and stay
                // closed.
                autoUpdater.quitAndInstall(false, true);
                return;
            }

            if (!available || downloading || !availableInfo) return;

            available = false;
            downloading = true;
            setProgress(0);
            sendState({
                mode: 'downloading',
                percent: 0,
                version: formatVersion(availableInfo),
            });

            void autoUpdater.downloadUpdate().catch((error) => {
                // The error handler restores the offer; this only records the cause.
                logger.error('download request failed', { error: String(error) });
            });
        },
    };
};
