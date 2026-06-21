/** Adapts the preload bridge to the host-neutral application client transport contract. */

import { ipcRenderer } from 'electron';
import type { IpcInvokeArgs, IpcInvokeResult, TypedIpcInvokeRoute } from '../ipcContracts';
import type { IpcEventRoute, IpcInvokeRoute, IpcSendRoute } from '../ipcRoutes';

export { ipcRenderer };

export const invokeMain = <T = unknown>(
    route: IpcInvokeRoute,
    ...args: unknown[]
): Promise<T> => {
    return ipcRenderer.invoke(route, ...args) as Promise<T>;
};

export const invokeTypedMain = <R extends TypedIpcInvokeRoute>(
    route: R,
    ...args: IpcInvokeArgs[R]
): Promise<IpcInvokeResult[R]> => {
    return ipcRenderer.invoke(route, ...args) as Promise<IpcInvokeResult[R]>;
};

export const sendMain = (
    route: IpcSendRoute,
    ...args: unknown[]
) => {
    ipcRenderer.send(route, ...args);
};

export const onMain = (
    route: IpcEventRoute | string,
    listener: (event: Electron.IpcRendererEvent, ...args: unknown[]) => void
) => {
    ipcRenderer.on(route, listener);
    return () => {
        ipcRenderer.removeListener(route, listener);
    };
};
