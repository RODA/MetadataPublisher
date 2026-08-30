/** Builds the native application menu and routes commands to the active host services. */

import { BrowserWindow } from 'electron';
import type { Dialog, MenuItemConstructorOptions } from 'electron';
import { IpcEvent } from '../../transport/ipcRoutes';
import * as cdb from '../../modules/metadata/codebook';
import type { AuxiliaryWindowManager } from './mainProcessAuxiliaryWindows';
import { createLogger } from '../../library/logger';
import { closeFocusedAuxiliaryWindow } from './focusedWindowClose';

const logger = createLogger('host:menu');

type SettingsStore = {
    get: (key: string) => unknown;
    set: (key: string, value: unknown) => void;
};

type BackendBootGate = {
    isBooting: () => boolean;
};

type CodebookActions = {
    newCodebook?: () => Promise<boolean> | boolean;
    promptLoadCodebook: () => Promise<unknown> | unknown;
    promptSaveDDIXml?: () => Promise<unknown> | unknown;
    promptSaveAsDDIXml?: () => Promise<unknown> | unknown;
    promptExportPdf?: () => Promise<unknown> | unknown;
};

type BuildMainMenuTemplateOptions = {
    auxiliaryWindows: AuxiliaryWindowManager;
    backendBoot: BackendBootGate;
    /** Starts a user-initiated update check, which reports when already current. */
    checkForUpdates?: () => void;
    codebookActions: CodebookActions;
    dialog: Dialog;
    getLocale: () => string;
    getMainWindow: () => BrowserWindow | null;
    getLocales: () => string[];
    rebuildApplicationMenu: () => void;
    setLocale: (lang: string) => void;
    settings: SettingsStore;
    t: (key: string) => string;
    confirmDiscardUnsavedChanges: () => Promise<boolean>;
};

const broadcastNewDocument = (): void => {
    BrowserWindow.getAllWindows().forEach((win) => {
        if (!win.isDestroyed()) win.webContents.send('newDocument');
    });
};

const languageDisplay: Record<string, string> = {
    en: 'English',
    fr: 'Français',
    ro: 'Română',
    es: 'Español',
    de: 'Deutsch',
    it: 'Italiano',
    pt: 'Português',
    zh: '中文',
    ja: '日本語',
    ko: '한국어',
};

export const ensureDefaultTreeLabelMode = (settings: SettingsStore): void => {
    try {
        const v = settings.get('treeLabelMode');
        if (v !== 'name' && v !== 'title' && v !== 'both') settings.set('treeLabelMode', 'both');
    } catch (error) {
        logger.warn('failed to initialize default tree label mode', { error });
    }
};

