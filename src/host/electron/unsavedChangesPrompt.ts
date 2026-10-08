/** Adapts the shared unsaved-changes decision flow to Electron's native prompt. */

import type { BrowserWindow, Dialog, MessageBoxSyncOptions } from 'electron';
import { confirmUnsavedChanges, type UnsavedChangesDecision } from '../../modules/metadata/unsavedChanges';

type UnsavedChangesPromptOptions = {
    dialog: Dialog;
    getMainWindow: () => BrowserWindow | null;
    hasUnsavedChanges: () => boolean;
    save: () => Promise<boolean>;
    t: (key: string) => string;
};

export const createUnsavedChangesPrompt = (options: UnsavedChangesPromptOptions) => {
    return async (saveWithinAction?: () => Promise<boolean>): Promise<boolean> => confirmUnsavedChanges({
        hasUnsavedChanges: options.hasUnsavedChanges,
        save: saveWithinAction ?? options.save,
        choose: (): UnsavedChangesDecision => {
            const prompt: MessageBoxSyncOptions = {
                type: 'warning',
                buttons: [
                    options.t('messages.close.save'),
                    options.t('messages.close.discard'),
                    options.t('messages.close.cancel'),
                ],
                defaultId: 0,
                cancelId: 2,
                message: options.t('messages.close.unsaved.title'),
                detail: options.t('messages.close.unsaved.detail'),
                normalizeAccessKeys: true,
            };
            const win = options.getMainWindow();
            const result = win
                ? options.dialog.showMessageBoxSync(win, prompt)
                : options.dialog.showMessageBoxSync(prompt);
            if (result === 0) return 'save';
            if (result === 1) return 'discard';
            return 'cancel';
        },
    });
};
