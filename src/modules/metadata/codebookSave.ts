import * as path from 'path';

export const prepareXmlFragmentsForExport = async (opts: {
    sourcePath: string | null;
    hasXmlIndex: boolean;
    ensureVarFragmentStoreComplete: (opts?: {
        onProgress?: (done: number, total: number) => void;
    }) => Promise<{ ok: boolean; error?: string }>;
    onProgress?: (done: number, total: number) => void;
}): Promise<{ ok: true } | { ok: false; error: string }> => {
    const srcExt = path.extname(opts.sourcePath || '').toLowerCase();
    const requireFragments = !!opts.sourcePath && srcExt === '.xml' && opts.hasXmlIndex;

    if (!requireFragments) {
        return { ok: true };
    }

    const prep = await opts.ensureVarFragmentStoreComplete({
        onProgress: opts.onProgress,
    });

    if (!prep.ok) {
        return {
            ok: false,
            error: typeof prep.error === 'string' ? prep.error : 'fragment-store-not-ready',
        };
    }

    return { ok: true };
};

export const saveDdiXmlDocument = async (opts: {
    filePath: string;
    getLoadedCodebook: () => unknown;
    getSourcePath: () => string | null;
    hasXmlIndex: () => boolean;
    ensureVarFragmentStoreComplete: (opts?: {
        onProgress?: (done: number, total: number) => void;
    }) => Promise<{ ok: boolean; error?: string }>;
    onFragmentProgress?: (done: number, total: number) => void;
    exportDdiXmlToPath: (filePath: string) => Promise<{ ok: boolean; error?: string }>;
    setLoadedCodebookSavePath: (filePath: string) => void;
    setCodebookDirty: (dirty: boolean) => void;
    noCodebookMessage: string;
}): Promise<{ ok: true } | { ok: false; error: string }> => {
    if (!opts.getLoadedCodebook()) {
        return {
            ok: false,
            error: opts.noCodebookMessage,
        };
    }

    try {
        const prep = await prepareXmlFragmentsForExport({
            sourcePath: opts.getSourcePath(),
            hasXmlIndex: opts.hasXmlIndex(),
            ensureVarFragmentStoreComplete: opts.ensureVarFragmentStoreComplete,
            onProgress: opts.onFragmentProgress,
        });

        if (!prep.ok) {
            return prep;
        }
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
            ok: false,
            error: `fragment-hydration-failed: ${msg}`,
        };
    }

    const exported = await opts.exportDdiXmlToPath(opts.filePath);

    if (!exported.ok) {
        return {
            ok: false,
            error: typeof exported.error === 'string' ? exported.error : 'export-failed',
        };
    }

    opts.setLoadedCodebookSavePath(opts.filePath);
    opts.setCodebookDirty(false);

    return { ok: true };
};
