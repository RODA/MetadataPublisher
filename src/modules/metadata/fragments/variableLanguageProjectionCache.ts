/** Caches language-specific labels derived from authoritative DDI variable fragments. */

import {
    deriveVarSignalsFromVarXmlJs,
    type VarSignalPayload,
} from '../mutations/codebookMutations';

type CachedVariableProjection = {
    xml: string;
    byLanguage: Map<string, VarSignalPayload | null>;
};

const projections = new Map<string, CachedVariableProjection>();

const languageKey = (language?: string | null): string => (
    String(language ?? '').trim().toLowerCase()
);

export const clearVariableLanguageProjections = (): void => {
    projections.clear();
};

export const observeVariableXmlFragment = (name: string, xml: string): void => {
    const key = String(name ?? '').trim();
    if (!key) return;
    const source = String(xml ?? '');
    const existing = projections.get(key);
    if (existing && existing.xml !== source) projections.delete(key);
};

export const getCachedVariableLanguageProjection = (
    name: string,
    language?: string | null,
): VarSignalPayload | null | undefined => {
    return projections.get(String(name ?? '').trim())?.byLanguage.get(languageKey(language));
};

export const projectVariableLanguage = (
    name: string,
    xml: string,
    language?: string | null,
): VarSignalPayload | null => {
    const key = String(name ?? '').trim();
    if (!key) return null;
    const source = String(xml ?? '');
    let cached = projections.get(key);
    if (!cached || cached.xml !== source) {
        cached = { xml: source, byLanguage: new Map() };
        projections.set(key, cached);
    }
    const lang = languageKey(language);
    if (cached.byLanguage.has(lang)) return cached.byLanguage.get(lang) ?? null;
    const projection = deriveVarSignalsFromVarXmlJs(source, lang || null);
    cached.byLanguage.set(lang, projection);
    return projection;
};

export const primeVariableLanguageProjections = (
    name: string,
    xml: string,
    languages: readonly string[],
): void => {
    for (const language of languages) projectVariableLanguage(name, xml, language);
};

export const variableLanguageProjectionCacheSize = (): number => projections.size;
