/** Derives a safe PDF export name beside the current editable source. */

import * as path from 'path';

export const resolveCodebookPdfDialogDefaults = (options: {
    sourcePath: string | null;
    homeDir: string;
}) => {
    const sourceBase = path.basename(options.sourcePath || 'codebook.xml');
    const base = sourceBase.replace(/\.[^.]+$/i, '') || 'codebook';
    const directory = options.sourcePath ? path.dirname(options.sourcePath) : options.homeDir;
    const defaultName = `${base}.pdf`;
    return {
        defaultName,
        defaultPath: path.join(directory, defaultName),
    };
};
