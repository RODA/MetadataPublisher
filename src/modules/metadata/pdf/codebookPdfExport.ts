/** Compiles a projected codebook model and atomically writes its PDF bytes. */

import * as fs from 'fs';
import * as path from 'path';
import type { CodebookPdfModel } from './codebookPdfModel';
import { compileTypstPdf } from './typstPdfCompiler';

export type CompileCodebookPdfOptions = {
    templateText: string;
    templatePath?: string;
    fontPaths?: string[];
    creationTimestamp?: number;
};

export const compileCodebookPdf = (
    model: CodebookPdfModel,
    options: CompileCodebookPdfOptions,
): Uint8Array => {
    const workspace = options.templatePath
        ? path.dirname(path.resolve(options.templatePath))
        : process.cwd();
    const pdf = compileTypstPdf(options.templateText, {
        workspace,
        virtualFiles: {
            'codebook.json': JSON.stringify(model),
        },
        fontPaths: options.fontPaths,
        creationTimestamp: options.creationTimestamp,
    });
    const signature = Buffer.from(pdf.subarray(0, 8)).toString('ascii');
    if (signature !== '%PDF-1.7') {
        throw new Error(`Typst returned an invalid PDF signature: ${signature || 'empty'}`);
    }
    if (pdf.byteLength < 1_000) {
        throw new Error('Typst returned an unexpectedly small PDF document.');
    }
    return pdf;
};

const atomicTempPath = (filePath: string): string => {
    const directory = path.dirname(filePath);
    const base = path.basename(filePath);
    const suffix = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    return path.join(directory, `.${base}.${suffix}.tmp`);
};

export const writePdfBytesAtomic = async (filePath: string, pdf: Uint8Array): Promise<void> => {
    const target = path.resolve(filePath);
    const temporary = atomicTempPath(target);
    let completed = false;
    try {
        await fs.promises.writeFile(temporary, pdf, { flag: 'wx' });
        await fs.promises.rename(temporary, target);
        completed = true;
    } finally {
        if (!completed) {
            try { await fs.promises.unlink(temporary); } catch {}
        }
    }
};
