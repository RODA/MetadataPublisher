/** Writes codebook XML to desktop paths or host-neutral storage destinations. */

import * as path from 'path';
import type { FileStorage } from '../../storage/fileStorage.types';
import { validateCurrentCodebookLanguages } from '../language/codebookLanguageValidation';

type LanguageValidator = () => Promise<{ ok: boolean; error?: string }>;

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

type SavePreparation = {
    ensureXmlIndexReady?: () => Promise<void>;
    getLoadedCodebook: () => unknown;
    getSourcePath: () => string | null;
    hasXmlIndex: () => boolean;
    ensureVarFragmentStoreComplete: (opts?: {
        onProgress?: (done: number, total: number) => void;
    }) => Promise<{ ok: boolean; error?: string }>;
    onFragmentProgress?: (done: number, total: number) => void;
    noCodebookMessage: string;
    validateLanguages?: LanguageValidator;
};

const prepareDdiXmlSave = async (
    opts: SavePreparation
): Promise<{ ok: true } | { ok: false; error: string }> => {
    if (!opts.getLoadedCodebook()) {
        return {
            ok: false,
            error: opts.noCodebookMessage,
        };
    }

    try {
        await opts.ensureXmlIndexReady?.();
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

    const validation = await (opts.validateLanguages ?? validateCurrentCodebookLanguages)();
    if (!validation.ok) {
        return { ok: false, error: validation.error || 'multilingual-label-validation-failed' };
    }

    return { ok: true };
};

export const saveDdiXmlDocument = async (opts: SavePreparation & {
    filePath: string;
    exportDdiXmlToPath: (filePath: string) => Promise<{ ok: boolean; error?: string }>;
    completeExport?: () => Promise<void>;
    recordExport?: (filePath: string) => Promise<void>;
    setLoadedCodebookSavePath: (filePath: string) => void;
    setCodebookDirty: (dirty: boolean) => void;
}): Promise<{ ok: true } | { ok: false; error: string }> => {
    const prepared = await prepareDdiXmlSave(opts);
    if (!prepared.ok) return prepared;

    const exported = await opts.exportDdiXmlToPath(opts.filePath);

    if (!exported.ok) {
        return {
            ok: false,
            error: typeof exported.error === 'string' ? exported.error : 'export-failed',
        };
    }

    // Browser file handles and configured HTTP hosts acknowledge asynchronously.
    // Keep the action/renderer boundary held until the destination accepts data.
    try {
        await opts.completeExport?.();
        await opts.recordExport?.(opts.filePath);
    }
    catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    opts.setLoadedCodebookSavePath(opts.filePath);
    opts.setCodebookDirty(false);

    return { ok: true };
};

export const saveDdiXmlDocumentToStorage = async (opts: SavePreparation & {
    suggestedName: string;
    storage: FileStorage;
    storageHandle?: unknown;
    exportDdiXmlText: () => Promise<{ ok: true; xml: string } | { ok: false; error?: string }>;
    exportDdiXmlStream?: () => Promise<{
        ok: true;
        stream: ReadableStream<BlobPart>;
    } | { ok: false; error?: string }>;
    setCodebookDirty: (dirty: boolean) => void;
}): Promise<{ ok: true; handle?: unknown } | { ok: false; canceled?: boolean; error: string }> => {
    const prepared = await prepareDdiXmlSave(opts);
    if (!prepared.ok) return prepared;

    const exported = opts.exportDdiXmlStream
        ? await opts.exportDdiXmlStream()
        : await opts.exportDdiXmlText();

    if (!exported.ok) {
        return {
            ok: false,
            error: typeof exported.error === 'string' ? exported.error : 'export-failed',
        };
    }

    const saveOptions = {
        suggestedName: opts.suggestedName,
        mimeType: 'text/xml;charset=utf-8',
        description: 'DDI XML',
        accept: {
            'text/xml': ['.xml'],
            'application/xml': ['.xml'],
        },
        handle: opts.storageHandle,
    };

    const saved = 'stream' in exported
        ? await opts.storage.saveStreamFile({
            ...saveOptions,
            stream: exported.stream,
        })
        : await opts.storage.saveTextFile({
            ...saveOptions,
            text: exported.xml,
        });

    if (!saved.ok) {
        return saved;
    }

    opts.setCodebookDirty(false);

    return {
        ok: true,
        handle: saved.handle,
    };
};
