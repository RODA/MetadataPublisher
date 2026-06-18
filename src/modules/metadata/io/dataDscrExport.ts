import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Backend } from '../../backend';
import { createLogger } from '../../../library/logger';
import { writeDataDscrXmlFromPayload } from './dataDscrWriter';
import {
    getDataDscrPayloadCommand,
    getDataDscrPayloadRequest,
    type MetadataRCommand,
} from '../runtime/rCommands';

export type DataDscrExportRow = {
    name: string;
    var_xml: string;
    preserve_xml?: boolean;
};

export type VarXmlEntry = {
    start: number;
    end: number;
    prefix: string;
};

export type VarXmlIndexLike = {
    vars: Map<string, VarXmlEntry>;
};

export type VarXmlOverrideLike = {
    xml: string;
    prefix?: string;
};

type RunDatasetCommand = (
    backend: Backend,
    cmd: string,
    opts?: { returnValue?: boolean }
) => Promise<unknown>;

type RunMetadataDatasetCommand = (
    backend: Backend,
    request: MetadataRCommand,
    fallbackCommand: string,
    opts?: { returnValue?: boolean }
) => Promise<unknown>;

type ForeignDataDscrDeps = {
    runMetadataCommandOrRecoverLoadedDataset: RunMetadataDatasetCommand;
    runOrRecoverLoadedDataset: RunDatasetCommand;
    isUserActive?: (idleMs: number) => boolean;
};

let foreignDataDscrCache: { sourcePath: string; sectionXml: string; builtAt: number } | null = null;
let foreignDataDscrBuildPromise: Promise<string | null> | null = null;
const log = createLogger('metadata:dataDscr');

export const writeDataDscrRowsToXml = async (
    rows: DataDscrExportRow[]
): Promise<string> => {
    const tmpDataDscrPath = path.join(
        os.tmpdir(),
        `mp-dataDscr-${Date.now()}-${Math.random().toString(36).slice(2)}.xml`
    );

    try {
        await writeDataDscrXmlFromPayload({ vars: rows }, tmpDataDscrPath);
        return await fs.promises.readFile(tmpDataDscrPath, 'utf8');
    } finally {
        try { await fs.promises.unlink(tmpDataDscrPath); } catch (error) {
            log.warn('failed to remove temporary dataDscr file', { tmpDataDscrPath, error });
        }
    }
};

