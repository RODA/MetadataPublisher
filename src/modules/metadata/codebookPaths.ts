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
    const dir = path.join(userDataDir, 'imports');
    return path.join(dir, `${base}.${makeTimestamp()}.import.xml`);
};

export const createStableImportSource = async (opts: {
    hostFilePath: string;
    dropTempDir: string;
    userDataDir: string;
}): Promise<{ stableSourcePath: string; copied: boolean }> => {
    if (!opts.hostFilePath.startsWith(opts.dropTempDir)) {
        return {
            stableSourcePath: opts.hostFilePath,
            copied: false,
        };
    }

    const stableSourcePath = makeStableImportCopyPath(
        opts.userDataDir,
        opts.hostFilePath
    );

    await fs.promises.mkdir(path.dirname(stableSourcePath), { recursive: true });
    await fs.promises.copyFile(opts.hostFilePath, stableSourcePath);

    return {
        stableSourcePath,
        copied: true,
    };
};
