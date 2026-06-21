/** Boots the DDI picker renderer and reports initialization failures visibly. */

import { createLogger } from '../../library/logger';
import { installRendererAppClientBridgeTransport } from '../shared/appClientBridgeTransport';
import { disposePickerView, initPickerView } from './pickerView';
import { createLifecycleOwnerRegistry } from '../../library/renderer/lifecycleOwners';

const log = createLogger('renderer:picker-app');
const pickerAppOwners = createLifecycleOwnerRegistry();

export const startPickerApp = () => {
    const owner = pickerAppOwners.begin('picker-app');
    try {
        installRendererAppClientBridgeTransport();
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
        pickerAppOwners.dispose('picker-app');
        log.error('failed to start picker renderer', { error });
    }
};

export const stopPickerApp = () => {
    pickerAppOwners.dispose('picker-app');
    disposePickerView();
};

startPickerApp();
