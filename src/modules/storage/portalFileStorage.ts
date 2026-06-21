/** Adapts an embedding portal's file API to the shared storage contract. */

import type {
    FileStorage,
    OpenReadableFileOptions,
    OpenTextFileOptions,
    SaveStreamFileOptions,
    SaveTextFileOptions,
} from './fileStorage.types';
import { isWorkspaceBlobHandle } from './workspaceBlobStorage';

export type PortalFileStorageOptions = {
    browser: FileStorage;
    workspace: FileStorage;
};

export const createPortalFileStorage = (options: PortalFileStorageOptions): FileStorage => {
    const browser = options.browser;
    const workspace = options.workspace;

    const storageForOpen = (): FileStorage => {
        return browser.capabilities?.openPicker ? browser : workspace;
    };

    const storageForSave = (handle: unknown): FileStorage => {
        if (isWorkspaceBlobHandle(handle)) {
            return workspace;
        }
        if (handle || browser.capabilities?.savePicker) {
            return browser;
        }
        return workspace;
    };

    return {
        kind: 'portal',
        capabilities: {
            openPicker: !!browser.capabilities?.openPicker || !!workspace.capabilities?.openPicker,
            savePicker: !!browser.capabilities?.savePicker || !!workspace.capabilities?.savePicker,
            download: !!browser.capabilities?.download,
        },

        openReadableFile(opts: OpenReadableFileOptions = {}) {
            return storageForOpen().openReadableFile(opts);
        },

        openTextFile(opts: OpenTextFileOptions = {}) {
            return storageForOpen().openTextFile(opts);
        },

        saveStreamFile(opts: SaveStreamFileOptions) {
            return storageForSave(opts.handle).saveStreamFile(opts);
        },

        saveTextFile(opts: SaveTextFileOptions) {
            return storageForSave(opts.handle).saveTextFile(opts);
        },
    };
};
