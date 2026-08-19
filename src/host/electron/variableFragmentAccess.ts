/**
 * Resolves variable XML through the memory, override, shadow-store, source-index,
 * and backend layers, and derives lightweight metadata without loading a full book.
 */

import * as fs from 'fs';
import * as path from 'path';
import type { Backend } from '../../modules/backend';
import * as cdb from '../../modules/metadata/codebook';
import * as cdbact from '../../modules/metadata/codebookActions';
import { createLogger } from '../../library/logger';
import { deriveVarSignalsFromVarXmlJs } from '../../modules/metadata/mutations/codebookMutations';
import { readFragment, varFragFileName } from '../../modules/metadata/fragments/varFragmentStore';

export type VarXmlFragment = {
    xml: string;
    prefix: string;
    xmlns: string;
};

const log = createLogger('host:variable-fragment');

export const readVarXmlFragmentFast = async (
    varName: string,
    options: { preferSource?: boolean } = {}
): Promise<VarXmlFragment | null> => {
    const name = String(varName || '').trim();
    if (!name) return null;
    const index = cdb.getVarXmlIndex();
    const sourcePath = cdb.getLoadedCodebookSourcePath();
    const entry = index?.vars.get(name) ?? null;
    const xmlns = index?.xmlns || '';

    // Explicit overrides are curator edits and therefore always win. Cached
    // fragments, by contrast, may have been produced by the dataset backend
    // before every localized DDI label was available.
    const ov = cdb.getVarXmlOverride(name);
    if (ov?.xml) {
        try { cdb.setVarXmlFragment(name, ov.xml, ov.prefix || entry?.prefix || ''); } catch (error) {
            log.warn('failed to cache variable XML override', { name, error });
        }
        return { xml: ov.xml, prefix: ov.prefix || entry?.prefix || '', xmlns };
    }

    if (options.preferSource && index?.error) {
        throw new Error(`source-index-error:${index.error}`);
    }

    if (options.preferSource && index && sourcePath && entry) {
        const xml = await readFragment(sourcePath, entry.start, entry.end);
        try { cdb.setVarXmlFragment(name, xml, entry.prefix || ''); } catch (error) {
            log.warn('failed to cache language-authoritative variable XML fragment', { name, error });
        }
        void cdbact.persistVarFragmentShadowVoid(name, xml);
        return { xml, prefix: entry.prefix || '', xmlns };
    }

    // Otherwise prefer the cheapest cached representation.
    const mem = cdb.getVarXmlFragment(name);
    if (mem?.xml) return { xml: mem.xml, prefix: mem.prefix || entry?.prefix || '', xmlns };

    const storeDir = cdb.getVarFragmentStoreDir();
    if (storeDir) {
        const fp = path.join(storeDir, varFragFileName(name));
        try {
            const xml = await fs.promises.readFile(fp, 'utf8');
            if (xml) {
                try { cdb.setVarXmlFragment(name, xml, entry?.prefix || ''); } catch (error) {
                    log.warn('failed to cache variable XML fragment from disk store', { name, error });
                }
                return { xml, prefix: entry?.prefix || '', xmlns };
            }
        } catch (error) {
            log.debug('variable XML fragment not found in disk store', { name, error });
        }
    }

    if (index?.error) {
        throw new Error(`source-index-error:${index.error}`);
    }

    if (index && sourcePath && entry) {
        const xml = await readFragment(sourcePath, entry.start, entry.end);
        try { cdb.setVarXmlFragment(name, xml, entry.prefix || ''); } catch (error) {
            log.warn('failed to cache variable XML fragment from source index', { name, error });
        }
        void cdbact.persistVarFragmentShadowVoid(name, xml);
        return { xml, prefix: entry.prefix || '', xmlns };
    }

    return null;
};

export const readVarMetaFromFragment = (varName: string, xml: string) => {
    const signals = deriveVarSignalsFromVarXmlJs(xml);
    if (!signals) return null;
    const mNature = /\bnature\s*=\s*"([^"]*)"/i.exec(xml);
    const rawMeasure = String(mNature?.[1] ?? '').trim().toLowerCase();
    const measure = (['nominal', 'ordinal', 'interval', 'ratio', 'percent', 'other'] as const).includes(rawMeasure as any)
        ? rawMeasure
        : '';

    let type = '';
    const mFmtType = /<\s*(?:[A-Za-z0-9_.-]+:)?varFormat\b[^>]*\btype\s*=\s*"([^"]*)"/i.exec(xml);
    const rawType = String(mFmtType?.[1] ?? '').trim().toLowerCase();
    if (rawType === 'numeric') type = 'numeric';
    else if (rawType === 'character') type = 'string';
    else if (rawType === 'date') type = 'date';

    return {
        name: String(varName || ''),
        label: signals.label ?? '',
        type,
        width: signals.width,
        decimals: signals.decimals,
        measure,
        has_more_doc: signals.has_more_doc,
        // A DDI fragment does not contain enough information to establish that
        // the underlying data are complete and nonnegative. Leave this unknown
        // until the dataset backend supplies the authoritative signal.
        possible_weight: undefined,
    };
};

export const fetchVarFragmentsFromBackendBatch = async (
    backend: Backend,
    variableNames: string[]
): Promise<Map<string, string>> => {
    const out = new Map<string, string>();
    const names = Array.isArray(variableNames)
        ? variableNames.map((x) => String(x ?? '').trim()).filter(Boolean)
        : [];
    if (!names.length) return out;
    const rows = await cdbact.getVariableMetadataBatch(backend, names, { priority: 'background' });
    if (!Array.isArray(rows)) return out;
    for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        const nm = String((row as any).name ?? '').trim();
        const xml = String((row as any).var_xml ?? '');
        if (!nm || !xml.trim()) continue;
        out.set(nm, xml);
    }
    return out;
};

export const ensureVarFragmentFromBackend = async (backend: Backend, varName: string): Promise<string | null> => {
    const map = await fetchVarFragmentsFromBackendBatch(backend, [varName]);
    const xml = map.get(varName) ?? '';
    if (!xml) return null;
    try {
        cdb.setVarXmlFragment(varName, xml, '');
        await cdbact.persistVarFragmentShadowVoid(varName, xml);
    } catch (error) {
        log.warn('failed to cache backend-built variable XML fragment', { name: varName, error });
    }
    return xml;
};
