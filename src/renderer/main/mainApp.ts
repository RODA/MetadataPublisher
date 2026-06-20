import { createLogger } from '../../library/logger';
import { cover } from '../../modules/cover';
import { renderer } from '../../library/renderer';
import { IpcEvent } from '../../transport/ipcRoutes';
import { onMain } from '../../transport/appClient';
import { i18n, setBrowserLocale } from './browserI18n';
import { createLifecycleOwnerRegistry, type LifecycleOwner } from '../../library/renderer/lifecycleOwners';

const log = createLogger('renderer:main');
const mainWindowOwners = createLifecycleOwnerRegistry();

const translatePage = () => {
    try {
        i18n.translateDocument(document);
    } catch (error) {
        log.warn('failed to translate main window page', { error });
    }
};

const scheduleInitialUI = (owner: LifecycleOwner) => {
    const run = () => {
        if (owner.signal.aborted) return;
        translatePage();
        renderer.initSplitter();
        renderer.initTree();
        renderer.initDatasetSplitters();
    };

    const ric = (window as any).requestIdleCallback as (
        (
            cb: () => void,
            opts?: { timeout?: number }
        ) => void
    ) | undefined;

    const schedule = () => {
        if (owner.signal.aborted) return;
        if (typeof ric === 'function') {
            const idleId = ric(run, { timeout: 800 }) as unknown as number;
            owner.onDispose(() => (window as any).cancelIdleCallback?.(idleId));
        } else {
            const timer = setTimeout(run, 0);
            owner.onDispose(() => clearTimeout(timer));
        }
    };
    const frame = requestAnimationFrame(schedule);
    owner.onDispose(() => cancelAnimationFrame(frame));
};

const installMainWindowEventHandlers = (owner: LifecycleOwner) => {
    owner.onDispose(onMain('addCover', (_event, text: unknown) => {
        try {
            cover.addCover(typeof text === 'string' ? text : undefined);
        } catch (error) {
            log.warn('failed to add cover overlay', { error });
        }
    }));

    owner.onDispose(onMain('removeCover', () => {
        try {
            cover.removeCover();
        } catch (error) {
            log.warn('failed to remove cover overlay', { error });
        }
    }));

    owner.onDispose(onMain(IpcEvent.i18nLanguageChanged, (_event, langUnknown: unknown) => {
        try {
            setBrowserLocale(String(langUnknown));
            i18n.translateDocument(document);
            const statsBtn = document.getElementById('btnBottomStats') as HTMLButtonElement | null;
            const docBtn = document.getElementById('btnBottomDoc') as HTMLButtonElement | null;
            if (statsBtn) statsBtn.title = i18n.t('page.bottom.tabs.stats');
            if (docBtn) docBtn.title = i18n.t('page.bottom.tabs.doc');
            renderer.refreshTreeLabelsForLocale();
            renderer.rerenderStatsAreaContent();
            renderer.rerenderLabelsAreaContent();
        } catch (error) {
            log.warn('failed to apply language change in main renderer', { lang: langUnknown, error });
        }
    }));
};

export const startMainWindowApp = () => {
    const owner = mainWindowOwners.begin('main-window-app');
    try {
        installMainWindowEventHandlers(owner);
        (window as typeof window & { metadataPublisherRendererReady?: string })
            .metadataPublisherRendererReady = 'main';
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', () => scheduleInitialUI(owner), {
                once: true,
                signal: owner.signal,
            });
        } else {
            scheduleInitialUI(owner);
        }
    } catch (error) {
        mainWindowOwners.dispose('main-window-app');
        log.error('failed to start main window renderer', { error });
    }
};

export const stopMainWindowApp = () => mainWindowOwners.dispose('main-window-app');

startMainWindowApp();
