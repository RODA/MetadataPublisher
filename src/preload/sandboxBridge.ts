/**
 * Defines the only Electron capabilities exposed to sandboxed renderers. Keeping
 * this bridge narrow prevents page code from acquiring direct Node.js access.
 */

import { contextBridge, ipcRenderer } from 'electron';
import { IpcSend } from '../transport/ipcRoutes';
import type { IpcEventRoute, IpcInvokeRoute, IpcSendRoute } from '../transport/ipcRoutes';
import type { IpcInvokeArgs, IpcInvokeResult, TypedIpcInvokeRoute } from '../transport/ipcContracts';

let currentLocale = 'en';

const expose = (name: string, api: Record<string, unknown>) => {
    try {
        contextBridge.exposeInMainWorld(name, api);
    } catch (error) {
        console.warn(`failed to expose ${name}`, error);
    }
};

const exposeAppClientBridge = () => {
    expose('metadataPublisherAppClient', {
        invokeMain: <T = unknown>(route: IpcInvokeRoute, ...args: unknown[]): Promise<T> => {
            return ipcRenderer.invoke(route, ...args) as Promise<T>;
        },
        invokeTypedMain: <R extends TypedIpcInvokeRoute>(
            route: R,
            ...args: IpcInvokeArgs[R]
        ): Promise<IpcInvokeResult[R]> => {
            return ipcRenderer.invoke(route, ...args) as Promise<IpcInvokeResult[R]>;
        },
        sendMain: (route: IpcSendRoute, ...args: unknown[]) => {
            ipcRenderer.send(route, ...args);
        },
        onMain: (
            route: IpcEventRoute | string,
            listener: (event: unknown, ...args: unknown[]) => void
        ) => {
            const wrapped = (_event: Electron.IpcRendererEvent, ...args: unknown[]) => {
                listener(null, ...args);
            };
            ipcRenderer.on(route, wrapped);
            return () => {
                ipcRenderer.removeListener(route, wrapped);
            };
        },
    });
};

const exposeLocaleBridge = () => {
    expose('i18n', {
        t: (key: string, vars?: Record<string, string>) => {
            let phrase = key;
            if (vars) {
                for (const [name, value] of Object.entries(vars)) {
                    phrase = phrase.replace(new RegExp(`\\{${name}\\}`, 'g'), value);
                }
            }
            return phrase;
        },
        getLocale: () => currentLocale,
        setLocale: (lang: string) => {
            currentLocale = lang;
            ipcRenderer.send(IpcSend.sendTo, 'main', 'setLanguage', lang);
        },
        translatePage: () => {},
    });

    ipcRenderer.on('i18nLanguageChanged', (_event, langUnknown: unknown) => {
        if (typeof langUnknown === 'string' && langUnknown) {
            currentLocale = langUnknown;
        }
    });
};

export const installSandboxBridge = () => {
    exposeAppClientBridge();
    exposeLocaleBridge();
    expose('metadataPublisherSecurity', Object.freeze({
        contextIsolated: process.contextIsolated === true,
        sandboxed: process.sandboxed === true,
    }));
};
