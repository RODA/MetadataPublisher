/** Persists individual variable XML fragments and their ordering in a session store. */

import * as fs from 'fs';
import * as path from 'path';

import {
    getAllVarXmlFragments,
    getAllVarXmlOverrides,
    getLoadedCodebookSourcePath,
    getVarFragmentOrder,
    getVarFragmentStoreDir,
    getVarXmlIndex,
    setVarFragmentOrder,
    setVarXmlFragment
} from '../codebook';

let varFragWriteQueue: Promise<void> = Promise.resolve();

export const readFragment = async (
    filePath: string,
    start: number,
    end: number
): Promise<string> => {
    const len = Math.max(0, end - start);
    const fh = await fs.promises.open(filePath, 'r');

    try {
        const buf = new Uint8Array(len);
        const { bytesRead } = await fh.read(buf, 0, len, start);

        return new TextDecoder().decode(buf.subarray(0, bytesRead));
    }
    finally {
        await fh.close();
    }
};

export const varFragFileName = function(varName: string): string {
    return `${encodeURIComponent(String(varName || ''))}.xml`;
};

const enqueueVarFragWrite = function(task: () => Promise<void>) {
    const result = varFragWriteQueue.then(task);
    varFragWriteQueue = result.catch(() => {});

    return result;
};

export const persistVarFragmentAndOrder = async (
    varName: string,
    xml: string
): Promise<void> => {
    const dir = getVarFragmentStoreDir();
    const name = String(varName || '');

    if (!dir || !name) return;

    await enqueueVarFragWrite(async () => {
        await fs.promises.mkdir(dir, {
            recursive: true
        });

        const filePath = path.join(dir, varFragFileName(name));
        await fs.promises.writeFile(filePath, String(xml ?? ''), 'utf8');

        const current = getVarFragmentOrder();
        if (!current.includes(name)) {
            const next = current.concat(name);
            await fs.promises.writeFile(
                path.join(dir, 'vars.index.json'),
                JSON.stringify(next),
                'utf8'
            );
            setVarFragmentOrder(next);
        }
    });
};

export const persistVarFragmentShadowVoid = async (
    varName: string,
    xml: string
): Promise<void> => {
    try {
        await persistVarFragmentAndOrder(varName, xml);
    }
    catch {}
};

export const setVarFragmentOrderAndPersistVoid = async (
    order: string[]
): Promise<void> => {
    const dir = getVarFragmentStoreDir();
    const next = Array.isArray(order)
        ? order.map((x) => String(x || '').trim()).filter(Boolean)
        : [];

    if (!next.length) return;

    if (!dir) {
        setVarFragmentOrder(next);
        return;
    }

    await enqueueVarFragWrite(async () => {
        await fs.promises.mkdir(dir, {
            recursive: true
        });
        await fs.promises.writeFile(
            path.join(dir, 'vars.index.json'),
            JSON.stringify(next),
            'utf8'
        );
        setVarFragmentOrder(next);
    });
};

const ensureVarFragmentStoreCompleteInternal = async (opts?: {
    onProgress?: (done: number, total: number) => void;
}): Promise<{ ok: true; total: number } | { ok: false; error: string }> => {
    const sourcePath = getLoadedCodebookSourcePath();
    const index = getVarXmlIndex();
    const dir = getVarFragmentStoreDir();

    if (!sourcePath || !index || !dir) {
        return {
            ok: false,
            error: 'fragment-store-not-ready'
        };
    }

    if (index.error) {
        return {
            ok: false,
            error: `source-index-error:${index.error}`
        };
    }

    const ordered = Array.from(index.vars.entries())
        .map(([name, e]) => {
            return {
                name: String(name || ''),
                entry: e
            };
        })
        .filter((x) => {
            return !!x.name;
        })
        .sort((a, b) => {
            return a.entry.start - b.entry.start;
        });

    const total = ordered.length;
    let done = 0;
    const overrides = getAllVarXmlOverrides();
    const mem = getAllVarXmlFragments();

    const emit = function() {
        try {
            opts?.onProgress?.(done, total);
        }
        catch {}
    };
    emit();

    for (const item of ordered) {
        const nm = item.name;
        const ov = overrides.get(nm);

        if (ov?.xml) {
            try {
                setVarXmlFragment(nm, String(ov.xml), String(ov.prefix ?? item.entry.prefix ?? ''));
            }
            catch {}

            await persistVarFragmentAndOrder(nm, String(ov.xml));
            done += 1;
            emit();
            continue;
        }

        let hasDisk = false;
        try {
            await fs.promises.access(
                path.join(dir, varFragFileName(nm)),
                fs.constants.R_OK
            );
            hasDisk = true;
        }
        catch {}

        if (hasDisk) {
            done += 1;
            emit();
            continue;
        }

        const cached = mem.get(nm);
        if (cached?.xml) {
            await persistVarFragmentAndOrder(nm, String(cached.xml));
            done += 1;
            emit();
            continue;
        }

        const frag = await readFragment(sourcePath, item.entry.start, item.entry.end);
        try {
            setVarXmlFragment(nm, frag, item.entry.prefix || '');
        }
        catch {}
        await persistVarFragmentAndOrder(nm, frag);
        done += 1;
        emit();
    }

    const names = ordered.map((x) => {
        return x.name;
    });
    await setVarFragmentOrderAndPersistVoid(names);

    return {
        ok: true,
        total
    };
};

export const ensureVarFragmentStoreComplete = async (opts?: {
    onProgress?: (done: number, total: number) => void;
}): Promise<{ ok: true; total: number } | { ok: false; error: string }> => {
    try {
        return await ensureVarFragmentStoreCompleteInternal(opts);
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { ok: false, error: `fragment-store-write-failed:${message}` };
    }
};
