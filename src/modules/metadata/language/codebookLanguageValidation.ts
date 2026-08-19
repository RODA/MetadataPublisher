/** Runs multilingual label validation against the hydrated codebook session. */

import * as fs from 'fs';
import * as path from 'path';
import {
    getDocumentLanguageState,
    getDocumentLanguageProfile,
    getLoadedCodebook,
    getPendingLabelTranslationReviews,
    getVarFragmentOrder,
    getVarFragmentStoreDir,
    getVarXmlFragment,
    getVarXmlOverride,
} from '../codebook';
import { varFragFileName } from '../fragments/varFragmentStore';
import { parseXmlToTree } from '../mutations/codebookXmlTree';
import {
    collectLabelGroups,
    validateLabelGroups,
    type MultilingualLabelIssue,
} from './multilingualLabels';

export type CodebookLanguageValidationResult = {
    ok: boolean;
    issues: MultilingualLabelIssue[];
    pendingReviewKeys: string[];
    error?: string;
};

const readStoredFragment = async (variableName: string): Promise<string> => {
    const override = getVarXmlOverride(variableName);
    if (override?.xml) return override.xml;
    const cached = getVarXmlFragment(variableName);
    if (cached?.xml) return cached.xml;
    const dir = getVarFragmentStoreDir();
    if (!dir) return '';
    try {
        return await fs.promises.readFile(path.join(dir, varFragFileName(variableName)), 'utf8');
    } catch {
        return '';
    }
};

export const validateCurrentCodebookLanguages = async (): Promise<CodebookLanguageValidationResult> => {
    const profile = getDocumentLanguageProfile();
    if (profile && !profile.publicationEligible) {
        const details = profile.issues
            .filter((issue) => issue.severity === 'error')
            .slice(0, 12)
            .map((issue) => `- ${issue.message}`);
        return {
            ok: false,
            issues: [],
            pendingReviewKeys: [],
            error: `DDI language profile validation failed:\n${details.join('\n')}`,
        };
    }
    const languageState = getDocumentLanguageState();
    const languages = languageState.languages;
    if (languages.length < 2) {
        return { ok: true, issues: [], pendingReviewKeys: [] };
    }

    const groups = collectLabelGroups(getLoadedCodebook() as any, 'codebook');
    for (const variableName of getVarFragmentOrder()) {
        const xml = await readStoredFragment(variableName);
        if (!xml) continue;
        const root = parseXmlToTree(xml);
        if (root) groups.push(...collectLabelGroups(root, `variable:${variableName}`));
    }

    const issues = validateLabelGroups(groups, languages);
    const pendingReviewKeys = Array.from(getPendingLabelTranslationReviews().keys());
    if (!issues.length && !pendingReviewKeys.length) {
        return { ok: true, issues, pendingReviewKeys };
    }

    const details = issues.slice(0, 12).map((issue) => `- ${issue.message}`);
    if (issues.length > details.length) details.push(`- ${issues.length - details.length} more label issue(s).`);
    if (pendingReviewKeys.length) {
        details.push(`- ${pendingReviewKeys.length} translated label group(s) still need review in every language.`);
    }
    return {
        ok: false,
        issues,
        pendingReviewKeys,
        error: `Multilingual label validation failed:\n${details.join('\n')}`,
    };
};
