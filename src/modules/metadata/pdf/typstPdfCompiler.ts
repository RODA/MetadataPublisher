/** Compiles Typst source into PDF bytes inside the native host process. */

import * as path from 'path';
import {
    NodeCompiler,
    PdfStandard,
} from '@myriaddreamin/typst-ts-node-compiler';

export type TypstVirtualFile = string | Uint8Array;

export type CompileTypstPdfOptions = {
    workspace?: string;
    virtualFiles?: Record<string, TypstVirtualFile>;
    fontPaths?: string[];
    inputs?: Record<string, string>;
    pdfStandard?: string;
    pdfTags?: boolean;
    creationTimestamp?: number;
};

const resolveVirtualFilePath = (workspace: string, fileName: string): string => {
    const resolved = path.resolve(workspace, fileName);
    const relative = path.relative(workspace, resolved);

    if (relative.startsWith('..') || path.isAbsolute(relative)) {
        throw new Error(`Typst virtual file must stay inside the workspace: ${fileName}`);
    }

    return resolved;
};

const formatTypstError = (error: unknown): string => {
    if (error && typeof error === 'object' && 'code' in error) {
        const diagnostic = String((error as { code?: unknown }).code || '').trim();
        if (diagnostic) return diagnostic;
    }
    if (error instanceof Error && error.message) return error.message;

    return String(error || 'unknown Typst error');
};

export const compileTypstPdf = (
    source: string,
    options: CompileTypstPdfOptions = {}
): Uint8Array => {
    if (!source.trim()) {
        throw new Error('Typst source cannot be empty.');
    }

    const workspace = path.resolve(options.workspace || process.cwd());
    const fontPaths = options.fontPaths?.map((fontPath) => path.resolve(fontPath));
    const compiler = NodeCompiler.create({
        workspace,
        fontArgs: fontPaths?.length ? [{ fontPaths }] : undefined,
    });

    try {
        for (const [fileName, contents] of Object.entries(options.virtualFiles || {})) {
            const virtualPath = resolveVirtualFilePath(workspace, fileName);
            const bytes = typeof contents === 'string'
                ? Buffer.from(contents, 'utf8')
                : Buffer.from(contents);
            compiler.mapShadow(virtualPath, bytes);
        }

        const pdf = compiler.pdf(
            {
                mainFileContent: source,
                inputs: options.inputs,
            },
            {
                pdfStandard: options.pdfStandard || PdfStandard.V_1_7,
                pdfTags: options.pdfTags ?? true,
                creationTimestamp: options.creationTimestamp,
            }
        );

        return Uint8Array.from(pdf);
    } catch (error) {
        throw new Error(`Typst PDF compilation failed: ${formatTypstError(error)}`, {
            cause: error,
        });
    } finally {
        compiler.resetShadow();
        // Typst's compilation cache is global. Age it after each one-shot export
        // so repeated codebook generation cannot grow the main process forever.
        compiler.evictCache(10);
    }
};
