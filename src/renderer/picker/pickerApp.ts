import { createLogger } from '../../library/logger';
import { installRendererAppClientBridgeTransport } from '../shared/appClientBridgeTransport';
import { initPickerView } from './pickerView';

const log = createLogger('renderer:picker-app');

const startPickerApp = () => {
    try {
        installRendererAppClientBridgeTransport();
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', () => {
                initPickerView();
                (window as typeof window & { metadataPublisherRendererReady?: string })
                    .metadataPublisherRendererReady = 'picker';
            });
        } else {
            initPickerView();
            (window as typeof window & { metadataPublisherRendererReady?: string })
                .metadataPublisherRendererReady = 'picker';
        }
    } catch (error) {
        log.error('failed to start picker renderer', { error });
    }
};

startPickerApp();
