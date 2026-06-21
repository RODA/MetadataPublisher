/** Derives stable display and extension data from an opaque save destination. */

import * as path from 'path';
import type { CodebookImportSource } from '../core/codebook.store';

export const resolveDdiSaveDialogDefaults = (opts: {
    sourcePath: string | null;
    importSource: CodebookImportSource;
    currentSavePath: string | null;
    homeDir: string;
}) => {
    const defaultBase = path.basename(opts.sourcePath || 'codeBook.xml');
    const baseNoExt = defaultBase.replace(/\.[^.]+$/i, '');
    const defaultName = `${baseNoExt || 'codeBook'}.xml`;
    const defaultDir = (opts.importSource === 'menu' && opts.sourcePath)
        ? path.dirname(opts.sourcePath)
        : opts.homeDir;

    return {
        defaultName,
        defaultDir,
        defaultPath: opts.currentSavePath || path.join(defaultDir, defaultName),
    };
};
