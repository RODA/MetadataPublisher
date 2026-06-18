import { installAppClientTransport } from '../../transport/appClient';
import type { AppClientTransport } from '../../transport/appClient';

type MainWindowAppClientBridge = AppClientTransport;

const getBridge = (): MainWindowAppClientBridge => {
    const win = window as typeof window & { metadataPublisherAppClient?: MainWindowAppClientBridge };
    const bridge = win.metadataPublisherAppClient;
    if (!bridge) {
        throw new Error('Main window application client bridge is not available');
    }
    return bridge;
};

export const installMainWindowBridgeTransport = () => {
    const bridge = getBridge();
    installAppClientTransport({
        invokeMain: (route, ...args) => bridge.invokeMain(route, ...args),
        invokeTypedMain: (route, ...args) => bridge.invokeTypedMain(route, ...args),
        sendMain: (route, ...args) => bridge.sendMain(route, ...args),
        onMain: (route, listener) => bridge.onMain(route, listener),
    });
};
