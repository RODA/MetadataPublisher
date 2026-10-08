/** Creates and clears temporary resources owned by the current codebook session. */

import * as fs from 'fs';
import * as path from 'path';
import type { JsonValue } from '../dditree.types';
import { serializeJsonNodeToXml } from './exportPipeline';
import { makeShadowPathForSource } from './codebookPaths';
import type { DdiLanguageProfile } from '../language/ddiLanguageProfile';

export const commitLoadedCodebookSession = async (opts: {
    codebook: JsonValue;
    effectiveLoadPath: string;
    stableSourcePath: string;
    isXmlInput: boolean;
    userDataDir: string;
    setLoadedCodebook: (book: JsonValue | null) => void;
    setLoadedCodebookSourcePath: (path: string | null) => void;
    setLoadedCodebookExportHintPath: (path: string | null) => void;
    setLoadedCodebookSavePath: (path: string | null) => void;
    setCodebookDirty: (dirty: boolean) => void;
    setDataDscrTouched: (touched: boolean) => void;
    setVarXmlIndex: (index: null) => void;
    clearVarXmlOverrides: () => void;
    clearVarXmlFragments: () => void;
    clearVarFragmentStore: () => void;
    setShadowXmlPath: (path: string | null) => void;
    setVarFragmentStoreDir: (dir: string | null) => void;
    setVarFragmentOrder: (order: string[]) => void;
    setDocumentLanguages?: (languages: string[]) => void;
    documentLanguages?: string[];
    setDocumentLanguageProfile?: (profile: DdiLanguageProfile | null) => void;
    languageProfile?: DdiLanguageProfile | null;
    beforePublish?: () => void;
}): Promise<{ ok: true; shadowPath: string; fragDir: string } | { ok: false; error: string }> => {
    const shadowPath = makeShadowPathForSource(opts.userDataDir, opts.effectiveLoadPath);
    const fragDir = `${shadowPath}.vars`;

    const cleanAbandonedResources = async () => {
        try { await fs.promises.rm(fragDir, { recursive: true, force: true }); } catch {}
        try { await fs.promises.unlink(shadowPath); } catch {}
    };

    try {
        await fs.promises.rm(fragDir, { recursive: true, force: true });
        await fs.promises.mkdir(fragDir, { recursive: true });
    } catch (error) {
        await cleanAbandonedResources();
        return {
            ok: false,
            error: `fragment-store-setup-failed: ${error instanceof Error ? error.message : String(error)}`,
        };
    }

    try {
        await fs.promises.mkdir(path.dirname(shadowPath), { recursive: true });
        if (opts.isXmlInput) {
            await fs.promises.copyFile(opts.effectiveLoadPath, shadowPath);
        } else {
            const xml = serializeJsonNodeToXml(opts.codebook, 0);
            await fs.promises.writeFile(shadowPath, xml, 'utf8');
        }
    } catch (error) {
        await cleanAbandonedResources();
        return {
            ok: false,
            error: `shadow-setup-failed: ${error instanceof Error ? error.message : String(error)}`,
        };
    }

    opts.beforePublish?.();
    // An old index contains offsets into a different file. Remove it before
    // publishing the new source, including during the delayed indexing window.
    opts.setVarXmlIndex(null);
    opts.setLoadedCodebook(opts.codebook);
    opts.setLoadedCodebookSourcePath(opts.effectiveLoadPath);
    opts.setLoadedCodebookExportHintPath(opts.stableSourcePath);
    opts.setLoadedCodebookSavePath(opts.isXmlInput ? opts.stableSourcePath : null);
    opts.setCodebookDirty(false);
    opts.setDataDscrTouched(false);
    opts.clearVarXmlOverrides();
    opts.clearVarXmlFragments();
    opts.clearVarFragmentStore();

    opts.setShadowXmlPath(shadowPath);
    opts.setVarFragmentStoreDir(fragDir);
    opts.setVarFragmentOrder([]);
    if (opts.setDocumentLanguageProfile) {
        opts.setDocumentLanguageProfile(opts.languageProfile ?? null);
    } else {
        opts.setDocumentLanguages?.(opts.documentLanguages ?? []);
    }

    return { ok: true, shadowPath, fragDir };
};

type ResetCodebookSessionOptions = {
    setLoadedCodebook: (book: JsonValue | null) => void;
    setLoadedCodebookSourcePath: (path: string | null) => void;
    setLoadedCodebookExportHintPath: (path: string | null) => void;
    setLoadedCodebookSavePath: (path: string | null) => void;
    setLoadedCodebookImportSource: (source: 'unknown') => void;
    setCodebookDirty: (dirty: boolean) => void;
    setDataDscrTouched: (touched: boolean) => void;
    clearVarXmlOverrides: () => void;
    clearVarXmlFragments: () => void;
    clearVarFragmentStore: () => void;
    setShadowXmlPath: (path: string | null) => void;
    setVarXmlIndex: (index: null) => void;
    setDocumentLanguages?: (languages: string[]) => void;
    setDocumentLanguageProfile?: (profile: DdiLanguageProfile | null) => void;
};

export const resetCodebookSession = (opts: ResetCodebookSessionOptions, book: JsonValue | null) => {
    opts.setLoadedCodebook(book);
    opts.setLoadedCodebookSourcePath(null);
    opts.setLoadedCodebookExportHintPath(null);
    opts.setLoadedCodebookSavePath(null);
    opts.setLoadedCodebookImportSource('unknown');
    opts.setCodebookDirty(false);
    opts.setDataDscrTouched(false);

    opts.clearVarXmlOverrides();
    opts.clearVarXmlFragments();
    opts.clearVarFragmentStore();
    opts.setShadowXmlPath(null);
    opts.setVarXmlIndex(null);
    if (opts.setDocumentLanguageProfile) opts.setDocumentLanguageProfile(null);
    else opts.setDocumentLanguages?.([]);
};

export const commitNewCodebookSession = (opts: ResetCodebookSessionOptions) => {
    resetCodebookSession(opts, { name: 'codeBook', children: [] } as JsonValue);
};
