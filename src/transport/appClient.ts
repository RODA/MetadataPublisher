/** Provides a renderer-facing client whose transport is installed by the active host. */

import type { IpcInvokeArgs, IpcInvokeResult, TypedIpcInvokeRoute } from './ipcContracts';
import type { IpcEventRoute, IpcInvokeRoute, IpcSendRoute } from './ipcRoutes';

type AppEvent = unknown;

export type AppClientTransport = {
    invokeMain: <T = unknown>(route: IpcInvokeRoute, ...args: unknown[]) => Promise<T>;
    invokeTypedMain: <R extends TypedIpcInvokeRoute>(
        route: R,
        ...args: IpcInvokeArgs[R]
    ) => Promise<IpcInvokeResult[R]>;
    sendMain: (route: IpcSendRoute, ...args: unknown[]) => void;
    onMain: (
        route: IpcEventRoute | string,
        listener: (event: AppEvent, ...args: unknown[]) => void
    ) => () => void;
};

let transport: AppClientTransport | null = null;

const getTransport = (): AppClientTransport => {
    if (!transport) {
        throw new Error('Application client transport has not been installed');
    }
    return transport;
};

export const installAppClientTransport = (nextTransport: AppClientTransport): void => {
    transport = nextTransport;
};

export const invokeMain = <T = unknown>(
    route: IpcInvokeRoute,
    ...args: unknown[]
): Promise<T> => {
    return getTransport().invokeMain(route, ...args);
};

export const invokeTypedMain = <R extends TypedIpcInvokeRoute>(
    route: R,
    ...args: IpcInvokeArgs[R]
): Promise<IpcInvokeResult[R]> => {
    return getTransport().invokeTypedMain(route, ...args);
};

export const sendMain = (
    route: IpcSendRoute,
    ...args: unknown[]
) => {
    getTransport().sendMain(route, ...args);
};

export const onMain = (
    route: IpcEventRoute | string,
    listener: (event: AppEvent, ...args: unknown[]) => void
) => {
    return getTransport().onMain(route, listener);
};
