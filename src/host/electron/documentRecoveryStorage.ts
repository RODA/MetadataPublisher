/** Native adapter for private, atomically published document recovery files. */
import * as fs from 'fs';
import * as path from 'path';
import { Readable } from 'stream';
import { createDocumentRecoveryStorage } from '../../modules/storage/documentRecoveryStorage';
import { writeStreamToPathAtomic } from '../../modules/storage/atomicStreamFile';

export const createNativeDocumentRecoveryStorage = (getUserDataDir: () => string) => {
    const location = (name: string) => path.join(getUserDataDir(), 'document-recovery', name);
    return createDocumentRecoveryStorage({
        async write(name, stream) {
            try {
                await fs.promises.mkdir(path.dirname(location(name)), { recursive: true, mode: 0o700 });
                await writeStreamToPathAtomic(stream, location(name), fs);
            } catch (error) { try { await stream.cancel(); } catch {} throw error; }
        },
        async read(name) {
            let handle;
            try { handle = await fs.promises.open(location(name), 'r'); }
            catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
            return Readable.toWeb(handle.createReadStream()) as ReadableStream<Uint8Array>;
        },
        async remove(name) { await fs.promises.rm(location(name), { force: true }); },
    });
};