export const buildIndexedDataDscrRows = async (opts: {
    index: VarXmlIndexLike;
    overrides: Map<string, VarXmlOverrideLike>;
    preferredOrder: string[];
    fragmentCache: Map<string, { xml: string; prefix?: string }>;
    fragmentStoreDir: string | null;
    varFragFileName: (name: string) => string;
    setVarXmlFragment: (name: string, xml: string, prefix?: string) => void;
    persistVarFragmentAndOrder: (name: string, xml: string) => Promise<void>;
    setVarFragmentOrderAndPersist: (order: string[]) => Promise<void>;
}): Promise<{ ok: true; rows: DataDscrExportRow[] } | { ok: false; error: string }> => {
    const ordered = Array.from(opts.index.vars.entries())
        .map(([name, e]) => ({ name, entry: e }))
        .sort((a, b) => a.entry.start - b.entry.start);
    const orderedByName = new Map<string, { name: string; entry: VarXmlEntry }>(
        ordered.map((x) => [String(x.name), x])
    );
    const finalOrder = opts.preferredOrder.length
        ? [
            ...opts.preferredOrder
                .map((n) => orderedByName.get(String(n)))
                .filter((x): x is { name: string; entry: VarXmlEntry } => !!x),
            ...ordered.filter((x) => !opts.preferredOrder.includes(String(x.name))),
        ]
        : ordered;

    const rows: DataDscrExportRow[] = [];
    const seen = new Set<string>();
    for (const item of finalOrder) {
        const nm = String(item.name || '');
        if (!nm) continue;
        seen.add(nm);
        const ov = opts.overrides.get(nm);
        if (ov && ov.xml) {
            rows.push({ name: nm, var_xml: String(ov.xml), preserve_xml: false });
            try { opts.setVarXmlFragment(nm, String(ov.xml), String(ov.prefix ?? item.entry.prefix ?? '')); } catch (error) {
                log.warn('failed to cache overridden variable fragment during indexed export', { name: nm, error });
            }
            try { await opts.persistVarFragmentAndOrder(nm, String(ov.xml)); } catch (error) {
                log.warn('failed to persist overridden variable fragment during indexed export', { name: nm, error });
            }
            continue;
        }
        if (opts.fragmentStoreDir) {
            try {
                const filePath = path.join(opts.fragmentStoreDir, opts.varFragFileName(nm));
                const fromDisk = await fs.promises.readFile(filePath, 'utf8');
                if (fromDisk && fromDisk.trim()) {
                    rows.push({ name: nm, var_xml: fromDisk, preserve_xml: !ov });
                    try { opts.setVarXmlFragment(nm, fromDisk, item.entry.prefix || ''); } catch (error) {
                        log.warn('failed to cache disk variable fragment during indexed export', { name: nm, error });
                    }
                    continue;
                }
            } catch (error) {
                log.debug('variable fragment not found in disk store during indexed export', { name: nm, error });
            }
        }
        const cached = opts.fragmentCache.get(nm);
        if (cached?.xml) {
            rows.push({ name: nm, var_xml: String(cached.xml), preserve_xml: !ov });
            try { await opts.persistVarFragmentAndOrder(nm, String(cached.xml)); } catch (error) {
                log.warn('failed to persist cached variable fragment during indexed export', { name: nm, error });
            }
        } else {
            return { ok: false, error: `fragment-store-incomplete:${nm}` };
        }
    }

    for (const [nm, ov] of opts.overrides.entries()) {
        const key = String(nm || '');
        if (!key || seen.has(key)) continue;
        if (ov && ov.xml) {
            rows.push({ name: key, var_xml: String(ov.xml), preserve_xml: false });
            try { opts.setVarXmlFragment(key, String(ov.xml), String(ov.prefix ?? '')); } catch (error) {
                log.warn('failed to cache extra overridden variable fragment during indexed export', { name: key, error });
            }
            try { await opts.persistVarFragmentAndOrder(key, String(ov.xml)); } catch (error) {
                log.warn('failed to persist extra overridden variable fragment during indexed export', { name: key, error });
            }
        }
    }

    try {
        const names = rows.map((r) => String(r.name || '')).filter(Boolean);
        await opts.setVarFragmentOrderAndPersist(names);
    } catch (error) {
        log.warn('failed to persist variable fragment order during indexed export', { error });
    }

    return { ok: true, rows };
};

export const buildForeignFragmentDataDscrRows = async (opts: {
    backend: Backend;
    listVariableNames: (backend: Backend) => Promise<string[]>;
    getVariableMetadataBatch: (backend: Backend, names: string[]) => Promise<unknown[]>;
    overrides: Map<string, VarXmlOverrideLike>;
    fragmentCache: Map<string, { xml: string; prefix?: string }>;
    fragmentStoreDir: string | null;
    varFragFileName: (name: string) => string;
    setVarXmlFragment: (name: string, xml: string, prefix?: string) => void;
    persistVarFragmentAndOrder: (name: string, xml: string) => Promise<void>;
}): Promise<{ complete: boolean; rows: DataDscrExportRow[] }> => {
    const varNames = await opts.listVariableNames(opts.backend);
    const rows: DataDscrExportRow[] = [];
    let complete = varNames.length > 0;
    const missing: string[] = [];

    const findLocalFragment = async (nm: string): Promise<{ xml: string; preserve: boolean } | null> => {
        const ov = opts.overrides.get(nm);
        if (ov?.xml) {
            return { xml: String(ov.xml), preserve: false };
        }
        const mem = opts.fragmentCache.get(nm);
        if (mem?.xml) {
            return { xml: String(mem.xml), preserve: true };
        }
        if (opts.fragmentStoreDir) {
            try {
                const fp = path.join(opts.fragmentStoreDir, opts.varFragFileName(nm));
                const fromDisk = await fs.promises.readFile(fp, 'utf8');
                if (fromDisk && fromDisk.trim()) {
                    return { xml: fromDisk, preserve: true };
                }
            } catch (error) {
                log.debug('foreign variable fragment not found in disk store', { name: nm, error });
            }
        }
        return null;
    };

    for (const nmRaw of varNames) {
        const nm = String(nmRaw || '').trim();
        if (!nm) continue;
        const found = await findLocalFragment(nm);
        if (found?.xml) {
            rows.push({ name: nm, var_xml: found.xml, preserve_xml: found.preserve });
        } else {
            missing.push(nm);
        }
    }

    if (missing.length) {
        try {
            const batch = await opts.getVariableMetadataBatch(opts.backend, missing);
            const byName = new Map<string, { var_xml: string }>();
            for (const row of batch) {
                if (!row || typeof row !== 'object') continue;
                const nm = String((row as any).name ?? '').trim();
                const vx = String((row as any).var_xml ?? '');
                if (!nm || !vx.trim()) continue;
                byName.set(nm, { var_xml: vx });
            }
            for (const nm of missing) {
                const hit = byName.get(nm);
                if (!hit?.var_xml) continue;
                rows.push({ name: nm, var_xml: hit.var_xml, preserve_xml: true });
                try { opts.setVarXmlFragment(nm, hit.var_xml, ''); } catch (error) {
                    log.warn('failed to cache backend-built foreign variable fragment', { name: nm, error });
                }
                try { await opts.persistVarFragmentAndOrder(nm, hit.var_xml); } catch (error) {
                    log.warn('failed to persist backend-built foreign variable fragment', { name: nm, error });
                }
            }
        } catch (error) {
            log.warn('failed to fetch missing foreign variable fragments from backend', { missing, error });
        }
    }

    if (rows.length !== varNames.filter((x) => String(x || '').trim()).length) {
        complete = false;
    }

    return { complete, rows };
};

