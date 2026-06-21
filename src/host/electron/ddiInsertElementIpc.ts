/** Handles DDI element insertion requests and computes the renderer path to the new node. */

import type { BrowserWindow, IpcMain } from 'electron';
import { IpcInvoke } from '../../transport/ipcRoutes';
import * as cdb from '../../modules/metadata/codebook';
import type { ApplyCodebookMutations } from './codebookCoreIpc';
import { createLogger } from '../../library/logger';

const logger = createLogger('host:ipc:ddi-insert');

type SafeSend = (win: BrowserWindow | null, channel: string, ...args: any[]) => void;

type RegisterDdiInsertElementIpcOptions = {
    ipcMain: IpcMain;
    applyCodebookMutations: ApplyCodebookMutations;
    getMainWindow: () => BrowserWindow | null;
    safeSend: SafeSend;
};

const errorMessage = (error: unknown): string => String((error as any)?.message ?? error);

const mutationFailure = (result: ReturnType<ApplyCodebookMutations>): { ok: false; reason: 'apply-failed'; error: string } => ({
    ok: false,
    reason: 'apply-failed',
    error: result.error === undefined
        ? String(result.reason || 'codebook mutation failed')
        : errorMessage(result.error),
});

const computeExpandIdx = (book: any, namePath: string[]): number[] | null => {
    try {
        if (!book || typeof book !== 'object') return null;
        // Repeated sibling names receive numeric suffixes in the UI tree; DDI name
        // paths do not, so compare their stable base names.
        const norm = (s: string) => String(s || '').replace(/\.\d+$/u, '').toLowerCase();
        const segs = Array.isArray(namePath) ? namePath.filter(Boolean) : [];
        if (segs.length < 2) return null;
        let cur = book;
        let start = 0;
        if (typeof cur?.name === 'string' && norm(cur.name) === norm(segs[0])) start = 1;
        const out: number[] = [];
        for (let i = start; i < segs.length; i += 1) {
            const kids = Array.isArray(cur.children) ? cur.children : [];
            const idx = kids.findIndex((k: any) => k && typeof k === 'object' && typeof k.name === 'string' && norm(k.name) === norm(segs[i]));
            if (idx < 0) return null;
            out.push(idx);
            cur = kids[idx];
        }
        return out;
    } catch {
        return null;
    }
};

export const registerDdiInsertElementIpc = (options: RegisterDdiInsertElementIpcOptions): void => {
    options.ipcMain.handle(IpcInvoke.ddiInsertElement, async (_event, name: unknown, attrs: unknown, includeValue: unknown, allowExisting: unknown, explicitPath: unknown) => {
        const targetName = typeof name === 'string' ? name : '';
        if (!targetName) return { ok: false, reason: 'invalid-name' };
        const currentCodebook = cdb.getLoadedCodebook();
        if (!currentCodebook) return { ok: false, reason: 'no-codebook' };
        const entry = cdb.getDDIElement(targetName);
        if (!entry) return { ok: false, reason: 'not-found' };
        const selectedAttrs = Array.isArray(attrs) ? (attrs as unknown[]).filter((a) => typeof a === 'string') as string[] : [];
        const wantValue = includeValue === undefined ? false : Boolean(includeValue);
        const allowExistingFlag = Boolean(allowExisting);

        const chosenPath = Array.isArray(explicitPath)
            ? (explicitPath as unknown[]).filter((s) => typeof s === 'string') as string[]
            : [];
        const path = chosenPath.length
            ? chosenPath
            : (entry.allPaths && entry.allPaths.length
                ? entry.allPaths[0]
                : (entry.path && entry.path.length ? entry.path : [targetName]));

        const rootName = typeof (currentCodebook as any)?.name === 'string' ? String((currentCodebook as any).name) : 'codeBook';
        const fullPath = path[0] === rootName ? path : [rootName, ...path];
        if (fullPath.length < 2) return { ok: false, reason: 'invalid-path' };
        const parentPath = fullPath.slice(0, -1);
        const parentXpath = parentPath.join('/');
        const elementXpath = fullPath.join('/');

        let cursor: any = currentCodebook;
        let existed = false;
        let missingParent = false;
        for (let i = 1; i < fullPath.length; i += 1) {
            const nodeName = fullPath[i];
            const nextIsLeaf = i === fullPath.length - 1;
            const { child } = cdb.findChildWithIndex(cursor, nodeName);
            if (child) {
                cursor = child;
                if (nextIsLeaf) existed = true;
            } else {
                if (!nextIsLeaf) missingParent = true;
                break;
            }
        }

        if (existed && !allowExistingFlag) return { ok: false, reason: 'exists' };

        try {
            const mutations: string[] = [];
            if (missingParent) {
                mutations.push(JSON.stringify({ op: 'makePath', xpath: parentXpath }));
            }

            if (!existed) {
                const withNode: any = { name: targetName };
                if (selectedAttrs.length) {
                    withNode.attrs = Object.fromEntries(selectedAttrs.map((a) => [a, '']));
                }
                if (wantValue) withNode.value = '';
                mutations.push(JSON.stringify({ op: 'addChildren', xpath: parentXpath, with: withNode }));
            } else if (allowExistingFlag) {
                const existingAttrs = (cursor && cursor.attributes && typeof cursor.attributes === 'object')
                    ? cursor.attributes as Record<string, unknown>
                    : {};
                const attrsToAdd = selectedAttrs.filter((a) => !(a in existingAttrs));
                if (attrsToAdd.length) {
                    const attrsObj = Object.fromEntries(attrsToAdd.map((a) => [a, '']));
                    mutations.push(JSON.stringify({ op: 'addAttributes', xpath: elementXpath, attrs: attrsObj }));
                }
                const hasValue = cursor && 'value' in cursor && (cursor as any).value !== undefined && (cursor as any).value !== null;
                if (wantValue && !hasValue) {
                    mutations.push(JSON.stringify({ op: 'addContent', xpath: elementXpath, value: '' }));
                }
            }

            if (mutations.length) {
                const result = options.applyCodebookMutations(mutations);
                if (!result.ok) return mutationFailure(result);
            }

            try {
                const updated = cdb.getLoadedCodebook();
                const expandIdx = computeExpandIdx(updated as any, fullPath);
                options.safeSend(options.getMainWindow(), 'xmlcodebook', expandIdx ? { book: updated, expandIdx } : { book: updated });
            } catch (error) {
                logger.warn('failed to broadcast codebook after DDI insertion', { error });
            }
            return { ok: true };
        } catch (error) {
            return { ok: false, reason: 'apply-failed', error: errorMessage(error) };
        }
    });
};
