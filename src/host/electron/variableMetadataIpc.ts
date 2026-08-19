/** Exposes variable ordering, metadata, and batched fragment-derived reads over IPC. */

import type { IpcMain } from 'electron';
import type { Backend } from '../../modules/backend';
import { IpcInvoke } from '../../transport/ipcRoutes';
import * as cdb from '../../modules/metadata/codebook';
import * as cdbact from '../../modules/metadata/codebookActions';
import { deriveVarSignalsFromVarXmlJs } from '../../modules/metadata/mutations/codebookMutations';

type VarXmlFragment = {
    xml: string;
    prefix: string;
    xmlns: string;
};

type RegisterVariableMetadataIpcOptions = {
    getBackend: () => Backend;
    ipcMain: IpcMain;
    readVarMetaFromFragment: (varName: string, xml: string) => unknown | null;
    readVarXmlFragmentFast: (
        varName: string,
        options?: { preferSource?: boolean }
    ) => Promise<VarXmlFragment | null>;
};

const errorMessage = (error: unknown): string => String((error as any)?.message ?? error);

export const registerVariableMetadataIpc = (options: RegisterVariableMetadataIpcOptions): void => {
    const { getBackend, ipcMain, readVarMetaFromFragment, readVarXmlFragmentFast } = options;

    ipcMain.handle(IpcInvoke.variableNames, async () => {
        return cdbact.listVariableNames(getBackend());
    });

    const overlaySelectedLabels = async (rows: unknown[]): Promise<unknown[]> => {
        const language = cdb.getSelectedDocumentLanguage();
        if (!language) return rows;
        return await Promise.all(rows.map(async (row) => {
            if (!row || typeof row !== 'object') return row;
            const name = String((row as any).name ?? (row as any).Name ?? '').trim();
            if (!name) return row;
            try {
                const fragment = await readVarXmlFragmentFast(name, { preferSource: true });
                const signal = fragment?.xml ? deriveVarSignalsFromVarXmlJs(fragment.xml, language) : null;
                if (!signal) return row;
                return { ...(row as Record<string, unknown>), label: signal.label ?? '' };
            } catch {
                return row;
            }
        }));
    };

    ipcMain.handle(IpcInvoke.variableMetadata, async () => {
        const rows = await cdbact.listVariableMetadata(getBackend());
        return Array.isArray(rows) ? overlaySelectedLabels(rows) : rows;
    });

    ipcMain.handle(IpcInvoke.variableOrderSet, async (_event, names: unknown) => {
        try {
            const list = Array.isArray(names) ? names.map((x) => String(x ?? '')).filter(Boolean) : [];
            if (!list.length) return { ok: false, reason: 'invalid-order' };
            await cdbact.setVarFragmentOrderAndPersistVoid(list);
            cdb.setDataDscrTouched(true);
            return { ok: true };
        } catch (error) {
            return { ok: false, reason: 'persist-failed', error: errorMessage(error) };
        }
    });

    ipcMain.handle(IpcInvoke.variableMetaBatch, async (_event, variableNames: unknown) => {
        const names = Array.isArray(variableNames)
            ? variableNames.map((x) => String(x ?? '').trim()).filter(Boolean)
            : [];
        if (!names.length) return [] as unknown[];
        const out: Array<Record<string, unknown>> = [];
        const pending = new Set<string>(names);
        const failures: string[] = [];

        try {
            const rows = await cdbact.getVariableMetadataBatch(getBackend(), names);
            if (Array.isArray(rows)) {
                for (const row of rows) {
                    if (!row || typeof row !== 'object') continue;
                    const nm = String((row as any).name ?? '').trim();
                    if (!nm) continue;
                    const cleaned = { ...(row as Record<string, unknown>) };
                    delete (cleaned as any).var_xml;
                    out.push(cleaned);
                    pending.delete(nm);
                }
            }
        } catch (error) {
            failures.push(error instanceof Error ? error.message : String(error));
        }

        for (const name of Array.from(pending)) {
            try {
                const frag = await readVarXmlFragmentFast(name);
                if (frag?.xml) {
                    const fromFrag = readVarMetaFromFragment(name, frag.xml);
                    if (fromFrag) {
                        out.push(fromFrag as Record<string, unknown>);
                        pending.delete(name);
                        continue;
                    }
                }
            } catch (error) {
                failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
            }
            try {
                const one = await cdbact.getVariableMetadataOne(getBackend(), name);
                if (one && typeof one === 'object') {
                    out.push(one as Record<string, unknown>);
                    pending.delete(name);
                }
            } catch (error) {
                failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
            }
        }

        if (pending.size) {
            const detail = failures.length ? ` (${failures.join('; ')})` : '';
            throw new Error(`variable-metadata-incomplete: ${Array.from(pending).join(', ')}${detail}`);
        }
        return await overlaySelectedLabels(out) as Array<Record<string, unknown>>;
    });
};
