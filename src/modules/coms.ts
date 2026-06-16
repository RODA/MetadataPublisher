// encapsulation

import { onMain, sendMain } from '../transport/electron/rendererIpc';
import { IpcSend } from '../transport/ipcRoutes';
import type { Communications } from './coms.types';
import { EventEmitter } from 'events';
// import * as utils from '../library/utils';
// import * as renderer from '../library/renderer';


const messenger = new EventEmitter();

// Track which channels have been hooked into ipcRenderer
const registeredChannels = new Set<string>();

// IPC dispatcher
const handlers: Record<string, string> = {
    addCover: '../modules/cover',
    removeCover: '../modules/cover'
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
        // Ensure ipcRenderer is listening only once per logical channel
        const responseChannel = `message-from-main-${channel}`;

        if (!registeredChannels.has(channel)) {
            // Support both the legacy prefixed channel and a clean channel name
            onMain(responseChannel, (_event, ...args) => {
                messenger.emit(channel, ...args);
            });
            onMain(channel, (_event, ...args) => {
                messenger.emit(channel, ...args);
            });
            registeredChannels.add(channel);
        }

        messenger.on(channel, listener);
    },

    once(channel, listener) {
        const responseChannel = `message-from-main-${channel}`;

        if (!registeredChannels.has(channel)) {
            onMain(responseChannel, (_event, ...args) => {
                messenger.emit(channel, ...args);
            });
            onMain(channel, (_event, ...args) => {
                messenger.emit(channel, ...args);
            });
            registeredChannels.add(channel);
        }

        messenger.once(channel, listener);
    },

    // IPC dispatcher
    handlers,

    fontSize: 12,
    fontFamily: "'Inter', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, 'Noto Sans', 'Liberation Sans', sans-serif",
    maxWidth: 615,
    maxHeight: 455

} satisfies Communications;

// Template note: automatic dispatch to app-specific handlers is removed.
// You can register listeners explicitly via coms.on(...) in each window.

coms.on('consolog', (...args: unknown[]) => {
    console.log(args[0]);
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
