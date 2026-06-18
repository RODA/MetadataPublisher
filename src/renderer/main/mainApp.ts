import { createLogger } from '../../library/logger';
import { cover } from '../../modules/cover';
import { renderer } from '../../library/renderer';
import { IpcEvent } from '../../transport/ipcRoutes';
import { onMain } from '../../transport/appClient';
import { installMainWindowBridgeTransport } from './bridgeTransport';

const log = createLogger('renderer:main');

const translatePage = () => {
    try {
        (window as typeof window & { i18n?: { translatePage: () => void } }).i18n?.translatePage();
    } catch (error) {
        log.warn('failed to translate main window page', { error });
    }
};

const scheduleInitialUI = () => {
    const run = () => {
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
        if (typeof ric === 'function') ric(run, { timeout: 800 });
        else setTimeout(run, 0);
    };
    requestAnimationFrame(schedule);
};

const installMainWindowEventHandlers = () => {
    onMain('addCover', (_event, text: unknown) => {
        try {
            cover.addCover(typeof text === 'string' ? text : undefined);
        } catch (error) {
            log.warn('failed to add cover overlay', { error });
        }
    });

    onMain('removeCover', () => {
        try {
            cover.removeCover();
        } catch (error) {
            log.warn('failed to remove cover overlay', { error });
        }
    });

    onMain(IpcEvent.i18nLanguageChanged, (_event, langUnknown: unknown) => {
        try {
            const bridge = (window as typeof window & {
                i18n?: { setLocale: (lang: string) => void; translatePage: () => void };
            }).i18n;
            bridge?.setLocale(String(langUnknown));
            bridge?.translatePage();
            const statsBtn = document.getElementById('btnBottomStats') as HTMLButtonElement | null;
            const docBtn = document.getElementById('btnBottomDoc') as HTMLButtonElement | null;
            if (statsBtn && bridge) statsBtn.title = String((window as any).i18n?.t?.('page.bottom.tabs.stats') ?? statsBtn.title);
            if (docBtn && bridge) docBtn.title = String((window as any).i18n?.t?.('page.bottom.tabs.doc') ?? docBtn.title);
            renderer.refreshTreeLabelsForLocale();
            renderer.rerenderStatsAreaContent();
            renderer.rerenderLabelsAreaContent();
        } catch (error) {
            log.warn('failed to apply language change in main renderer', { lang: langUnknown, error });
        }
    });
};

export const startMainWindowApp = () => {
    try {
        installMainWindowBridgeTransport();
        installMainWindowEventHandlers();
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', scheduleInitialUI);
        } else {
            scheduleInitialUI();
        }
    } catch (error) {
        log.error('failed to start main window renderer', { error });
    }
};

startMainWindowApp();
