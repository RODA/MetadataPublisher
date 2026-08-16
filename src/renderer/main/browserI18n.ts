/** Browser-safe locale loader and translator for renderer-only deployments. */

import type { Dictionary, I18N } from '../../i18n/i18n.types';
import * as de from '../../i18n/locales/de.json';
import * as en from '../../i18n/locales/en.json';
import * as fr from '../../i18n/locales/fr.json';
import * as ro from '../../i18n/locales/ro.json';

type MainWindowI18nBridge = {
    getLocale: () => string;
    setLocale: (lang: string) => void;
};

const dictionaries: Record<string, Dictionary> = { de, en, fr, ro };

let currentLocale = 'en';

const getBridge = (): MainWindowI18nBridge | null => {
    const win = window as typeof window & { i18n?: MainWindowI18nBridge };
    return win.i18n || null;
};

const interpolate = (text: string, vars?: Record<string, string>): string => {
    if (!vars) return text;
    let phrase = text;
    for (const [name, value] of Object.entries(vars)) {
        phrase = phrase.replace(new RegExp(`\\{${name}\\}`, 'g'), value);
    }
    return phrase;
};

export const setBrowserLocale = (lang: string): void => {
    if (dictionaries[lang]) {
        currentLocale = lang;
    }
};

const lookup = (key: string): string => {
    return dictionaries[currentLocale]?.[key] ?? dictionaries.en[key] ?? key;
};

const lookupForLocale = (key: string, locale: string): string => {
    const requested = String(locale || 'en').trim().toLowerCase();
    const base = requested.split(/[-_]/)[0] || 'en';
    return dictionaries[requested]?.[key]
        ?? dictionaries[base]?.[key]
        ?? dictionaries.en[key]
        ?? key;
};

export const i18n: I18N = {
    init: (lang) => {
        setBrowserLocale(lang || getBridge()?.getLocale() || currentLocale);
    },
    setLocale: (lang) => {
        setBrowserLocale(lang);
        getBridge()?.setLocale(lang);
    },
    getLocale: () => {
        return currentLocale;
    },
    availableLocales: () => Object.keys(dictionaries).sort(),
    t: (key, vars) => {
        return interpolate(lookup(key), vars);
    },
    tForLocale: (key, locale, vars) => {
        return interpolate(lookupForLocale(key, locale), vars);
    },
    translateDocument: (root) => {
        root.querySelectorAll('[data-i18n]').forEach((el) => {
            const key = el.getAttribute('data-i18n');
            if (!key) return;
            el.textContent = i18n.t(key);
        });

        root.querySelectorAll('[data-i18n-attr]').forEach((el) => {
            const mapping = el.getAttribute('data-i18n-attr');
            if (!mapping) return;
            mapping.split(';').forEach((pair) => {
                const [attr, key] = pair.split(':');
                if (attr && key) el.setAttribute(attr, i18n.t(key));
            });
        });
    },
};

i18n.init(getBridge()?.getLocale() ?? currentLocale);

export default i18n;
