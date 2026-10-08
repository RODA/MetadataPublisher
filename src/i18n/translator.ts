/** Shared translation rules; dictionary loading and locale notification are host-owned. */

import type { Dictionary, I18N } from './i18n.types';

type TranslatorOptions = {
    loadDictionary: (locale: string, fromDir?: string) => Dictionary;
    availableLocales: (fromDir?: string) => string[];
    onLocaleChanged?: (locale: string) => void;
};

export const normalizeLocale = (locale: string): string => (
    String(locale || 'en').trim().toLowerCase().replace(/_/g, '-') || 'en'
);

export const interpolateTranslation = (text: string, vars?: Record<string, string>): string => {
    if (!vars) return text;
    // A callback inserts literal values, and one pass cannot re-interpret placeholders
    // introduced by those values. Placeholder names are not regular expressions.
    return text.replace(/\{([^{}]+)\}/g, (placeholder, name: string) => (
        Object.hasOwn(vars, name) ? vars[name] : placeholder
    ));
};

export const createTranslator = (options: TranslatorOptions): I18N => {
    let currentLocale = 'en';
    let currentFromDir: string | undefined;

    const translate = (
        key: string,
        locale: string,
        vars?: Record<string, string>,
        fromDir?: string,
    ): string => {
        const requested = normalizeLocale(locale);
        const base = requested.split('-')[0];
        for (const candidate of new Set([requested, base, 'en'])) {
            const dictionary = options.loadDictionary(candidate, fromDir ?? currentFromDir);
            if (dictionary && Object.hasOwn(dictionary, key) && typeof dictionary[key] === 'string') {
                return interpolateTranslation(dictionary[key], vars);
            }
        }
        return interpolateTranslation(key, vars);
    };

    const i18n: I18N = {
        init: (locale, fromDir) => {
            currentLocale = normalizeLocale(locale || currentLocale);
            if (fromDir !== undefined) currentFromDir = fromDir;
            options.loadDictionary('en', currentFromDir);
            options.loadDictionary(currentLocale, currentFromDir);
        },
        setLocale: (locale, fromDir) => {
            i18n.init(locale, fromDir);
            options.onLocaleChanged?.(currentLocale);
        },
        getLocale: () => currentLocale,
        availableLocales: (fromDir) => [...options.availableLocales(fromDir ?? currentFromDir)].sort(),
        t: (key, vars, fromDir) => translate(key, currentLocale, vars, fromDir),
        tForLocale: translate,
        translateDocument: (root, fromDir) => {
            root.querySelectorAll('[data-i18n]').forEach((element) => {
                const key = element.getAttribute('data-i18n');
                if (key) element.textContent = i18n.t(key, undefined, fromDir);
            });
            root.querySelectorAll('[data-i18n-attr]').forEach((element) => {
                const mapping = element.getAttribute('data-i18n-attr');
                if (!mapping) return;
                for (const pair of mapping.split(';')) {
                    const separator = pair.indexOf(':');
                    if (separator < 0) continue;
                    const attribute = pair.slice(0, separator).trim();
                    const key = pair.slice(separator + 1).trim();
                    if (attribute && key) element.setAttribute(attribute, i18n.t(key, undefined, fromDir));
                }
            });
        },
    };
    return i18n;
};
