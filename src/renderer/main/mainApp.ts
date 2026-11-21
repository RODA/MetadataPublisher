/** Boots the main renderer, installs host event handlers, and initializes the editor UI. */

import { installUpdateButton } from './updateButton';
import { createLogger } from '../../library/logger';
import { cover } from '../../modules/cover';
import { renderer } from '../../library/renderer';
import { IpcEvent } from '../../transport/ipcRoutes';
import { onMain } from '../../transport/appClient';
import { i18n, setBrowserLocale } from './browserI18n';
import { createLifecycleOwnerRegistry, type LifecycleOwner } from '../../library/renderer/lifecycleOwners';
import { flushActiveDocumentEdit } from '../../library/renderer/flushActiveEdit';

(window as any).metadataPublisherFlushActiveEdit = () => flushActiveDocumentEdit();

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
        renderer.initDataEditor();
        const mainWindow = window as typeof window & { metadataPublisherRendererReady?: string };
        mainWindow.metadataPublisherRendererReady = 'main';
        owner.onDispose(() => { delete mainWindow.metadataPublisherRendererReady; });
    };

    // A hidden window may never paint. Bound startup independently of animation frames.
    if (typeof window.requestIdleCallback === 'function') {
        const idle = window.requestIdleCallback(run, { timeout: 800 });
        owner.onDispose(() => window.cancelIdleCallback(idle));
    } else {
        const timer = setTimeout(run, 0);
        owner.onDispose(() => clearTimeout(timer));
    }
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
            const activeDocMetaControl = document.activeElement instanceof HTMLInputElement ||
                document.activeElement instanceof HTMLTextAreaElement ||
                document.activeElement instanceof HTMLSelectElement
                ? document.activeElement
                : null;
            const restoreDocMetaFocus = activeDocMetaControl?.closest('#docMetaTop')
                ? {
                    control: activeDocMetaControl,
                    selector: activeDocMetaControl.matches('[data-doc-meta-content-view="preact"] textarea')
                        ? '[data-doc-meta-content-view="preact"] textarea'
                        : activeDocMetaControl.dataset.attrName
                            ? `[data-doc-meta-attribute-view="preact"][data-attr-name="${CSS.escape(activeDocMetaControl.dataset.attrName)}"]`
                            : '',
                    selectionStart: 'selectionStart' in activeDocMetaControl ? activeDocMetaControl.selectionStart : null,
                    selectionEnd: 'selectionEnd' in activeDocMetaControl ? activeDocMetaControl.selectionEnd : null,
                }
                : null;
            setBrowserLocale(String(langUnknown));
            i18n.translateDocument(document);
            const statsBtn = document.getElementById('btnBottomStats') as HTMLButtonElement | null;
            const docBtn = document.getElementById('btnBottomDoc') as HTMLButtonElement | null;
            if (statsBtn) statsBtn.title = i18n.t('page.bottom.tabs.stats');
            if (docBtn) docBtn.title = i18n.t('page.bottom.tabs.doc');
            renderer.refreshTreeLabelsForLocale();
            renderer.rerenderStatsAreaContent();
            renderer.rerenderLabelsAreaContent();
            const restoreFocus = () => {
              if (!restoreDocMetaFocus) return;
              const control = document.contains(restoreDocMetaFocus.control)
                ? restoreDocMetaFocus.control
                : restoreDocMetaFocus.selector
                  ? document.querySelector(`#docMetaTop ${restoreDocMetaFocus.selector}`)
                  : null;
              if (!(
                control instanceof HTMLInputElement ||
                control instanceof HTMLTextAreaElement ||
                control instanceof HTMLSelectElement
              )) return;
                control.focus({ preventScroll: true });
                if (
                    restoreDocMetaFocus.selectionStart !== null &&
                    restoreDocMetaFocus.selectionEnd !== null &&
                    'setSelectionRange' in control
                ) {
                    control.setSelectionRange(
                        restoreDocMetaFocus.selectionStart,
                        restoreDocMetaFocus.selectionEnd,
                    );
                }
            };
            restoreFocus();
            const focusFrame = requestAnimationFrame(restoreFocus);
            owner.onDispose(() => cancelAnimationFrame(focusFrame));
        } catch (error) {
            log.warn('failed to apply language change in main renderer', { lang: langUnknown, error });
        }
    }));
};

export const startMainWindowApp = () => {
    const owner = mainWindowOwners.begin('main-window-app');
    try {
        installMainWindowEventHandlers(owner);
        installUpdateButton();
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
