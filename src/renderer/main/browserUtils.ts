/** Browser file and window adapters for the shared utility surface. */

import type * as Types from '../../library/utils.types';
import { writeFileSync } from '../../modules/storage/fsMock';
export * from '../../library/sharedUtils';
import { sanitizeFilename } from '../../library/sharedUtils';

export const ensureDropDir: Types.EnsureDropDir = async () => {};
let droppedFileSequence = 0;
export const writeDroppedFile: Types.WriteDroppedFile = async (dir, filename, data) => {
    droppedFileSequence += 1;
    const safeName = sanitizeFilename(String(filename ?? '')).trim() || 'dropped-file';
    const directory = String(dir || '/virtual').replace(/\\/g, '/').replace(/\/+$/, '');
    const filePath = `${directory}/dropped-${Date.now()}-${droppedFileSequence}-${safeName}`;
    writeFileSync(filePath, new Uint8Array(data));
    return filePath;
};
export const writeDiagnosticFile: Types.WriteDiagnosticFile = async () => {
    throw new Error('Diagnostic file writes are host-owned in browser renderer mode');
};
export const readWindowBounds: Types.WindowBounds = () => null;
export const saveWindowBounds = () => {};
