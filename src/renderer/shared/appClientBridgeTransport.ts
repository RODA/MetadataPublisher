/** Installs the context-bridge API as the host-neutral renderer transport. */

import { installAppClientTransport } from '../../transport/appClient';
import type { AppClientTransport } from '../../transport/appClient';

type RendererAppClientBridge = AppClientTransport;

const getBridge = (): RendererAppClientBridge => {
    const win = window as typeof window & { metadataPublisherAppClient?: RendererAppClientBridge };
    const bridge = win.metadataPublisherAppClient;
    if (!bridge) {
        throw new Error('Renderer application client bridge is not available');
    }
    return bridge;
};

export const installRendererAppClientBridgeTransport = () => {
    const bridge = getBridge();
    installAppClientTransport({
        invokeMain: (route, ...args) => bridge.invokeMain(route, ...args),
        invokeTypedMain: (route, ...args) => bridge.invokeTypedMain(route, ...args),
        sendMain: (route, ...args) => bridge.sendMain(route, ...args),
        onMain: (route, listener) => bridge.onMain(route, listener),
    });
};
