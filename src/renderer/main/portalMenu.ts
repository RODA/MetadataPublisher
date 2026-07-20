import { IpcEvent } from '../../transport/ipcRoutes';
import * as cdb from '../../modules/metadata/codebook';
import { i18n, setBrowserLocale } from './browserI18n';

type CodebookActions = {
    newCodebook?: () => Promise<boolean> | boolean;
    promptLoadCodebook: () => Promise<unknown> | unknown;
    promptSaveDDIXml?: () => Promise<unknown> | unknown;
    promptSaveAsDDIXml?: () => Promise<unknown> | unknown;
};

type PortalMenuOptions = {
    codebookActions: CodebookActions;
    confirmDiscardUnsavedChanges: () => Promise<boolean>;
    settings: {
        get: (key: string) => unknown;
        set: (key: string, value: unknown) => void;
    };
    sendToRenderer: (channel: string, ...args: any[]) => void;
};

const closeMenus = () => {
    document.querySelectorAll<HTMLElement>('.web-menu-root.is-open').forEach((root) => {
        root.classList.remove('is-open');
        root.querySelector<HTMLButtonElement>('.web-menu-button')?.setAttribute('aria-expanded', 'false');
    });
};

const openMenu = (root: HTMLElement) => {
    closeMenus();
    root.classList.add('is-open');
    root.querySelector<HTMLButtonElement>('.web-menu-button')?.setAttribute('aria-expanded', 'true');
};

const resetLoadedDocument = (sendToRenderer: PortalMenuOptions['sendToRenderer']) => {
    cdb.setLoadedCodebook(null);
    cdb.setLoadedCodebookSourcePath(null);
    cdb.setLoadedCodebookExportHintPath(null);
    cdb.setLoadedCodebookSavePath(null);
    cdb.setLoadedCodebookImportSource('unknown');
    cdb.setVarXmlIndex(null);
    cdb.setShadowXmlPath(null);
    cdb.clearVarXmlOverrides();
    cdb.clearVarXmlFragments();
    cdb.setCodebookDirty(false);
    sendToRenderer('newDocument');
};

const setTreeLabelMode = (
    mode: 'name' | 'title' | 'both',
    options: PortalMenuOptions,
) => {
    options.settings.set('treeLabelMode', mode);
    options.sendToRenderer(IpcEvent.treeLabelModeChanged, mode);
    document.querySelectorAll<HTMLElement>('[data-portal-tree-label]').forEach((item) => {
        item.setAttribute('aria-checked', item.dataset.portalTreeLabel === mode ? 'true' : 'false');
    });
};

const setLanguage = (
    lang: 'en' | 'fr' | 'ro' | 'de',
    options: PortalMenuOptions,
) => {
    options.settings.set('language', lang);
    setBrowserLocale(lang);
    i18n.translateDocument(document);
    options.sendToRenderer(IpcEvent.i18nLanguageChanged, lang);
    document.querySelectorAll<HTMLElement>('[data-portal-language]').forEach((item) => {
        item.setAttribute('aria-checked', item.dataset.portalLanguage === lang ? 'true' : 'false');
    });
};

const showAboutModal = () => {
    document.getElementById('metadata-publisher-about-modal')?.remove();

    const root = document.createElement('div');
    root.id = 'metadata-publisher-about-modal';
    root.className = 'portal-about-modal';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-labelledby', 'metadata-publisher-about-title');

    const panel = document.createElement('div');
    panel.className = 'portal-about-modal__panel';

    const title = document.createElement('h2');
    title.id = 'metadata-publisher-about-title';
    title.className = 'portal-about-modal__title';
    title.textContent = i18n.t('page.about.appName');

    const body = document.createElement('p');
    body.className = 'portal-about-modal__body';
    body.textContent = i18n.t('page.about.body');

    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'portal-about-modal__close';
    close.textContent = 'OK';
    close.addEventListener('click', () => root.remove());

    panel.append(title, body, close);
    root.append(panel);
    root.addEventListener('click', (event) => {
        if (event.target === root) root.remove();
    });
    document.body.append(root);
    close.focus();
};

export const installPortalMenu = (options: PortalMenuOptions): void => {
    const menu = document.getElementById('metadata-publisher-web-menu');
    if (!menu) return;

    menu.querySelectorAll<HTMLElement>('[data-menu-root]').forEach((root) => {
        const button = root.querySelector<HTMLButtonElement>('.web-menu-button');
        button?.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            if (root.classList.contains('is-open')) {
                closeMenus();
            } else {
                openMenu(root);
            }
        });
    });

    document.addEventListener('click', closeMenus);
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') closeMenus();
    });

    const bind = (id: string, handler: () => Promise<void> | void) => {
        document.getElementById(id)?.addEventListener('click', async (event) => {
            event.preventDefault();
            closeMenus();
            try {
                await handler();
            } catch (error) {
                alert(error instanceof Error ? error.message : String(error));
            }
        });
    };

    bind('metadata-publisher-browser-new', async () => {
        const created = await options.codebookActions.newCodebook?.();
        if (created === false) return;
        options.sendToRenderer('newDocument');
    });
    bind('metadata-publisher-browser-close', async () => {
        if (await options.confirmDiscardUnsavedChanges()) {
            resetLoadedDocument(options.sendToRenderer);
        }
    });
    bind('metadata-publisher-browser-load', async () => {
        await options.codebookActions.promptLoadCodebook();
    });
    bind('metadata-publisher-browser-save', async () => {
        await options.codebookActions.promptSaveDDIXml?.();
    });
    bind('metadata-publisher-browser-save-as', async () => {
        await options.codebookActions.promptSaveAsDDIXml?.();
    });

    menu.querySelectorAll<HTMLElement>('[data-browser-edit-command]').forEach((button) => {
        button.addEventListener('click', () => {
            closeMenus();
            document.execCommand(button.dataset.browserEditCommand || '');
        });
    });

    menu.querySelectorAll<HTMLElement>('[data-portal-tree-label]').forEach((button) => {
        button.addEventListener('click', () => {
            const mode = button.dataset.portalTreeLabel;
            if (mode === 'name' || mode === 'title' || mode === 'both') {
                setTreeLabelMode(mode, options);
                closeMenus();
            }
        });
    });

    menu.querySelectorAll<HTMLElement>('[data-portal-language]').forEach((button) => {
        button.addEventListener('click', () => {
            const lang = button.dataset.portalLanguage;
            if (lang === 'en' || lang === 'fr' || lang === 'ro' || lang === 'de') {
                setLanguage(lang, options);
                closeMenus();
            }
        });
    });

    bind('metadata-publisher-browser-about', () => {
        showAboutModal();
    });

    const currentMode = options.settings.get('treeLabelMode');
    setTreeLabelMode(
        currentMode === 'name' || currentMode === 'title' || currentMode === 'both'
            ? currentMode
            : 'both',
        options,
    );

    const currentLanguage = options.settings.get('language');
    setLanguage(
        currentLanguage === 'fr' || currentLanguage === 'ro' || currentLanguage === 'de'
            ? currentLanguage
            : 'en',
        options,
    );
};
