import type { IpcInvokeArgs, IpcInvokeResult, TypedIpcInvokeRoute } from './ipcContracts';
import type { IpcEventRoute, IpcInvokeRoute, IpcSendRoute } from './ipcRoutes';
import {
    invokeMain as invokeElectronMain,
    invokeTypedMain as invokeTypedElectronMain,
    onMain as onElectronMain,
    sendMain as sendElectronMain,
} from './electron/rendererIpc';

type AppEvent = unknown;

export const invokeMain = <T = unknown>(
    route: IpcInvokeRoute,
    ...args: unknown[]
): Promise<T> => {
    return invokeElectronMain(route, ...args);
};

export const invokeTypedMain = <R extends TypedIpcInvokeRoute>(
    route: R,
    ...args: IpcInvokeArgs[R]
): Promise<IpcInvokeResult[R]> => {
    return invokeTypedElectronMain(route, ...args);
};

export const sendMain = (
    route: IpcSendRoute,
    ...args: unknown[]
) => {
    sendElectronMain(route, ...args);
};

export const onMain = (
    route: IpcEventRoute | string,
    listener: (event: AppEvent, ...args: unknown[]) => void
) => {
    return onElectronMain(route, listener as any);
};
