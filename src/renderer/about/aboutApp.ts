/** Boots the About renderer and populates it from host-provided application metadata. */

import { createLogger } from '../../library/logger';
import { invokeTypedMain, onMain } from '../../transport/appClient';
import { IpcEvent, IpcInvoke } from '../../transport/ipcRoutes';
import { installRendererAppClientBridgeTransport } from '../shared/appClientBridgeTransport';
import { i18n, setBrowserLocale } from '../main/browserI18n';
import { createAboutView } from './aboutView';
import { createLifecycleOwnerRegistry, type LifecycleOwner } from '../../library/renderer/lifecycleOwners';

const log = createLogger('renderer:about');
const aboutView = createAboutView();
const aboutOwners = createLifecycleOwnerRegistry();

const ensureAboutInfo = async (owner: LifecycleOwner) => {
    try {
        const info = await invokeTypedMain(IpcInvoke.getAboutInfo);
        if (owner.signal.aborted) return;
        aboutView.applyInfo(info);
    } catch (error) {
        log.warn('failed to load about info', { error });
    }
};

export const startAboutApp = () => {
    const owner = aboutOwners.begin('about-app');
    try {
        installRendererAppClientBridgeTransport();
        owner.onDispose(onMain(IpcEvent.i18nLanguageChanged, (_event, lang: unknown) => {
            try {
                setBrowserLocale(String(lang));
                aboutView.translatePage();
            } catch (error) {
                log.warn('failed to apply about language change', { lang, error });
            }
        }));

        const run = () => {
            if (owner.signal.aborted) return;
            i18n.translateDocument(document);
            void ensureAboutInfo(owner);
            (window as typeof window & { metadataPublisherRendererReady?: string })
                .metadataPublisherRendererReady = 'about';
        };

        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', run, { once: true, signal: owner.signal });
        } else {
            run();
        }
    } catch (error) {
        aboutOwners.dispose('about-app');
        log.error('failed to start about renderer', { error });
    }
};

export const stopAboutApp = () => aboutOwners.dispose('about-app');

startAboutApp();
