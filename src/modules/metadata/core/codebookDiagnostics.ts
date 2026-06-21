/** Writes best-effort diagnostic snapshots for failed codebook operations. */

import * as utils from '../../../library/utils';
import type { JsonValue } from '../dditree.types';

export const dumpCodebookJson = async (opts: {
    codebook: JsonValue | null;
    label: string;
    dropTempDir: string;
}): Promise<string | null> => {
    if (!opts.codebook) return null;

    const json = JSON.stringify(opts.codebook, null, 2);

    return utils.writeDiagnosticFile(opts.label, json, opts.dropTempDir);
};
