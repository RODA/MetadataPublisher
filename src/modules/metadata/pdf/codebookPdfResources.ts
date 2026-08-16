/** Resolves the product-owned Typst template and fonts in source and packaged apps. */

import * as fs from 'fs';
import * as path from 'path';

export type CodebookPdfResources = {
    templatePath: string;
    templateText: string;
    fontPaths: string[];
};

const existingPath = (candidates: string[]): string | null => {
    for (const candidate of candidates) {
        try {
            if (fs.statSync(candidate).isFile()) return candidate;
        } catch {}
    }
    return null;
};

const resourcesPath = (): string => {
    return String((process as NodeJS.Process & { resourcesPath?: string }).resourcesPath || '');
};

export const resolveCodebookPdfResources = (): CodebookPdfResources => {
    const packagedRoot = resourcesPath();
    const sourceRoot = path.resolve(process.cwd(), 'src/assets');
    const moduleSourceRoot = path.resolve(__dirname, '../../../../src/assets');
    const templatePath = existingPath([
        packagedRoot ? path.join(packagedRoot, 'pdf', 'codebook.typ') : '',
        path.join(sourceRoot, 'pdf', 'codebook.typ'),
        path.join(moduleSourceRoot, 'pdf', 'codebook.typ'),
    ].filter(Boolean));
    if (!templatePath) throw new Error('Bundled PDF template was not found.');

    const fontNames = [
        'Inter/Inter-Regular.ttf',
        'Inter/Inter-Medium.ttf',
        'Inter/Inter-SemiBold.ttf',
        'Inter/Inter-Bold.ttf',
        'Roboto_Mono/RobotoMono-Regular.ttf',
        'Roboto_Mono/RobotoMono-SemiBold.ttf',
    ];
    const fontPaths = fontNames.map((fontName) => existingPath([
        packagedRoot ? path.join(packagedRoot, 'fonts', fontName) : '',
        path.join(sourceRoot, 'fonts', fontName),
        path.join(moduleSourceRoot, 'fonts', fontName),
    ].filter(Boolean))).filter((candidate): candidate is string => !!candidate);

    if (fontPaths.length !== fontNames.length) {
        throw new Error('One or more bundled PDF fonts were not found.');
    }
    return {
        templatePath,
        templateText: fs.readFileSync(templatePath, 'utf8'),
        fontPaths,
    };
};
