import { createLogger } from '../../library/logger';
import { invokeTypedMain, onMain } from '../../transport/appClient';
import { IpcEvent, IpcInvoke } from '../../transport/ipcRoutes';
import { installRendererAppClientBridgeTransport } from '../shared/appClientBridgeTransport';
import { i18n, setBrowserLocale } from '../main/browserI18n';
import { createAboutView } from './aboutView';

const log = createLogger('renderer:about');
const aboutView = createAboutView();

const ensureAboutInfo = async () => {
    try {
        const info = await invokeTypedMain(IpcInvoke.getAboutInfo);
        aboutView.applyInfo(info);
    } catch (error) {
        log.warn('failed to load about info', { error });
    }
};

const startAboutApp = () => {
    try {
        installRendererAppClientBridgeTransport();
        onMain(IpcEvent.i18nLanguageChanged, (_event, lang: unknown) => {
            try {
                setBrowserLocale(String(lang));
                aboutView.translatePage();
            } catch (error) {
                log.warn('failed to apply about language change', { lang, error });
            }
        });

        const run = () => {
            i18n.translateDocument(document);
            void ensureAboutInfo();
            (window as typeof window & { metadataPublisherRendererReady?: string })
                .metadataPublisherRendererReady = 'about';
        };

        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', run);
        } else {
            run();
        }
    } catch (error) {
        log.error('failed to start about renderer', { error });
    }
};

startAboutApp();
