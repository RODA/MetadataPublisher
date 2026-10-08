/** Copies an owned snapshot without truncating a previously published destination. */
import { createAtomicFileTempPath } from './atomicFilePath';
export const copyFileAtomic = async (source: string, target: string, fs: {
    promises: { copyFile(source: string, target: string): Promise<void>;
        rename(source: string, target: string): Promise<void>; unlink(path: string): Promise<void> };
}): Promise<void> => {
    const temporary = createAtomicFileTempPath(target);
    try {
        await fs.promises.copyFile(source, temporary);
        await fs.promises.rename(temporary, target);
    } finally { try { await fs.promises.unlink(temporary); } catch {} }
};