export const buildMainMenuTemplate = (options: BuildMainMenuTemplateOptions): MenuItemConstructorOptions[] => {
    const {
        auxiliaryWindows,
        backendBoot,
        codebookActions,
        dialog,
        getLocale,
        getMainWindow,
        getLocales,
        rebuildApplicationMenu,
        setLocale,
        settings,
        t,
        confirmDiscardUnsavedChanges,
    } = options;

    const reportMenuError = (action: string, error: unknown): void => {
        const message = error instanceof Error ? error.message : String(error);
        logger.error(`menu action failed: ${action}`, { error });
        try { dialog.showErrorBox('Metadata Publisher', message); } catch (dialogError) {
            logger.warn('failed to show menu action error', { action, dialogError });
        }
    };

    const fileSubmenu: MenuItemConstructorOptions[] = [
        {
            label: t('menu.file.new'),
            accelerator: 'CommandOrControl+N',
            click: async () => {
                try {
                    const created = await codebookActions.newCodebook?.();
                    if (created === false) return;
                    broadcastNewDocument();
                } catch (error) {
                    reportMenuError('new', error);
                }
            },
        },
        {
            label: t('menu.file.close'),
            accelerator: 'CommandOrControl+W',
            click: async () => {
                try {
                    const focusedWindow = BrowserWindow.getFocusedWindow();
                    const mainWindow = getMainWindow();
                    if (closeFocusedAuxiliaryWindow(focusedWindow, mainWindow)) return;
                    if (!await confirmDiscardUnsavedChanges()) return;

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
                    cdb.setDocumentLanguages([]);

                    broadcastNewDocument();
                } catch (error) {
                    reportMenuError('close', error);
                }
            },
        },
        {
            label: t('menu.file.load'),
            accelerator: 'CommandOrControl+L',
            click: async () => {
                try { await codebookActions.promptLoadCodebook(); } catch (error) { reportMenuError('load', error); }
            },
        },
        {
            label: t('menu.file.save'),
            accelerator: 'CommandOrControl+S',
            click: async () => {
                try { await codebookActions.promptSaveDDIXml?.(); } catch (error) { reportMenuError('save', error); }
            },
        },
        {
            label: t('menu.file.saveas'),
            accelerator: 'CommandOrControl+Shift+S',
            click: async () => {
                try { await codebookActions.promptSaveAsDDIXml?.(); } catch (error) { reportMenuError('save-as', error); }
            },
        },
        { type: 'separator' },
        {
            label: t('menu.file.exportPdf'),
            click: async () => {
                try { await codebookActions.promptExportPdf?.(); } catch (error) { reportMenuError('export-pdf', error); }
            },
        },
        { role: 'quit', label: t('menu.quit') },
    ];

    const editMenu: MenuItemConstructorOptions = {
        label: t('menu.edit'),
        submenu: [
            { role: 'undo', label: t('menu.edit.undo') },
            { role: 'redo', label: t('menu.edit.redo') },
            { type: 'separator' },
            { role: 'cut', label: t('menu.edit.cut') },
            { role: 'copy', label: t('menu.edit.copy') },
            { role: 'paste', label: t('menu.edit.paste') },
            { role: 'selectAll', label: t('menu.edit.selectAll') },
        ],
    };

    const template: MenuItemConstructorOptions[] = [];
    template.push({ label: t('menu.file'), submenu: fileSubmenu, enabled: !backendBoot.isBooting() });
    template.push({ ...editMenu, enabled: !backendBoot.isBooting() });

    const langSubmenu: MenuItemConstructorOptions[] = getLocales().map((lang) => ({
        label: `${languageDisplay[lang] ?? lang}${lang === getLocale() ? ' ✓' : ''}`,
        type: 'normal',
        click: () => {
            try {
                settings.set('language', lang);
            } catch (error) {
                reportMenuError('language', error);
                return;
            }
            setLocale(lang);

            rebuildApplicationMenu();

            BrowserWindow.getAllWindows().forEach((win) => {
                if (!win.isDestroyed()) {
                    try { win.webContents.send(IpcEvent.i18nLanguageChanged, lang); } catch (error) {
                        logger.warn('failed to broadcast language change', { lang, error });
                    }
                }
            });
        },
    }));

    template.push({ label: t('menu.language'), submenu: langSubmenu, enabled: !backendBoot.isBooting() });

    const currentLabelMode = (() => {
        const v = settings.get('treeLabelMode');
        return (v === 'name' || v === 'title' || v === 'both') ? (v as string) : 'both';
    })();

    const setMode = (mode: 'name' | 'title' | 'both') => {
        try {
            settings.set('treeLabelMode', mode);
        } catch (error) {
            reportMenuError('tree-label-mode', error);
            return;
        }
        BrowserWindow.getAllWindows().forEach((win) => {
            if (!win.isDestroyed()) {
                try { win.webContents.send(IpcEvent.treeLabelModeChanged, mode); } catch (error) {
                    logger.warn('failed to broadcast tree label mode', { mode, error });
                }
            }
        });
        rebuildApplicationMenu();
    };

    const treeLabelsSubmenu: MenuItemConstructorOptions[] = [
        { label: t('tree.names'), type: 'radio', checked: currentLabelMode === 'name', click: () => setMode('name') },
        { label: t('tree.titles'), type: 'radio', checked: currentLabelMode === 'title', click: () => setMode('title') },
        { label: t('tree.nametitles'), type: 'radio', checked: currentLabelMode === 'both', click: () => setMode('both') },
    ];

    template.push({
        label: t('menu.settings'),
        submenu: [
            {
                label: t('tree.labels'),
                submenu: treeLabelsSubmenu,
            },
        ],
        enabled: !backendBoot.isBooting(),
    });

    template.push({
        label: t('menu.help'),
        submenu: [
            {
                label: t('menu.help.checkUpdates'),
                click: () => {
                    try { options.checkForUpdates?.(); } catch (error) { reportMenuError('check-updates', error); }
                },
            },
            { type: 'separator' },
            {
                label: t('menu.help.about'),
                click: () => auxiliaryWindows.createAboutWindow(),
            },
        ],
    });

    return template;
};
