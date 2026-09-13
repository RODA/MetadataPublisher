/** Classifies DDI language evidence without depending on Electron, the DOM, or R. */

export const DDI_LANGUAGE_PROFILE_VERSION = 'ddi-language-profile' as const;

export type DdiLanguageClassification =
    | 'monolingual'
    | 'monolingual-with-localized-fragments'
    | 'partially-multilingual'
    | 'multilingual'
    | 'language-ambiguous'
    | 'language-invalid';

export type DdiTranslationPolicy =
    | 'translate'
    | 'translate-and-map'
    | 'authoritative-label'
    | 'reviewed-translation';

export type DdiLanguageEvidence = {
    groupKey: string;
    path: string;
    scope: 'document' | 'study' | 'file' | 'variable' | 'related-material' | 'technical';
    language: string | null;
    text: string;
    policy: DdiTranslationPolicy;
    explicitLanguage?: boolean;
    likelyLocalizedFragment?: boolean;
    isTranslated?: boolean;
    isTranslatable?: boolean;
    translationSourceLanguages?: string[];
    translationDate?: string | null;
};

export type DdiLanguageProfileIssue = {
    severity: 'information' | 'warning' | 'error';
    code:
        | 'invalid-language-tag'
        | 'duplicate-language'
        | 'missing-language'
        | 'untagged-content'
        | 'localized-language-fragment'
        | 'partial-language'
        | 'ambiguous-secondary-language';
    message: string;
    language?: string;
    path?: string;
    groupKey?: string;
};

export type DdiLanguageProfile = {
    profileVersion: typeof DDI_LANGUAGE_PROFILE_VERSION;
    classification: DdiLanguageClassification;
    declaredRootLanguage: string | null;
    primaryLanguage: {
        code: string;
        source: 'curator-declared' | 'root-declared' | 'content-inferred';
        confidence: 'high' | 'medium' | 'low';
    } | null;
    observedLanguages: Array<{ code: string; valueCount: number; groupCount: number }>;
    selectableDocumentLanguages: string[];
    localizedFragmentLanguages: string[];
    partialDocumentLanguages: string[];
    ambiguousLanguages: string[];
    translationGroups: {
        total: number;
        parallel: number;
        ambiguous: number;
    };
    translationProvenance: {
        explicitTranslatedValues: number;
        translatedLanguages: string[];
        sourceLanguages: string[];
        datedValues: number;
    };
    issues: DdiLanguageProfileIssue[];
    requiresReview: boolean;
    publicationEligible: boolean;
};

export type DdiLanguageProfileOptions = {
    declaredRootLanguage?: string | null;
    primaryLanguage?: string | null;
    notApplicableGroupKeys?: Readonly<Record<string, readonly string[]>>;
};

const structurallyValidLanguageTag = (value: string): boolean => (
    /^(?:[a-z]{2,8}(?:-[a-z0-9]{1,8})*|x(?:-[a-z0-9]{1,8})+)$/iu.test(value)
);

export const normalizeLanguageTag = (value: unknown): string => String(value ?? '').trim().toLowerCase();

const unique = (values: Iterable<string>): string[] => Array.from(new Set(values));

