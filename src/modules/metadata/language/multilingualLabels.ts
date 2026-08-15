/** Discovers, compares, and validates translated DDI label groups. */

export type LabelNode = {
    name?: string;
    value?: unknown;
    attributes?: Record<string, unknown>;
    attrs?: Record<string, unknown>;
    children?: LabelNode[];
};

export type LabelEntry = {
    language: string;
    text: string;
    explicitLanguage: boolean;
};

export type LabelGroup = {
    key: string;
    path: string;
    entries: LabelEntry[];
};

export type MultilingualLabelIssue = {
    code: 'duplicate-language' | 'empty-label' | 'language-order' | 'missing-language' | 'untagged-label';
    path: string;
    language?: string;
    message: string;
};

const localName = (name: unknown): string => {
    const raw = String(name ?? '');
    const colon = raw.indexOf(':');
    return (colon >= 0 ? raw.slice(colon + 1) : raw).toLowerCase();
};

const attributesOf = (node: LabelNode): Record<string, unknown> => {
    if (node.attributes && typeof node.attributes === 'object') return node.attributes;
    if (node.attrs && typeof node.attrs === 'object') return node.attrs;
    return {};
};

export const languageOf = (node: LabelNode): string => {
    const attrs = attributesOf(node);
    for (const [name, value] of Object.entries(attrs)) {
        const normalized = String(name || '').toLowerCase();
        if (normalized === 'xml:lang' || normalized.endsWith('}lang')) {
            return String(value ?? '').trim();
        }
    }
    return '';
};

export const normalizeDocumentLanguages = (values: unknown): string[] => {
    const source = Array.isArray(values) ? values : [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const value of source) {
        const language = String(value ?? '').trim();
        const key = language.toLowerCase();
        if (!language || seen.has(key)) continue;
        seen.add(key);
        out.push(language);
    }
    return out;
};

export const discoverDocumentLanguagesFromTree = (root: LabelNode | null | undefined): string[] => {
    const found: string[] = [];
    const visit = (node: LabelNode | null | undefined) => {
        if (!node || typeof node !== 'object') return;
        const language = languageOf(node);
        if (language) found.push(language);
        const children = Array.isArray(node.children) ? node.children : [];
        children.forEach(visit);
    };
    visit(root);
    return normalizeDocumentLanguages(found);
};

const childIdentity = (child: LabelNode, sameNameIndex: number): string => {
    const name = localName(child.name) || 'node';
    if (name === 'catgry') {
        const valueNode = (Array.isArray(child.children) ? child.children : [])
            .find((candidate) => localName(candidate?.name) === 'catvalu');
        const value = String(valueNode?.value ?? '').trim();
        if (value) return `${name}[${encodeURIComponent(value)}]`;
    }
    return `${name}[${sameNameIndex}]`;
};

export const collectLabelGroups = (
    root: LabelNode | null | undefined,
    scope = 'codebook',
): LabelGroup[] => {
    const groups: LabelGroup[] = [];
    const visit = (node: LabelNode, path: string, inheritedLanguage: string) => {
        const ownLanguage = languageOf(node);
        const effectiveLanguage = ownLanguage || inheritedLanguage;
        const children = Array.isArray(node.children) ? node.children : [];
        const labels = children.filter((child) => localName(child?.name) === 'labl');
        if (labels.length) {
            groups.push({
                key: `${scope}:${path}`,
                path: `${scope}/${path}/labl`,
                entries: labels.map((label) => {
                    const explicitLanguage = languageOf(label);
                    return {
                        language: explicitLanguage || effectiveLanguage,
                        text: String(label?.value ?? '').trim(),
                        explicitLanguage: !!explicitLanguage,
                    };
                }),
            });
        }

        const counts = new Map<string, number>();
        for (const child of children) {
            if (!child || typeof child !== 'object' || localName(child.name) === 'labl') continue;
            const name = localName(child.name) || 'node';
            const index = (counts.get(name) ?? 0) + 1;
            counts.set(name, index);
            visit(child, `${path}/${childIdentity(child, index)}`, effectiveLanguage);
        }
    };

    if (root && typeof root === 'object') {
        visit(root, localName(root.name) || 'root', '');
    }
    return groups;
};

