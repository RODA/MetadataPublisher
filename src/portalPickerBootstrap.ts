import { installAppClientTransport, type AppClientTransport } from './transport/appClient';
import { createLifecycleOwnerRegistry } from './library/renderer/lifecycleOwners';
import { createLogger } from './library/logger';
import { disposePickerView, initPickerView } from './renderer/picker/pickerView';

const log = createLogger('portal:picker-app');
const pickerAppOwners = createLifecycleOwnerRegistry();

type PortalParentWindow = Window & {
    metadataPublisherCreatePortalAppClient?: (targetWindow: Window) => AppClientTransport;
};

const getPortalTransport = (): AppClientTransport => {
    const parentWindow = window.parent as PortalParentWindow;
    const createClient = parentWindow.metadataPublisherCreatePortalAppClient;
    if (typeof createClient !== 'function') {
        throw new Error('Portal picker transport is not available');
    }
    return createClient(window);
};

const startPickerApp = () => {
    const owner = pickerAppOwners.begin('portal-picker-app');
    try {
        installAppClientTransport(getPortalTransport());
        const run = () => {
            if (owner.signal.aborted) return;
            initPickerView();
            (window as typeof window & { metadataPublisherRendererReady?: string })
                .metadataPublisherRendererReady = 'picker';
        };
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', run, { once: true, signal: owner.signal });
        } else {
            run();
        }
    } catch (error) {
        pickerAppOwners.dispose('portal-picker-app');
        disposePickerView();
        log.error('failed to start portal picker renderer', { error });
        document.body.textContent = `Failed to start picker: ${error instanceof Error ? error.message : String(error)}`;
    }
};

startPickerApp();
