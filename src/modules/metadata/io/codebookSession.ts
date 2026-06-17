import * as fs from 'fs';
import * as path from 'path';
import type { JsonValue } from '../dditree.types';
import { serializeJsonNodeToXml } from './exportPipeline';
import { makeShadowPathForSource } from './codebookPaths';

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
    invalidateForeignDataDscrCache: (sourcePath?: string) => void;
    clearVarXmlOverrides: () => void;
    clearVarXmlFragments: () => void;
    clearVarFragmentStore: () => void;
    setShadowXmlPath: (path: string | null) => void;
    setVarFragmentStoreDir: (dir: string | null) => void;
    setVarFragmentOrder: (order: string[]) => void;
}): Promise<{ shadowPath: string; fragDir: string; shadowReady: boolean }> => {
    opts.setLoadedCodebook(opts.codebook);
    opts.setLoadedCodebookSourcePath(opts.effectiveLoadPath);
    opts.setLoadedCodebookExportHintPath(opts.stableSourcePath);
    opts.setLoadedCodebookSavePath(opts.isXmlInput ? opts.stableSourcePath : null);
    opts.setCodebookDirty(false);
    opts.setDataDscrTouched(false);
    opts.invalidateForeignDataDscrCache(opts.effectiveLoadPath);

    opts.clearVarXmlOverrides();
    opts.clearVarXmlFragments();
    opts.clearVarFragmentStore();

    const shadowPath = makeShadowPathForSource(opts.userDataDir, opts.effectiveLoadPath);
    opts.setShadowXmlPath(shadowPath);
    const fragDir = `${shadowPath}.vars`;
    opts.setVarFragmentStoreDir(fragDir);
    opts.setVarFragmentOrder([]);

    try {
        await fs.promises.rm(fragDir, { recursive: true, force: true });
        await fs.promises.mkdir(fragDir, { recursive: true });
    } catch {}

    try {
        await fs.promises.mkdir(path.dirname(shadowPath), { recursive: true });
        if (opts.isXmlInput) {
            await fs.promises.copyFile(opts.effectiveLoadPath, shadowPath);
        } else {
            const xml = serializeJsonNodeToXml(opts.codebook, 0);
            await fs.promises.writeFile(shadowPath, xml, 'utf8');
        }
        return { shadowPath, fragDir, shadowReady: true };
    } catch {
        opts.setShadowXmlPath(null);
        return { shadowPath, fragDir, shadowReady: false };
    }
};

export const commitNewCodebookSession = (opts: {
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
}) => {
    opts.setLoadedCodebook({ name: 'codeBook', children: [] } as JsonValue);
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
};
