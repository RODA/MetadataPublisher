import { BrowserWindow } from 'electron';
import type { Dialog, MenuItemConstructorOptions, MessageBoxSyncOptions } from 'electron';
import { IpcEvent } from '../../transport/ipcRoutes';
import * as cdb from '../../modules/metadata/codebook';
import type { AuxiliaryWindowManager } from './mainProcessAuxiliaryWindows';

type SettingsStore = {
    get: (key: string) => unknown;
    set: (key: string, value: unknown) => void;
};

type BackendBootGate = {
    isBooting: () => boolean;
};

type CodebookActions = {
    newCodebook?: () => Promise<unknown> | unknown;
    promptLoadCodebook: () => Promise<unknown> | unknown;
    promptSaveDDIXml?: () => Promise<unknown> | unknown;
    promptSaveAsDDIXml?: () => Promise<unknown> | unknown;
};

type BuildMainMenuTemplateOptions = {
    auxiliaryWindows: AuxiliaryWindowManager;
    backendBoot: BackendBootGate;
    codebookActions: CodebookActions;
    dialog: Dialog;
    getLocale: () => string;
    getMainWindow: () => BrowserWindow | null;
    getLocales: () => string[];
    rebuildApplicationMenu: () => void;
    setLocale: (lang: string) => void;
    settings: SettingsStore;
    t: (key: string) => string;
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
    } catch {}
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
    } = options;

    const fileSubmenu: MenuItemConstructorOptions[] = [
        {
            label: t('menu.file.new'),
            accelerator: 'CommandOrControl+N',
            click: async () => {
                try {
                    broadcastNewDocument();
                    await codebookActions.newCodebook?.();
                } catch {}
            },
        },
        {
            label: t('menu.file.close'),
            accelerator: 'CommandOrControl+W',
            click: async () => {
                try {
                    const loaded = cdb.getLoadedCodebook();
                    if (loaded && cdb.isCodebookDirty()) {
                        const closeOptions: MessageBoxSyncOptions = {
                            type: 'warning',
                            buttons: [
                                t('messages.close.save'),
                                t('messages.close.discard'),
                                t('messages.close.cancel'),
                            ],
                            defaultId: 0,
                            cancelId: 2,
                            message: t('messages.close.unsaved.title'),
                            detail: t('messages.close.unsaved.detail'),
                            normalizeAccessKeys: true,
                        };
                        const win = getMainWindow();
                        const res = win
                            ? dialog.showMessageBoxSync(win, closeOptions)
                            : dialog.showMessageBoxSync(closeOptions);
                        if (res === 2) return;
                        if (res === 0) {
                            await codebookActions.promptSaveDDIXml?.();
                            if (cdb.isCodebookDirty()) return;
                        }
                    }

                    cdb.setLoadedCodebook(null);
                    try { cdb.setLoadedCodebookSourcePath(null); } catch {}
                    try { cdb.setLoadedCodebookExportHintPath(null); } catch {}
                    try { cdb.setLoadedCodebookSavePath(null); } catch {}
                    try { cdb.setLoadedCodebookImportSource('unknown'); } catch {}
                    try { cdb.setVarXmlIndex(null); } catch {}
                    try { cdb.setShadowXmlPath(null); } catch {}
                    try { cdb.clearVarXmlOverrides(); } catch {}
                    try { cdb.clearVarXmlFragments(); } catch {}
                    try { cdb.setCodebookDirty(false); } catch {}

                    broadcastNewDocument();
                } catch {}
            },
        },
        {
            label: t('menu.file.load'),
            accelerator: 'CommandOrControl+L',
            click: async () => { await codebookActions.promptLoadCodebook(); },
        },
        {
            label: t('menu.file.save'),
            accelerator: 'CommandOrControl+S',
            click: async () => { await codebookActions.promptSaveDDIXml?.(); },
        },
        {
            label: t('menu.file.saveas'),
            accelerator: 'CommandOrControl+Shift+S',
            click: async () => { await codebookActions.promptSaveAsDDIXml?.(); },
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
            setLocale(lang);
            try { settings.set('language', lang); } catch {}

            rebuildApplicationMenu();

            BrowserWindow.getAllWindows().forEach((win) => {
                if (!win.isDestroyed()) {
                    try { win.webContents.send(IpcEvent.i18nLanguageChanged, lang); } catch {}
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
        try { settings.set('treeLabelMode', mode); } catch {}
        BrowserWindow.getAllWindows().forEach((win) => {
            if (!win.isDestroyed()) {
                try { win.webContents.send(IpcEvent.treeLabelModeChanged, mode); } catch {}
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
                label: t('menu.help.about'),
                click: () => auxiliaryWindows.createAboutWindow(),
            },
        ],
    });

    return template;
};