export const classifyDdiLanguageEvidence = (
    evidence: readonly DdiLanguageEvidence[],
    options: DdiLanguageProfileOptions = {},
): DdiLanguageProfile => {
    const issues: DdiLanguageProfileIssue[] = [];
    const declaredRootLanguage = normalizeLanguageTag(options.declaredRootLanguage) || null;
    const normalizedEvidence = evidence.map((item) => ({
        ...item,
        language: normalizeLanguageTag(item.language) || null,
        text: String(item.text ?? '').trim(),
        translationSourceLanguages: unique(
            (item.translationSourceLanguages ?? [])
                .map(normalizeLanguageTag)
                .filter(Boolean),
        ),
        translationDate: String(item.translationDate ?? '').trim() || null,
    }));

    for (const item of normalizedEvidence) {
        if (item.language && !structurallyValidLanguageTag(item.language)) {
            issues.push({
                severity: 'error',
                code: 'invalid-language-tag',
                language: item.language,
                path: item.path,
                groupKey: item.groupKey,
                message: `${item.path}: invalid language tag ${item.language}.`,
            });
        }
        if (!item.language) {
            issues.push({
                severity: 'warning',
                code: 'untagged-content',
                path: item.path,
                groupKey: item.groupKey,
                message: `${item.path}: language-bearing content has no effective language.`,
            });
        }
        for (const sourceLanguage of item.translationSourceLanguages) {
            if (structurallyValidLanguageTag(sourceLanguage)) continue;
            issues.push({
                severity: 'error',
                code: 'invalid-language-tag',
                language: sourceLanguage,
                path: item.path,
                groupKey: item.groupKey,
                message: `${item.path}: invalid translation source language tag ${sourceLanguage}.`,
            });
        }
    }
    if (declaredRootLanguage && !structurallyValidLanguageTag(declaredRootLanguage)) {
        issues.push({
            severity: 'error',
            code: 'invalid-language-tag',
            language: declaredRootLanguage,
            message: `codeBook: invalid root language tag ${declaredRootLanguage}.`,
        });
    }

    const groups = new Map<string, typeof normalizedEvidence>();
    for (const item of normalizedEvidence) {
        const members = groups.get(item.groupKey) ?? [];
        members.push(item);
        groups.set(item.groupKey, members);
    }

    for (const [groupKey, members] of groups) {
        const byLanguage = new Map<string, number>();
        for (const member of members) {
            if (!member.language) continue;
            byLanguage.set(member.language, (byLanguage.get(member.language) ?? 0) + 1);
        }
        for (const [language, count] of byLanguage) {
            if (count < 2) continue;
            issues.push({
                severity: 'error',
                code: 'duplicate-language',
                language,
                path: members[0]?.path,
                groupKey,
                message: `${members[0]?.path ?? groupKey}: more than one ${language} value in one translation group.`,
            });
        }
    }

    const languageEvidence = new Map<string, typeof normalizedEvidence>();
    for (const item of normalizedEvidence) {
        if (!item.language) continue;
        const members = languageEvidence.get(item.language) ?? [];
        members.push(item);
        languageEvidence.set(item.language, members);
    }
    if (declaredRootLanguage && !languageEvidence.has(declaredRootLanguage)) {
        languageEvidence.set(declaredRootLanguage, []);
    }

    const observedLanguages = [...languageEvidence.entries()].map(([code, members]) => ({
        code,
        valueCount: members.length,
        groupCount: new Set(members.map((item) => item.groupKey)).size,
    }));

    let primaryLanguage: DdiLanguageProfile['primaryLanguage'] = null;
    const requestedPrimary = normalizeLanguageTag(options.primaryLanguage);
    const translationSourceCounts = new Map<string, number>();
    for (const item of normalizedEvidence) {
        if (item.isTranslated !== true) continue;
        for (const sourceLanguage of item.translationSourceLanguages) {
            if (!languageEvidence.has(sourceLanguage)) continue;
            translationSourceCounts.set(
                sourceLanguage,
                (translationSourceCounts.get(sourceLanguage) ?? 0) + 1,
            );
        }
    }
    const rankedTranslationSources = [...translationSourceCounts.entries()].sort(
        (left, right) => right[1] - left[1] || left[0].localeCompare(right[0]),
    );
    if (requestedPrimary) {
        primaryLanguage = { code: requestedPrimary, source: 'curator-declared', confidence: 'high' };
    } else if (declaredRootLanguage) {
        primaryLanguage = { code: declaredRootLanguage, source: 'root-declared', confidence: 'high' };
    } else if (
        rankedTranslationSources[0]
        && rankedTranslationSources[0][1] > (rankedTranslationSources[1]?.[1] ?? 0)
    ) {
        primaryLanguage = {
            code: rankedTranslationSources[0][0],
            source: 'content-inferred',
            confidence: 'high',
        };
    } else if (observedLanguages.length === 1 && observedLanguages[0]) {
        primaryLanguage = { code: observedLanguages[0].code, source: 'content-inferred', confidence: 'high' };
    } else if (observedLanguages.length > 1 && observedLanguages[0]) {
        const ranked = [...observedLanguages].sort((left, right) => {
            const leftScopes = new Set((languageEvidence.get(left.code) ?? []).map((item) => item.scope)).size;
            const rightScopes = new Set((languageEvidence.get(right.code) ?? []).map((item) => item.scope)).size;
            return rightScopes - leftScopes || right.groupCount - left.groupCount
                || observedLanguages.indexOf(left) - observedLanguages.indexOf(right);
        });
        const first = ranked[0]!;
        const second = ranked[1];
        const firstScopes = new Set((languageEvidence.get(first.code) ?? []).map((item) => item.scope)).size;
        const secondScopes = second
            ? new Set((languageEvidence.get(second.code) ?? []).map((item) => item.scope)).size
            : 0;
        if (firstScopes > secondScopes || first.groupCount > (second?.groupCount ?? 0)) {
            primaryLanguage = { code: first.code, source: 'content-inferred', confidence: 'medium' };
        } else {
            // Complete parallel editions can legitimately omit a root language.
            // XML order is the deterministic default when their scope and coverage match.
            primaryLanguage = { code: first.code, source: 'content-inferred', confidence: 'low' };
        }
    }

    const localizedFragmentLanguages: string[] = [];
    const partialDocumentLanguages: string[] = [];
    const ambiguousLanguages: string[] = [];
    const selectableDocumentLanguages: string[] = primaryLanguage ? [primaryLanguage.code] : [];
    let parallelGroupCount = 0;

    if (primaryLanguage) {
        const primaryCode = primaryLanguage.code;
        const requiredGroups = [...groups.entries()].filter(([, members]) => members.some(
            (member) => member.language === primaryCode && member.policy !== 'authoritative-label',
        ));
        for (const language of observedLanguages.map((item) => item.code)) {
            if (language === primaryCode) continue;
            const languageMembers = languageEvidence.get(language) ?? [];
            const parallelGroups = [...groups.values()].filter((members) => (
                members.some((member) => member.language === primaryCode)
                && members.some((member) => member.language === language)
            ));
            parallelGroupCount += parallelGroups.length;
            const notApplicable = new Set(
                options.notApplicableGroupKeys?.[language]?.map((key) => String(key)) ?? [],
            );
            const missing = requiredGroups.filter(([groupKey, members]) => (
                !notApplicable.has(groupKey)
                && !members.some((member) => member.language === language)
            ));

            if (parallelGroups.length && !missing.length) {
                selectableDocumentLanguages.push(language);
                continue;
            }
            if (parallelGroups.length) {
                partialDocumentLanguages.push(language);
                issues.push({
                    severity: 'warning',
                    code: 'partial-language',
                    language,
                    message: `${language} has ${parallelGroups.length} parallel group(s) but is missing ${missing.length} required group(s).`,
                });
                for (const [groupKey, members] of missing.slice(0, 25)) {
                    issues.push({
                        severity: 'warning',
                        code: 'missing-language',
                        language,
                        path: members[0]?.path,
                        groupKey,
                        message: `${members[0]?.path ?? groupKey}: missing ${language} value.`,
                    });
                }
                continue;
            }

            const localized = languageMembers.length > 0 && languageMembers.every((member) => (
                member.policy === 'authoritative-label' || member.likelyLocalizedFragment === true
            ));
            if (localized) {
                localizedFragmentLanguages.push(language);
                issues.push({
                    severity: 'information',
                    code: 'localized-language-fragment',
                    language,
                    message: `${language} occurs only in localized or authoritative values.`,
                });
            } else {
                ambiguousLanguages.push(language);
                issues.push({
                    severity: 'warning',
                    code: 'ambiguous-secondary-language',
                    language,
                    message: `${language} occurs outside a parallel translation group and needs curator review.`,
                });
            }
        }
    }

    const hasErrors = issues.some((issue) => issue.severity === 'error');
    let classification: DdiLanguageClassification;
    if (hasErrors) classification = 'language-invalid';
    else if (!primaryLanguage || ambiguousLanguages.length) classification = 'language-ambiguous';
    else if (selectableDocumentLanguages.length >= 2) classification = 'multilingual';
    else if (partialDocumentLanguages.length) classification = 'partially-multilingual';
    else if (localizedFragmentLanguages.length) classification = 'monolingual-with-localized-fragments';
    else classification = 'monolingual';

    return {
        profileVersion: DDI_LANGUAGE_PROFILE_VERSION,
        classification,
        declaredRootLanguage,
        primaryLanguage,
        observedLanguages,
        selectableDocumentLanguages: unique(selectableDocumentLanguages),
        localizedFragmentLanguages: unique(localizedFragmentLanguages),
        partialDocumentLanguages: unique(partialDocumentLanguages),
        ambiguousLanguages: unique(ambiguousLanguages),
        translationGroups: {
            total: groups.size,
            parallel: parallelGroupCount,
            ambiguous: ambiguousLanguages.length,
        },
        translationProvenance: {
            explicitTranslatedValues: normalizedEvidence.filter((item) => item.isTranslated === true).length,
            translatedLanguages: unique(normalizedEvidence
                .filter((item) => item.isTranslated === true && item.language)
                .map((item) => item.language!)),
            sourceLanguages: unique(normalizedEvidence
                .filter((item) => item.isTranslated === true)
                .flatMap((item) => item.translationSourceLanguages)),
            datedValues: normalizedEvidence.filter((item) => (
                item.isTranslated === true && !!item.translationDate
            )).length,
        },
        issues,
        requiresReview: classification === 'language-ambiguous' || classification === 'partially-multilingual',
        publicationEligible: !hasErrors,
    };
};
