/** Installs the preload-backed transport before starting the main renderer application. */

import { installRendererAppClientBridgeTransport } from '../shared/appClientBridgeTransport';

try {
    installRendererAppClientBridgeTransport();
    void import('./mainApp').catch((error) => {
        console.error('failed to load main renderer', error);
    });
} catch (error) {
    console.error('failed to bootstrap main renderer', error);
}
