/** Node entry point shipped for server-side DDI language classification. */

import { parseCodebookXmlJs } from '../modules/metadata/io/xmlLoad';
import type { DdiLanguageProfile } from '../modules/metadata/language/ddiLanguageProfile';

export const classifyDdiXmlFile = async (xmlPath: string): Promise<DdiLanguageProfile> => {
    const parsed = await parseCodebookXmlJs(xmlPath, {
        // The language classifier never materializes or interprets the embedded dataset.
        onEmbeddedBase64Chunk: () => {},
    });
    if (!parsed.tree || !parsed.languageProfile) {
        throw new Error('The XML did not contain a valid codeBook root.');
    }
    return parsed.languageProfile;
};