export const invalidateForeignDataDscrCache = (sourcePath?: string) => {
    if (!foreignDataDscrCache) return;
    if (!sourcePath || foreignDataDscrCache.sourcePath === String(sourcePath || '')) {
        foreignDataDscrCache = null;
    }
};

export const buildForeignDataDscrSectionXml = async (
    backend: Backend,
    sourcePath: string,
    deps: Pick<ForeignDataDscrDeps, 'runMetadataCommandOrRecoverLoadedDataset' | 'runOrRecoverLoadedDataset'>
): Promise<string | null> => {
    const payload = await deps.runMetadataCommandOrRecoverLoadedDataset(
        backend,
        getDataDscrPayloadRequest(),
        getDataDscrPayloadCommand()
    ) as Record<string, unknown> | null;

    const varsRaw = (payload && Array.isArray((payload as any).vars))
        ? ((payload as any).vars as Array<Record<string, unknown>>)
        : [];
    const vars: DataDscrExportRow[] = varsRaw.map((v) => ({
        ...v,
        preserve_xml: typeof (v as any)?.var_xml === 'string' && !!String((v as any).var_xml).trim(),
    })) as DataDscrExportRow[];

    const dataDscrXml = await writeDataDscrRowsToXml(vars);
    foreignDataDscrCache = {
        sourcePath: String(sourcePath || ''),
        sectionXml: dataDscrXml || '',
        builtAt: Date.now(),
    };
    return dataDscrXml || null;
};

export const getForeignDataDscrSectionXml = async (
    backend: Backend,
    sourcePath: string,
    opts: {
        canUseCache: boolean;
    } & Pick<ForeignDataDscrDeps, 'runMetadataCommandOrRecoverLoadedDataset' | 'runOrRecoverLoadedDataset'>
): Promise<string | null> => {
    const src = String(sourcePath || '');

    if (
        opts.canUseCache &&
        foreignDataDscrCache &&
        foreignDataDscrCache.sourcePath === src &&
        foreignDataDscrCache.sectionXml
    ) {
        return foreignDataDscrCache.sectionXml;
    }

    if (opts.canUseCache && foreignDataDscrBuildPromise) {
        try { await foreignDataDscrBuildPromise; } catch (error) {
            log.warn('foreign dataDscr prebuild failed', { sourcePath: src, error });
        }
        if (
            foreignDataDscrCache &&
            foreignDataDscrCache.sourcePath === src &&
            foreignDataDscrCache.sectionXml
        ) {
            return foreignDataDscrCache.sectionXml;
        }
    }

    return buildForeignDataDscrSectionXml(backend, src, opts);
};

export const scheduleForeignDataDscrPrebuild = (
    backend: Backend,
    sourcePath: string,
    deps: ForeignDataDscrDeps
) => {
    const src = String(sourcePath || '');
    if (!src) return;

    setTimeout(() => {
        if (foreignDataDscrBuildPromise) return;
        if (deps.isUserActive?.(1500)) {
            setTimeout(() => scheduleForeignDataDscrPrebuild(backend, src, deps), 1000);
            return;
        }

        foreignDataDscrBuildPromise = (async () => {
            try {
                return await buildForeignDataDscrSectionXml(backend, src, deps);
            } catch (error) {
                log.warn('foreign dataDscr prebuild failed', { sourcePath: src, error });
                return null;
            } finally {
                foreignDataDscrBuildPromise = null;
            }
        })();
    }, 700);
};
