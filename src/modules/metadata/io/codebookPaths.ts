/** Resolves source, temporary, and derived file paths for a codebook session. */

import * as fs from 'fs';
import * as path from 'path';

const makeTimestamp = (): string => {
    return new Date().toISOString().replace(/[:.]/g, '-');
};

const safeBaseName = (sourcePath: string): string => {
    return path.basename(sourcePath || 'codebook.xml').replace(/[^\w.-]+/g, '_');
};

export const makeShadowPathForSource = (
    userDataDir: string,
    sourcePath: string
): string => {
    const base = safeBaseName(sourcePath);
    const dir = path.join(userDataDir, 'shadowXml');
    return path.join(dir, `${base}.${makeTimestamp()}.shadow.xml`);
};

export const makeStableImportCopyPath = (
    userDataDir: string,
    sourcePath: string
): string => {
    const base = safeBaseName(sourcePath);
    const ext = path.extname(base);
    const stem = ext ? base.slice(0, -ext.length) : base;
    const dir = path.join(userDataDir, 'imports');
    return path.join(dir, `${stem}.${makeTimestamp()}.import${ext || '.xml'}`);
};

export const isPathInsideDirectory = (filePath: string, directoryPath: string): boolean => {
    const relative = path.relative(path.resolve(directoryPath), path.resolve(filePath));
    return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
};

export const createStableImportSource = async (opts: {
    hostFilePath: string;
    dropTempDir: string;
    userDataDir: string;
}): Promise<{ stableSourcePath: string; copied: boolean }> => {
    if (!isPathInsideDirectory(opts.hostFilePath, opts.dropTempDir)) {
        return {
            stableSourcePath: opts.hostFilePath,
            copied: false,
        };
    }

    const stableSourcePath = makeStableImportCopyPath(
        opts.userDataDir,
        opts.hostFilePath
    );

    const tmpPath = `${stableSourcePath}.tmp-${process.pid}-${Math.random().toString(16).slice(2)}`;
    await fs.promises.mkdir(path.dirname(stableSourcePath), { recursive: true });
    try {
        await fs.promises.copyFile(opts.hostFilePath, tmpPath);
        await fs.promises.rename(tmpPath, stableSourcePath);
    } catch (error) {
        try { await fs.promises.unlink(tmpPath); } catch {}
        throw error;
    }

    return {
        stableSourcePath,
        copied: true,
    };
};
