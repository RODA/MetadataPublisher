/** Bundled-dictionary and locale-bridge adapter for the shared translator. */

import type { Dictionary } from '../../i18n/i18n.types';
import { createTranslator } from '../../i18n/translator';
import * as de from '../../i18n/locales/de.json';
import * as en from '../../i18n/locales/en.json';
import * as fr from '../../i18n/locales/fr.json';
import * as ro from '../../i18n/locales/ro.json';

type MainWindowI18nBridge = {
    getLocale: () => string;
    setLocale: (lang: string) => void;
};

const dictionaries: Record<string, Dictionary> = { de, en, fr, ro };

const getBridge = (): MainWindowI18nBridge | null => {
    if (typeof window === 'undefined') return null;
    const win = window as typeof window & { i18n?: MainWindowI18nBridge };
    return win.i18n || null;
};

export const i18n = createTranslator({
    loadDictionary: (locale) => Object.hasOwn(dictionaries, locale) ? dictionaries[locale] : {},
    availableLocales: () => Object.keys(dictionaries),
    onLocaleChanged: (locale) => getBridge()?.setLocale(locale),
});

// Host language events update local state without sending the event back to the host.
export const setBrowserLocale = (locale: string): void => i18n.init(locale);

i18n.init(getBridge()?.getLocale() || 'en');

export default i18n;
