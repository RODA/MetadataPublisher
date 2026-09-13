/** Adapts the MetadataPublisher DDI tree to the host-neutral language-profile evidence. */

import type { LabelNode } from './multilingualLabels';
import {
    classifyDdiLanguageEvidence,
    type DdiLanguageEvidence,
    type DdiLanguageProfile,
    type DdiTranslationPolicy,
} from './ddiLanguageProfile';

const localName = (name: unknown): string => {
    const raw = String(name ?? '');
    const colon = raw.indexOf(':');
    return colon >= 0 ? raw.slice(colon + 1) : raw;
};

const attributesOf = (node: LabelNode): Record<string, unknown> => (
    node.attributes && typeof node.attributes === 'object'
        ? node.attributes
        : node.attrs && typeof node.attrs === 'object'
            ? node.attrs
            : {}
);

const languageDeclaration = (node: LabelNode): { present: boolean; value: string } => {
    for (const [name, value] of Object.entries(attributesOf(node))) {
        const normalized = String(name).toLowerCase();
        if (normalized === 'xml:lang' || normalized.endsWith('}lang') || normalized === 'xml-lang') {
            return { present: true, value: String(value ?? '').trim() };
        }
    }
    return { present: false, value: '' };
};

const attributeValue = (attributes: Record<string, unknown>, expected: string): unknown => {
    const key = Object.keys(attributes).find((name) => name.toLowerCase() === expected.toLowerCase());
    return key === undefined ? undefined : attributes[key];
};

const booleanAttribute = (attributes: Record<string, unknown>, name: string): boolean | undefined => {
    const value = attributeValue(attributes, name);
    if (value === undefined || value === null || String(value).trim() === '') return undefined;
    return /^(?:true|1)$/iu.test(String(value).trim());
};

const translationSourceLanguages = (attributes: Record<string, unknown>): string[] => (
    String(attributeValue(attributes, 'translationSourceLanguage') ?? '')
        .trim()
        .split(/\s+/u)
        .filter(Boolean)
);

const textOf = (node: LabelNode): string => (
    typeof node.value === 'string' || typeof node.value === 'number'
        ? String(node.value).replace(/\s+/gu, ' ').trim()
        : ''
);

const preserveElements = new Set([
    'IDNo', 'URI', 'algorithmSpecification', 'algorithmVersion', 'caseQnty',
    'catStat', 'catValu', 'collDate', 'fileName', 'fileQnty', 'grantNo',
    'location', 'prodDate', 'recPrCas', 'software', 'sumStat', 'timePrd',
    'varFormat', 'varQnty',
].map((item) => item.toLowerCase()));
const authoritativeElements = new Set([
    'AuthEnty', 'contact', 'dataCollector', 'depositr', 'distrbtr', 'fundAg',
    'geogCover', 'geogUnit', 'nation', 'othId', 'prodPlac', 'producer',
].map((item) => item.toLowerCase()));
const reviewedElements = new Set([
    'citReq', 'conditions', 'confDec', 'copyright', 'deposReq', 'disclaimer',
    'license', 'restrctn', 'specPerm',
].map((item) => item.toLowerCase()));
const controlledElements = new Set([
    'anlyUnit', 'anlysUnit', 'collMode', 'concept', 'dataKind', 'fileType',
    'geogCover', 'geogUnit', 'nation', 'resInstru', 'respUnit', 'sampProc',
    'timeMeth', 'topcClas',
].map((item) => item.toLowerCase()));

