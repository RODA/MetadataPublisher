/** Orchestrates fragment hydration, validation, projection, compilation, and PDF writing. */

import * as fs from 'fs';
import * as path from 'path';
import {
    getLoadedCodebook,
    getVarFragmentOrder,
    getVarFragmentStoreDir,
    getVarXmlFragment,
    getVarXmlOverride,
} from '../codebook';
import { varFragFileName } from '../fragments/varFragmentStore';
import { prepareXmlFragmentsForExport } from '../io/codebookSave';
import { validateCurrentCodebookLanguages } from '../language/codebookLanguageValidation';
import { compileCodebookPdf, writePdfBytesAtomic } from './codebookPdfExport';
import type {
    CodebookPdfFrequencyTableStyle,
    CodebookPdfModel,
    CodebookPdfTranslator,
} from './codebookPdfModel';
import {
    projectCodebookPdfModel,
    type CodebookPdfVariableSource,
} from './codebookPdfProjection';
import { resolveCodebookPdfResources } from './codebookPdfResources';

export type ReadPdfVariableSourcesResult =
    | { ok: true; sources: CodebookPdfVariableSource[] }
    | { ok: false; error: string };

export type ReadPdfVariableSemanticTypes = (
    names: string[],
) => Promise<Record<string, unknown>>;

export const readCurrentPdfVariableSources = async (): Promise<ReadPdfVariableSourcesResult> => {
    const order = Array.from(new Set(getVarFragmentOrder().map((name) => String(name || '')).filter(Boolean)));
    const storeDir = getVarFragmentStoreDir();
    const sources: CodebookPdfVariableSource[] = [];
    for (const name of order) {
        const override = getVarXmlOverride(name);
        const cached = getVarXmlFragment(name);
        let xml = String(override?.xml || cached?.xml || '');
        if (!xml && storeDir) {
            try {
                xml = await fs.promises.readFile(path.join(storeDir, varFragFileName(name)), 'utf8');
            } catch {}
        }
        if (!xml) return { ok: false, error: `missing-variable-fragment:${name}` };
        sources.push({ name, xml });
    }
    return { ok: true, sources };
};

type LanguageValidation = () => Promise<{ ok: boolean; error?: string }>;

export type ExportCodebookPdfDocumentOptions = {
    filePath: string;
    codebookLanguage: string;
    pdfLanguage: string;
    frequencyTableStyle?: CodebookPdfFrequencyTableStyle;
    translate: CodebookPdfTranslator;
    getLoadedCodebook?: () => unknown;
    getSourcePath: () => string | null;
    hasXmlIndex: () => boolean;
    ensureVarFragmentStoreComplete: (opts?: {
        onProgress?: (done: number, total: number) => void;
    }) => Promise<{ ok: boolean; error?: string }>;
    onFragmentProgress?: (done: number, total: number) => void;
    readVariableSources?: () => Promise<ReadPdfVariableSourcesResult>;
    readVariableSemanticTypes?: ReadPdfVariableSemanticTypes;
    validateLanguages?: LanguageValidation;
    projectModel?: typeof projectCodebookPdfModel;
    compilePdf?: typeof compileCodebookPdf;
    writePdf?: typeof writePdfBytesAtomic;
    resolveResources?: typeof resolveCodebookPdfResources;
    generatedAt?: string;
    noCodebookMessage: string;
};

export type ExportCodebookPdfDocumentResult =
    | { ok: true; model: CodebookPdfModel }
    | { ok: false; error: string };

export const exportCodebookPdfDocument = async (
    options: ExportCodebookPdfDocumentOptions,
): Promise<ExportCodebookPdfDocumentResult> => {
    const book = (options.getLoadedCodebook ?? getLoadedCodebook)();
    if (!book) return { ok: false, error: options.noCodebookMessage };

    try {
        const prepared = await prepareXmlFragmentsForExport({
            sourcePath: options.getSourcePath(),
            hasXmlIndex: options.hasXmlIndex(),
            ensureVarFragmentStoreComplete: options.ensureVarFragmentStoreComplete,
            onProgress: options.onFragmentProgress,
        });
        if (!prepared.ok) return prepared;
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { ok: false, error: `fragment-hydration-failed: ${message}` };
    }

    const validation = await (options.validateLanguages ?? validateCurrentCodebookLanguages)();
    if (!validation.ok) {
        return { ok: false, error: validation.error || 'multilingual-label-validation-failed' };
    }

    const variableSources = await (options.readVariableSources ?? readCurrentPdfVariableSources)();
    if (!variableSources.ok) return variableSources;

    try {
        const variableSemanticTypes = options.readVariableSemanticTypes
            ? await options.readVariableSemanticTypes(variableSources.sources.map((source) => String(source.name || '')).filter(Boolean))
            : {};
        const model = (options.projectModel ?? projectCodebookPdfModel)(book, {
            codebookLanguage: options.codebookLanguage || 'en',
            pdfLanguage: options.pdfLanguage || 'en',
            translate: options.translate,
            generatedAt: options.generatedAt,
            variableSources: variableSources.sources,
            variableSemanticTypes,
            frequencyTableStyle: options.frequencyTableStyle,
        });
        const resources = (options.resolveResources ?? resolveCodebookPdfResources)();
        const pdf = (options.compilePdf ?? compileCodebookPdf)(model, resources);
        await (options.writePdf ?? writePdfBytesAtomic)(options.filePath, pdf);
        return { ok: true, model };
    } catch (error) {
        return {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
        };
    }
};
