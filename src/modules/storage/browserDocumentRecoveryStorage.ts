/** Origin-private file adapter for the shared interrupted-document protocol. */
import { createDocumentRecoveryStorage } from './documentRecoveryStorage';
import { writeBrowserFile } from './browserFileWriter';

export const createBrowserDocumentRecoveryStorage = () => {
    if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return null;
    const directory = async () => (await navigator.storage.getDirectory())
        .getDirectoryHandle('metadata-publisher-document-recovery', { create: true });
    return createDocumentRecoveryStorage({
        async write(name, stream) {
            try { await writeBrowserFile(await (await directory()).getFileHandle(name, { create: true }), stream); }
            catch (error) { try { await stream.cancel(); } catch {} throw error; }
        },
        async read(name) {
            let handle;
            try { handle = await (await directory()).getFileHandle(name); }
            catch (error) { if (error instanceof DOMException && error.name === 'NotFoundError') return null; throw error; }
            return (await handle.getFile()).stream();
        },
        async remove(name) {
            try { await (await directory()).removeEntry(name); }
            catch (error) { if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error; }
        },
    });
};

/** Hold one writer lease for this page; a second editor cannot overwrite recovery. */
export const acquireBrowserDocumentRecoveryStorage = async () => {
    if (typeof navigator === 'undefined' || !navigator.locks || !navigator.storage?.getDirectory) return null;
    return new Promise<ReturnType<typeof createBrowserDocumentRecoveryStorage>>((resolve, reject) => {
        void navigator.locks.request('metadata-publisher-document-recovery', { ifAvailable: true }, async lock => {
            if (!lock) { resolve(null); return; }
            resolve(createBrowserDocumentRecoveryStorage());
            // Browser navigation/process teardown releases the Web Lock.
            await new Promise<void>(() => {});
        }).catch(reject);
    });
};