export const translationPolicyForDdiText = (element: string, path: string): DdiTranslationPolicy | null => {
    const lower = element.toLowerCase();
    if (preserveElements.has(lower)) return null;
    if (authoritativeElements.has(lower)) return 'authoritative-label';
    if (reviewedElements.has(lower)) return 'reviewed-translation';
    if (controlledElements.has(lower)) return 'translate-and-map';
    if (/citation\//iu.test(path) && lower === 'biblcit') return null;
    return 'translate';
};

export const scopeForDdiPath = (path: string): DdiLanguageEvidence['scope'] => {
    if (/^codebook\/docdscr(?:\/|$)/iu.test(path)) return 'document';
    if (/^codebook\/stdydscr(?:\/|$)/iu.test(path)) return 'study';
    if (/^codebook\/filedscr(?:\/|$)/iu.test(path)) return 'file';
    if (/^codebook\/datadscr(?:\/|$)/iu.test(path)) return 'variable';
    if (/^codebook\/othermat(?:\/|$)/iu.test(path)) return 'related-material';
    return 'technical';
};

/** DDI parTitl is the parallel-language form of titl, not a separate semantic field. */
export const translationGroupPathForDdiText = (element: string, path: string): string => (
    element.toLowerCase() === 'partitl'
        ? path.replace(/\/parTitl$/iu, '/titl')
        : path
);

const childText = (node: LabelNode, name: string): string => {
    const child = (Array.isArray(node.children) ? node.children : [])
        .find((candidate) => localName(candidate.name).toLowerCase() === name.toLowerCase());
    return child ? textOf(child) : '';
};

export const collectDdiLanguageEvidenceFromTree = (root: LabelNode): {
    declaredRootLanguage: string | null;
    evidence: DdiLanguageEvidence[];
} => {
    const evidence: DdiLanguageEvidence[] = [];
    const occurrences = new Map<string, number>();
    const rootDeclaration = languageDeclaration(root);
    const declaredRootLanguage = rootDeclaration.present && rootDeclaration.value
        ? rootDeclaration.value
        : null;

    const visit = (
        node: LabelNode,
        path: string,
        inheritedLanguage: string | null,
        inheritedAnchor: string | null,
        parent: LabelNode | null,
    ) => {
        const element = localName(node.name);
        const declaration = languageDeclaration(node);
        const effectiveLanguage = declaration.present
            ? (declaration.value || null)
            : inheritedLanguage;
        const attrs = attributesOf(node);
        const id = String(attrs.ID ?? attrs.id ?? '').trim();
        const name = String(attrs.name ?? '').trim();
        const anchor = id || (element.toLowerCase() === 'var' && name ? `var:${name}` : inheritedAnchor);
        const text = textOf(node);
        const policy = text ? translationPolicyForDdiText(element, path) : null;
        if (text && policy) {
            const parentName = localName(parent?.name).toLowerCase();
            const discriminator = element.toLowerCase() === 'labl' && parentName === 'catgry' && parent
                ? `category=${childText(parent, 'catValu')}`
                : '';
            const groupPath = translationGroupPathForDdiText(element, path);
            const base = [groupPath, anchor ?? '', discriminator].join('|');
            const occurrenceKey = `${base}|${effectiveLanguage ?? ''}`;
            const occurrence = (occurrences.get(occurrenceKey) ?? 0) + 1;
            occurrences.set(occurrenceKey, occurrence);
            evidence.push({
                groupKey: `${base}|${occurrence}`,
                path,
                scope: scopeForDdiPath(path),
                language: effectiveLanguage,
                text,
                policy,
                explicitLanguage: declaration.present && !!declaration.value,
                likelyLocalizedFragment: element.toLowerCase() === 'labl' && parentName === 'catgry',
                isTranslated: booleanAttribute(attrs, 'isTranslated'),
                isTranslatable: booleanAttribute(attrs, 'isTranslatable'),
                translationSourceLanguages: translationSourceLanguages(attrs),
                translationDate: String(attributeValue(attrs, 'translationDate') ?? '').trim() || null,
            });
        }
        for (const child of Array.isArray(node.children) ? node.children : []) {
            visit(child, `${path}/${localName(child.name)}`, effectiveLanguage, anchor, node);
        }
    };

    visit(root, localName(root.name) || 'codeBook', null, null, null);
    return { declaredRootLanguage, evidence };
};

export const classifyDdiLanguageProfileFromTree = (root: LabelNode): DdiLanguageProfile => {
    const collected = collectDdiLanguageEvidenceFromTree(root);
    return classifyDdiLanguageEvidence(collected.evidence, {
        declaredRootLanguage: collected.declaredRootLanguage,
    });
};
