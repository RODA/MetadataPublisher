import type { IpcMain } from 'electron';
import type { Backend } from '../../modules/backend';
import { IpcInvoke } from '../../transport/ipcRoutes';
import * as cdb from '../../modules/metadata/codebook';
import * as cdbact from '../../modules/metadata/codebookActions';

type VarXmlFragment = {
    xml: string;
    prefix: string;
    xmlns: string;
};

type RegisterVariableMetadataIpcOptions = {
    getBackend: () => Backend;
    ipcMain: IpcMain;
    readVarMetaFromFragment: (varName: string, xml: string) => unknown | null;
    readVarXmlFragmentFast: (varName: string) => Promise<VarXmlFragment | null>;
};

export const registerVariableMetadataIpc = (options: RegisterVariableMetadataIpcOptions): void => {
    const { getBackend, ipcMain, readVarMetaFromFragment, readVarXmlFragmentFast } = options;

    ipcMain.handle(IpcInvoke.variableNames, async () => {
        try {
            return await cdbact.listVariableNames(getBackend());
        } catch {
            return [] as string[];
        }
    });

    ipcMain.handle(IpcInvoke.variableMetadata, async () => {
        try {
            return await cdbact.listVariableMetadata(getBackend());
        } catch {
            return [] as unknown[];
        }
    });

    ipcMain.handle(IpcInvoke.variableOrderSet, async (_event, names: unknown) => {
        try {
            const list = Array.isArray(names) ? names.map((x) => String(x ?? '')).filter(Boolean) : [];
            if (!list.length) return { ok: false, reason: 'invalid-order' };
            await (cdbact as any).setVarFragmentOrderAndPersistVoid?.(list);
            try { cdb.setDataDscrTouched(true); } catch {}
            return { ok: true };
        } catch (e) {
            return { ok: false, reason: String((e as any)?.message ?? e) };
        }
    });

    ipcMain.handle(IpcInvoke.variableMetaBatch, async (_event, variableNames: unknown) => {
        try {
            const names = Array.isArray(variableNames)
                ? variableNames.map((x) => String(x ?? '').trim()).filter(Boolean)
                : [];
            if (!names.length) return [] as unknown[];
            const out: Array<Record<string, unknown>> = [];
            const pending = new Set<string>(names);

            try {
                const rows = await (cdbact as any).getVariableMetadataBatch?.(getBackend(), names);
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
            } catch {}

            for (const name of Array.from(pending)) {
                try {
                    const frag = await readVarXmlFragmentFast(name);
                    if (frag?.xml) {
                        const fromFrag = readVarMetaFromFragment(name, frag.xml);
                        if (fromFrag) {
                            out.push(fromFrag as Record<string, unknown>);
                            continue;
                        }
                    }
                } catch {}
                try {
                    const one = await cdbact.getVariableMetadataOne(getBackend(), name);
                    if (one && typeof one === 'object') out.push(one as Record<string, unknown>);
                } catch {}
            }
            return out;
        } catch {
            return [] as unknown[];
        }
    });
};
