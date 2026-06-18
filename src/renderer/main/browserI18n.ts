import type { I18N } from '../../i18n/i18n.types';

type MainWindowI18nBridge = {
    t: (key: string, vars?: Record<string, string>) => string;
    getLocale: () => string;
    setLocale: (lang: string) => void;
    translatePage: () => void;
};

const getBridge = (): MainWindowI18nBridge | null => {
    const win = window as typeof window & { i18n?: MainWindowI18nBridge };
    return win.i18n || null;
};

export const i18n: I18N = {
    init: () => {},
    setLocale: (lang) => {
        getBridge()?.setLocale(lang);
    },
    getLocale: () => {
        return getBridge()?.getLocale() ?? 'en';
    },
    availableLocales: () => ['en'],
    t: (key, vars) => {
        return getBridge()?.t(key, vars) ?? key;
    },
    translateDocument: () => {
        getBridge()?.translatePage();
    },
};

export default i18n;
