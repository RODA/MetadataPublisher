/** Creates and clears temporary resources owned by the current codebook session. */

import * as fs from 'fs';
import * as path from 'path';
import type { JsonValue } from '../dditree.types';
import { serializeJsonNodeToXml } from './exportPipeline';
import { makeShadowPathForSource } from './codebookPaths';
import type { DdiLanguageProfile } from '../language/ddiLanguageProfile';
import { codebookStore } from '../core/codebook.store';

export const commitLoadedCodebookSession = async (opts: {
    codebook: JsonValue;
    effectiveLoadPath: string;
    stableSourcePath: string;
    isXmlInput: boolean;
    userDataDir: string;
    setLoadedCodebook: (book: JsonValue | null) => void;
    setLoadedCodebookSourcePath: (path: string | null) => void;
    setLoadedCodebookRecoveryPath?: (path: string | null) => void;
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
    beforePublish?: () => void | Promise<void>;
}): Promise<{ ok: true; shadowPath: string; fragDir: string; sourcePath: string } | { ok: false; error: string }> => {
    const shadowPath = makeShadowPathForSource(opts.userDataDir, opts.effectiveLoadPath);
    const fragDir = `${shadowPath}.vars`;
    const sourcePath = opts.isXmlInput ? `${shadowPath}.source.xml` : opts.effectiveLoadPath;

    const cleanAbandonedResources = async () => {
        try { await fs.promises.rm(fragDir, { recursive: true, force: true }); } catch {}
        try { await fs.promises.unlink(shadowPath); } catch {}
        if (opts.isXmlInput) { try { await fs.promises.unlink(sourcePath); } catch {} }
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
            // Byte offsets belong to this immutable snapshot. Save may overwrite
            // the user's selected path while shadow rebuilding continues.
            await fs.promises.copyFile(opts.effectiveLoadPath, sourcePath);
            await fs.promises.copyFile(sourcePath, shadowPath);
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

    try {
        const publish = codebookStore.prepareBatch(() => {
            // An old index contains offsets into a different file. Remove it before
            // publishing the new source, including during the delayed indexing window.
            opts.setVarXmlIndex(null);
            opts.setLoadedCodebook(opts.codebook);
            opts.setLoadedCodebookSourcePath(sourcePath);
            opts.setLoadedCodebookRecoveryPath?.(sourcePath);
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

        });
        await opts.beforePublish?.();
        publish();
        return { ok: true, shadowPath, fragDir, sourcePath };
    } catch (error) {
        await cleanAbandonedResources();
        return { ok: false, error: `session-publication-failed: ${error instanceof Error ? error.message : String(error)}` };
    }
};

type ResetCodebookSessionOptions = {
    setLoadedCodebook: (book: JsonValue | null) => void;
    setLoadedCodebookSourcePath: (path: string | null) => void;
    setLoadedCodebookRecoveryPath?: (path: string | null) => void;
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

export const prepareCodebookSessionReset = (opts: ResetCodebookSessionOptions, book: JsonValue | null) => {
    return codebookStore.prepareBatch(() => {
        opts.setLoadedCodebook(book);
        opts.setLoadedCodebookSourcePath(null);
        opts.setLoadedCodebookRecoveryPath?.(null);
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
    });
};

export const resetCodebookSession = (opts: ResetCodebookSessionOptions, book: JsonValue | null) => {
    prepareCodebookSessionReset(opts, book)();
};

export const commitNewCodebookSession = (opts: ResetCodebookSessionOptions) => {
    resetCodebookSession(opts, { name: 'codeBook', children: [] } as JsonValue);
};
