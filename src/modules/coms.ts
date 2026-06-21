/**
 * Provides the renderer event bus and forwards subscribed channels without
 * duplicating IPC listeners.
 */

// encapsulation

import { onMain, sendMain } from '../transport/appClient';
import { IpcSend } from '../transport/ipcRoutes';
import { createLogger } from '../library/logger';
import type { Communications } from './coms.types';
import { EventEmitter } from 'events';
// import * as utils from '../library/utils';
// import * as renderer from '../library/renderer';


const messenger = new EventEmitter();
const logger = createLogger('coms');

const ipcForwarders = new Map<string, () => void>();

// IPC dispatcher
const handlers: Record<string, string> = {
    addCover: '../modules/cover',
    removeCover: '../modules/cover'
};

const ensureIpcForwarders = (channel: string) => {
    if (ipcForwarders.has(channel)) return;

    const off = onMain(channel, (_event, ...args) => {
        messenger.emit(channel, ...args);
    });

    ipcForwarders.set(channel, () => {
        try { off(); } catch {}
        ipcForwarders.delete(channel);
    });
};

const removeIpcForwardersIfUnused = (channel: string) => {
    if (messenger.listenerCount(channel) > 0) return;
    const off = ipcForwarders.get(channel);
    if (!off) return;
    off();
};

export const coms = {
    emit(channel, ...args) {
        messenger.emit(channel, ...args);
    },

    // send to all listeners from all processes, via ipcMain
    send(channel, ...args) {
        coms.sendTo('all', channel, ...args);
        // sendMain(IpcSend.sendTo, "all", channel, ...args);
    },

    sendTo(window, channel, ...args) {
        sendMain(IpcSend.sendTo, window, channel, ...args);
    },

    on(channel, listener) {
        ensureIpcForwarders(channel);
        messenger.on(channel, listener);

        return () => {
            messenger.off(channel, listener);
            removeIpcForwardersIfUnused(channel);
        };
    },

    once(channel, listener) {
        ensureIpcForwarders(channel);
        const wrapped = (...args: unknown[]) => {
            try {
                listener(...args);
            } finally {
                removeIpcForwardersIfUnused(channel);
            }
        };

        messenger.once(channel, wrapped);
        return () => {
            messenger.off(channel, wrapped);
            removeIpcForwardersIfUnused(channel);
        };
    },

    // IPC dispatcher
    handlers

} satisfies Communications;

// Template note: automatic dispatch to app-specific handlers is removed.
// You can register listeners explicitly via coms.on(...) in each window.

coms.on('consolog', (...args: unknown[]) => {
    logger.info('console message', { message: args[0], args: args.slice(1) });
});


export const showMessage = (
    type: 'info' | 'error' | 'question' | 'warning',
    title: string,
    message: string
) => {
    coms.sendTo('main', 'showMessageBox', type, title, message);
}

export const showError = (message: string, error: string) => {
    coms.sendTo('main', 'showErrorBox', message, error);
}

export default coms;