const entriesByLanguage = (group: LabelGroup): Map<string, LabelEntry[]> => {
    const out = new Map<string, LabelEntry[]>();
    for (const entry of group.entries) {
        const key = entry.language.toLowerCase();
        const current = out.get(key) ?? [];
        current.push(entry);
        out.set(key, current);
    }
    return out;
};

export const changedLabelLanguages = (
    before: LabelGroup[],
    after: LabelGroup[],
    documentLanguages: string[],
): Map<string, Set<string>> => {
    const required = normalizeDocumentLanguages(documentLanguages);
    const canonical = new Map(required.map((language) => [language.toLowerCase(), language]));
    const beforeByKey = new Map(before.map((group) => [group.key, group]));
    const afterByKey = new Map(after.map((group) => [group.key, group]));
    const keys = new Set([...beforeByKey.keys(), ...afterByKey.keys()]);
    const changed = new Map<string, Set<string>>();

    for (const key of keys) {
        const oldEntries = beforeByKey.get(key)?.entries ?? [];
        const newEntries = afterByKey.get(key)?.entries ?? [];
        const oldByLang = new Map<string, string[]>();
        const newByLang = new Map<string, string[]>();
        for (const entry of oldEntries) {
            const lang = entry.language.toLowerCase();
            oldByLang.set(lang, [...(oldByLang.get(lang) ?? []), entry.text]);
        }
        for (const entry of newEntries) {
            const lang = entry.language.toLowerCase();
            newByLang.set(lang, [...(newByLang.get(lang) ?? []), entry.text]);
        }
        const languages = new Set([...oldByLang.keys(), ...newByLang.keys()]);
        for (const languageKey of languages) {
            const oldValue = JSON.stringify(oldByLang.get(languageKey) ?? []);
            const newValue = JSON.stringify(newByLang.get(languageKey) ?? []);
            if (oldValue === newValue) continue;
            const language = canonical.get(languageKey);
            if (!language) continue;
            const bucket = changed.get(key) ?? new Set<string>();
            bucket.add(language);
            changed.set(key, bucket);
        }
    }
    return changed;
};

export const validateLabelGroups = (
    groups: LabelGroup[],
    documentLanguages: string[],
): MultilingualLabelIssue[] => {
    const required = normalizeDocumentLanguages(documentLanguages);
    if (required.length < 2) return [];
    const issues: MultilingualLabelIssue[] = [];

    for (const group of groups) {
        const byLanguage = entriesByLanguage(group);
        for (const entry of group.entries) {
            if (!entry.explicitLanguage) {
                issues.push({
                    code: 'untagged-label',
                    path: group.path,
                    message: `${group.path}: every translated label must declare xml:lang.`,
                });
            }
        }
        for (const language of required) {
            const matches = byLanguage.get(language.toLowerCase()) ?? [];
            if (!matches.length) {
                issues.push({
                    code: 'missing-language',
                    path: group.path,
                    language,
                    message: `${group.path}: missing ${language} label.`,
                });
                continue;
            }
            if (matches.length > 1) {
                issues.push({
                    code: 'duplicate-language',
                    path: group.path,
                    language,
                    message: `${group.path}: more than one ${language} label.`,
                });
            }
            if (matches.some((entry) => !entry.text)) {
                issues.push({
                    code: 'empty-label',
                    path: group.path,
                    language,
                    message: `${group.path}: ${language} label is empty.`,
                });
            }
        }

        const observedOrder = group.entries.map((entry) => entry.language.toLowerCase());
        const requiredOrder = required.map((language) => language.toLowerCase());
        if (
            observedOrder.length === requiredOrder.length &&
            observedOrder.some((language, index) => language !== requiredOrder[index])
        ) {
            issues.push({
                code: 'language-order',
                path: group.path,
                message: `${group.path}: label order must be ${required.join(', ')}.`,
            });
        }
    }
    return issues;
};
