import { app, BrowserWindow, dialog } from 'electron';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { i18n } from '../../i18n';
import * as utils from '../../library/utils';
import { getBackend } from '../backend';
import { ensureBackendReady, runOrThrow } from '../backend/helpers';
import { escapeForR } from '../backend/rUtils';
import { SUPPORTED_CODEBOOK_EXTENSIONS } from './codebook.constants';
import type { DDIBundle, JsonValue } from './dditree.types';
import { getLoadedCodebook, getLoadedCodebookImportSource, getMonolang, setCodebookDirty, setLoadedCodebook, setLoadedCodebookImportSource } from './codebook';
import {
    clearVarXmlOverrides,
    getAllVarXmlOverrides,
    getLoadedCodebookSourcePath,
    getShadowXmlPath,
    getVarXmlIndex,
    setLoadedCodebookSourcePath,
    setShadowXmlPath,
    setVarXmlIndex,
} from './codebook';
import { startVarXmlIndex } from './varXmlIndex';
import { isUserActive } from './codebook';
import * as Types from './codebook.types';
import { rebuildShadowXml } from './shadowXml';
import { spliceTopLevelSection } from './ddiXmlSplice';

const decodeDDIBundle: Types.DecodeDDIBundle = (value) => {
    if (!value || typeof value !== 'object') return null;
    const obj = value as Record<string, unknown>;
    if (!('tree' in obj) || !('elements' in obj)) return null;
    return value as DDIBundle;
};

const decodeStringArray: Types.DecodeStringArray = (value) => {
    return Array.isArray(value) ? (value as string[]) : [];
};

export const loadCodebook: Types.LoadCodebook = async (backend, hostFilePath) => {
    const ready = await ensureBackendReady(backend);
    if (!ready) return null;

    try {
        let filePath = hostFilePath;

        if (backend.capabilities.supportsHostMounts) {
            if (!backend.mount) {
                throw new Error('Backend does not support host mounts');
            }
            const dirname = path.dirname(hostFilePath);
            const filename = path.basename(hostFilePath);
            await backend.mount({ what: dirname, where: '/hostfile' });
            filePath = `/hostfile/${filename}`;
        }

        const initCmd = `codeBook <- DDIwR::getCodebook("${escapeForR(filePath)}", ignore = "dataDscr", dataset = TRUE)`;
        await runOrThrow(backend, initCmd, { returnValue: false });
        // Keep track of the source file path so we can lazily hydrate variable-level
        // documentation subtrees (qstnLit, txt, concept, etc.) from XML when needed.
        await runOrThrow(
            backend,
            `set_codebook_source_path("${escapeForR(filePath)}")`,
            { returnValue: false }
        );
        const normalized = await runOrThrow(backend, 'normalize_codebook(codeBook)');
        return normalized as JsonValue;
    } catch {
        return null;
    }
};

export const loadDDIBundle: Types.LoadDDIBundle = async (backend) => {
    if (backend.mode !== 'nativer') return null;
    const ready = await ensureBackendReady(backend);
    if (!ready) return null;

    try {
        const bundle = await runOrThrow(backend, 'ddi_tree_elements()');
        return decodeDDIBundle(bundle);
    } catch {
        return null;
    }
};

export const listVariableNames: Types.ListVariableNames = async (backend) => {
    const ready = await ensureBackendReady(backend);
    if (!ready) return [];

    try {
        const result = await runOrThrow(backend, 'variable_names()');
        return decodeStringArray(result);
    } catch {
        return [];
    }
};

export const listVariableMetadata: Types.ListVariableMetadata = async (backend) => {
    const ready = await ensureBackendReady(backend);
    if (!ready) return [];

    try {
        const result = await runOrThrow(backend, 'list_variables()');
        return Array.isArray(result) ? result : [];
    } catch {
        return [];
    }
};

export const describeVariable: Types.DescribeVariable = async (
    backend,
    name,
    weightVariableName
) => {
    const ready = await ensureBackendReady(backend);
    if (!ready) return null;

    try {
        const wt = weightVariableName ? ('"' + escapeForR(weightVariableName) + '"') : 'NULL';
        const command = `describe_variable("${escapeForR(name)}", wt = ${wt})`;
        const result = await runOrThrow(backend, command);
        return result ?? null;
    } catch {
        return null;
    }
};

export const updateVariableMeta: Types.UpdateVariableMeta = async (backend, name, patch) => {
    const ready = await ensureBackendReady(backend);
    if (!ready) return { ok: false, error: 'backend-not-ready' };

    try {
        const patchJson = escapeForR(JSON.stringify(patch ?? {}));
        const command = `update_variable_meta("${escapeForR(name)}", "${patchJson}")`;
        const result = await runOrThrow(backend, command);
        if (result && typeof result === 'object' && (result as any).ok === true) {
            const nextName = (result as any).name;
            return { ok: true, name: typeof nextName === 'string' ? nextName : undefined };
        }
        return { ok: true };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false, error: message };
    }
};

export const updateVariableCategories: Types.UpdateVariableCategories = async (backend, name, payload) => {
    const ready = await ensureBackendReady(backend);
    if (!ready) return { ok: false, error: 'backend-not-ready' };

    try {
        const json = escapeForR(JSON.stringify(payload ?? {}));
        const command = `update_variable_categories("${escapeForR(name)}", "${json}")`;
        const result = await runOrThrow(backend, command);
        if (result && typeof result === 'object' && (result as any).ok === true) return { ok: true };
        return { ok: true };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false, error: message };
    }
};

export const updateVariableDocState: Types.UpdateVariableDocState = async (backend, name, docState) => {
    const ready = await ensureBackendReady(backend);
    if (!ready) return { ok: false, error: 'backend-not-ready' };

    try {
        const json = escapeForR(JSON.stringify(docState ?? {}));
        const command = `update_variable_doc_state("${escapeForR(name)}", "${json}")`;
        const result = await runOrThrow(backend, command);
        if (result && typeof result === 'object' && (result as any).ok === true) return { ok: true };
        return { ok: true };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false, error: message };
    }
};

export const applyCodebookCommand: Types.ApplyCodebookCommand = async (backend, cmdJson) => {
    const ready = await ensureBackendReady(backend);
    if (!ready) return { ok: false, error: 'backend-not-ready', updated: null };

    try {
        const payload = escapeForR(cmdJson);
        await runOrThrow(backend, `apply_cmd("${payload}")`, { returnValue: false });
        const normalized = await runOrThrow(backend, 'normalize_codebook(codeBook)');
        return { ok: true, updated: normalized as JsonValue };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false, error: message, updated: null };
    }
};

export const applyVariableDocCommand = async (backend: any, name: string, cmdJson: string) => {
    const ready = await ensureBackendReady(backend);
    if (!ready) return { ok: false, error: 'backend-not-ready', updated: null };

    try {
        const payload = escapeForR(cmdJson);
        const v = escapeForR(name);
        await runOrThrow(backend, `apply_variable_doc_cmd("${v}", "${payload}")`, { returnValue: false });
        const normalized = await runOrThrow(backend, 'normalize_codebook(codeBook)');
        return { ok: true, updated: normalized as JsonValue };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false, error: message, updated: null };
    }
};

export const applyVariableDocCommandToFragmentB64 = async (
    backend: any,
    name: string,
    varB64: string,
    xmlns: string,
    cmdJson: string
) => {
    const ready = await ensureBackendReady(backend);
    if (!ready) return { ok: false, error: 'backend-not-ready' };

    try {
        const n = escapeForR(name || '');
        const v = escapeForR(varB64 || '');
        const ns = escapeForR(xmlns || '');
        const c = escapeForR(cmdJson || '');
        const result = await runOrThrow(
            backend,
            `apply_variable_doc_cmd_to_fragment_b64("${n}", "${v}", "${ns}", "${c}")`
        );
        if (!result || typeof result !== 'object') return { ok: false, error: 'invalid-response' };
        const obj = result as any;
        const out = typeof obj.var_b64 === 'string' ? obj.var_b64 : '';
        if (!out) return { ok: false, error: 'missing-var' };
        return { ok: true, varB64: out };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false, error: message };
    }
};

export const applyVariableMetaToFragmentB64 = async (
    backend: any,
    name: string,
    varB64: string,
    xmlns: string,
    patchJson: string
) => {
    const ready = await ensureBackendReady(backend);
    if (!ready) return { ok: false, error: 'backend-not-ready' };

    try {
        const n = escapeForR(name || '');
        const v = escapeForR(varB64 || '');
        const ns = escapeForR(xmlns || '');
        const p = escapeForR(patchJson || '');
        const result = await runOrThrow(
            backend,
            `apply_variable_meta_to_fragment_b64("${n}", "${v}", "${ns}", "${p}")`
        );
        if (!result || typeof result !== 'object') return { ok: false, error: 'invalid-response' };
        const obj = result as any;
        const out = typeof obj.var_b64 === 'string' ? obj.var_b64 : '';
        if (!out) return { ok: false, error: 'missing-var' };
        return { ok: true, varB64: out };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false, error: message };
    }
};

export const applyVariableCategoriesToFragmentB64 = async (
    backend: any,
    name: string,
    varB64: string,
    xmlns: string,
    categoriesJson: string
) => {
    const ready = await ensureBackendReady(backend);
    if (!ready) return { ok: false, error: 'backend-not-ready' };

    try {
        const n = escapeForR(name || '');
        const v = escapeForR(varB64 || '');
        const ns = escapeForR(xmlns || '');
        const c = escapeForR(categoriesJson || '');
        const result = await runOrThrow(
            backend,
            `apply_variable_categories_to_fragment_b64("${n}", "${v}", "${ns}", "${c}")`
        );
        if (!result || typeof result !== 'object') return { ok: false, error: 'invalid-response' };
        const obj = result as any;
        const out = typeof obj.var_b64 === 'string' ? obj.var_b64 : '';
        if (!out) return { ok: false, error: 'missing-var' };
        return { ok: true, varB64: out };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false, error: message };
    }
};

export const hydrateVariableFromFragment = async (
    backend: any,
    name: string,
    varXml: string,
    xmlns: string
) => {
    const ready = await ensureBackendReady(backend);
    if (!ready) return { ok: false, error: 'backend-not-ready', updated: null };

    try {
        const n = escapeForR(name);
        const x = escapeForR(varXml);
        const ns = escapeForR(xmlns || '');
        await runOrThrow(
            backend,
            `hydrate_variable_from_fragment("${n}", "${x}", "${ns}")`,
            { returnValue: false }
        );
        const normalized = await runOrThrow(backend, 'normalize_codebook(codeBook)');
        return { ok: true, updated: normalized as JsonValue };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false, error: message, updated: null };
    }
};

export const hydrateVariableFromFragmentVoid = async (
    backend: any,
    name: string,
    varXml: string,
    xmlns: string
) => {
    const ready = await ensureBackendReady(backend);
    if (!ready) return { ok: false, error: 'backend-not-ready' };

    try {
        const n = escapeForR(name);
        const x = escapeForR(varXml);
        const ns = escapeForR(xmlns || '');
        await runOrThrow(
            backend,
            `hydrate_variable_from_fragment("${n}", "${x}", "${ns}")`,
            { returnValue: false }
        );
        return { ok: true };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false, error: message };
    }
};

export const persistVarHashesJsonVoid = async (backend: any, hashesJson: string) => {
    // Deprecated: previous approach persisted internal hashes into fileDscr/notes[@type="mp_var_hashes"].
    // Kept as a stub for compatibility; no-op by design.
    return { ok: true };
};

type CodebookActionsDeps = {
    getMainWindow: () => BrowserWindow | null;
    dropTempDir: string;
};

let bgIndexAbort: { aborted: boolean } | null = null;
let bgIndexStartTimer: ReturnType<typeof setTimeout> | null = null;
let shadowRebuildInFlight: Promise<void> | null = null;
let shadowRebuildPending = false;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const readFragment = async (filePath: string, start: number, end: number): Promise<string> => {
    const len = Math.max(0, end - start);
    const fh = await fs.promises.open(filePath, 'r');
    try {
        const buf = Buffer.alloc(len);
        await fh.read(buf, 0, len, start);
        return buf.toString('utf8');
    } finally {
        await fh.close();
    }
};

const makeShadowPathForSource = (sourcePath: string): string => {
    const base = path.basename(sourcePath || 'codebook.xml').replace(/[^\w.-]+/g, '_');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dir = path.join(app.getPath('userData'), 'shadowXml');
    return path.join(dir, `${base}.${stamp}.shadow.xml`);
};

const makeStableImportCopyPath = (sourcePath: string): string => {
    const base = path.basename(sourcePath || 'codebook.xml').replace(/[^\w.-]+/g, '_');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dir = path.join(app.getPath('userData'), 'imports');
    return path.join(dir, `${base}.${stamp}.import.xml`);
};

export type VarSignalsBatchItem = { name: string; xml: string };

export const updateDatasetVarSignalsBatchVoid = async (
    backend: any,
    xmlns: string,
    items: VarSignalsBatchItem[]
) => {
    if (!items.length) return;
    try {
        const payload = escapeForR(JSON.stringify({ xmlns: xmlns || '', vars: items }));
        await runOrThrow(
            backend,
            `update_dataset_var_signals_batch("${payload}")`,
            { returnValue: false }
        );
    } catch {
        // ignore; best-effort background task
    }
};

const startBackgroundIndexAndSignals = (hostFilePath: string) => {
    // Abort previous run if any
    if (bgIndexAbort) bgIndexAbort.aborted = true;
    const token = { aborted: false };
    bgIndexAbort = token;

    const index = ((): ReturnType<typeof startVarXmlIndex> | null => {
        try { return startVarXmlIndex(hostFilePath); } catch { return null; }
    })();
    if (!index) return;
    setVarXmlIndex(index);

    const backend = getBackend();
    const names: string[] = [];

    const run = async () => {
        // Wait for some entries to appear; index is filled incrementally.
        for (let tries = 0; tries < 50 && !token.aborted; tries += 1) {
            const current = Array.from(index.vars.keys());
            if (current.length) {
                names.push(...current);
                break;
            }
            await sleep(100);
        }

        const batch: VarSignalsBatchItem[] = [];
        let lastFlushAt = Date.now();
        const flush = async (force = false) => {
            if (!batch.length) return;
            const now = Date.now();
            if (!force) {
                // Keep the UI responsive: do small batches during idle gaps.
                if (now - lastFlushAt < 1800 && batch.length < 20) return;
            }
            const items = batch.splice(0, batch.length);
            lastFlushAt = now;
            await updateDatasetVarSignalsBatchVoid(backend, index.xmlns || '', items);
        };

        // Iterate until the index finishes and we've processed everything discovered.
        let cursor = 0;
        while (!token.aborted) {
            // Pull new names discovered by the stream.
            const current = Array.from(index.vars.keys());
            if (current.length > names.length) {
                names.push(...current.slice(names.length));
            }

            if (cursor >= names.length) {
                if (index.ready) break;
                await sleep(150);
                continue;
            }

            if (isUserActive(1200)) {
                await sleep(200);
                continue;
            }

            const varName = names[cursor++];
            const entry = index.vars.get(varName);
            if (!entry) continue;

            try {
                const xml = await readFragment(index.filePath, entry.start, entry.end);
                batch.push({ name: varName, xml });
                await flush(false);
            } catch {
                // ignore; continue
            }
        }

        if (!token.aborted) await flush(true);
    };

    void run();
};

const scheduleBackgroundIndexAndSignals = (hostFilePath: string, delayMs = 10000) => {
    if (bgIndexStartTimer) {
        clearTimeout(bgIndexStartTimer);
        bgIndexStartTimer = null;
    }
    const filePath = String(hostFilePath || '');
    if (!filePath) return;
    bgIndexStartTimer = setTimeout(() => {
        bgIndexStartTimer = null;
        startBackgroundIndexAndSignals(filePath);
    }, Math.max(0, Number(delayMs) || 0));
};

export const rebuildShadowXmlFromState = async () => {
    const sourcePath = getLoadedCodebookSourcePath();
    const shadowPath = getShadowXmlPath();
    const index = getVarXmlIndex();
    const overrides = getAllVarXmlOverrides();
    if (!sourcePath || !shadowPath || !index) {
        return { ok: false, error: 'missing-state' as const };
    }
    try {
        await rebuildShadowXml({
            sourcePath,
            outPath: shadowPath,
            index,
            overrides,
            shouldPause: () => isUserActive(1200),
        });
        return { ok: true as const };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false as const, error: message };
    }
};

const getCodebookSectionXmlB64 = async (backend: any, section: string) => {
    const ready = await ensureBackendReady(backend);
    if (!ready) return { ok: false as const, error: 'backend-not-ready' };
    try {
        const s = escapeForR(section || '');
        const result = await runOrThrow(backend, `get_codebook_section_xml_b64("${s}")`);
        if (!result || typeof result !== 'object') return { ok: false as const, error: 'invalid-response' };
        const obj = result as any;
        const xmlB64 = (typeof obj.xml_b64 === 'string') ? obj.xml_b64 : null;
        return { ok: true as const, xmlB64 };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false as const, error: message };
    }
};

export const getVariableXmlB64 = async (backend: any, variableName: string) => {
    const ready = await ensureBackendReady(backend);
    if (!ready) return { ok: false as const, error: 'backend-not-ready' };
    try {
        const v = escapeForR(variableName || '');
        const result = await runOrThrow(backend, `get_variable_xml_b64("${v}")`);
        if (!result || typeof result !== 'object') return { ok: false as const, error: 'invalid-response' };
        const obj = result as any;
        const varB64 = (typeof obj.var_b64 === 'string') ? obj.var_b64 : null;
        return { ok: true as const, varB64 };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false as const, error: message };
    }
};

export const exportDdiXmlToPath = async (backend: any, outPath: string) => {
    const sourcePath = getLoadedCodebookSourcePath();
    const shadowPath = getShadowXmlPath();
    const index = getVarXmlIndex();
    const overrides = getAllVarXmlOverrides();
    if (!outPath) return { ok: false as const, error: 'no-target' };

    // "New" / untitled codebook: export directly from the in-memory R codeBook.
    if (!sourcePath) {
        try {
            const result = await runOrThrow(backend, 'get_codebook_xml_b64()');
            if (!result || typeof result !== 'object') return { ok: false as const, error: 'invalid-response' };
            const obj = result as any;
            const xmlB64 = (typeof obj.xml_b64 === 'string') ? obj.xml_b64 : null;
            if (!xmlB64) return { ok: false as const, error: 'missing-xml' };
            const xml = Buffer.from(xmlB64, 'base64').toString('utf8');
            await fs.promises.writeFile(outPath, xml, 'utf8');
            return { ok: true as const };
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            return { ok: false as const, error: message };
        }
    }

    // Ensure the shadow file exists and includes latest var overrides (force: ignore pause gating).
    if (shadowPath && index) {
        try {
            await rebuildShadowXml({
                sourcePath,
                outPath: shadowPath,
                index,
                overrides,
                shouldPause: () => false,
            });
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            return { ok: false as const, error: message };
        }
    } else {
        // If we have var overrides but no index/shadow, exporting would lose edits.
        if (overrides.size > 0) return { ok: false as const, error: 'shadow-not-ready' };
    }

    const basePath = (shadowPath && index) ? shadowPath : sourcePath;
    await fs.promises.copyFile(basePath, outPath);

    // Patch non-dataDscr sections from the R codeBook into the exported XML text.
    // This avoids forcing full variable hydration in R.
    let xml = await fs.promises.readFile(outPath, 'utf8');
    const order = ['docDscr', 'stdyDscr', 'fileDscr', 'dataDscr', 'otherMat'];
    const sections = ['docDscr', 'stdyDscr', 'fileDscr', 'otherMat'];

    for (const section of sections) {
        const res = await getCodebookSectionXmlB64(backend, section);
        if (!res.ok) continue;
        if (!res.xmlB64) continue;
        const sectionXml = Buffer.from(res.xmlB64, 'base64').toString('utf8');
        if (!sectionXml || !sectionXml.trim()) continue;
        xml = spliceTopLevelSection({ xml, section, sectionXml, order });
    }

    await fs.promises.writeFile(outPath, xml, 'utf8');
    return { ok: true as const };
};

export const scheduleShadowRebuild = () => {
    shadowRebuildPending = true;
    if (shadowRebuildInFlight) return;
    shadowRebuildInFlight = (async () => {
        try {
            while (shadowRebuildPending) {
                shadowRebuildPending = false;
                await rebuildShadowXmlFromState();
            }
        } finally {
            shadowRebuildInFlight = null;
        }
    })();
};

export const createCodebookActions = (deps: CodebookActionsDeps) => {
    const getWindow = () => {
        const win = deps.getMainWindow();
        if (win && !win.isDestroyed()) return win;
        return null;
    };

    const broadcastMonolang = () => {
        try {
            BrowserWindow.getAllWindows().forEach((win) => {
                if (!win.isDestroyed()) {
                    win.webContents.send('monolangChanged', getMonolang());
                }
            });
        } catch {}
    };

    const dumpLoadedCodebook = async (label = 'loaded-codebook'): Promise<string | null> => {
        const current = getLoadedCodebook();
        if (!current) return null;
        try {
            const json = JSON.stringify(current, null, 2);
            const p = await utils.writeDiagnosticFile(label, json, deps.dropTempDir);
            const win = getWindow();
            win?.webContents.send('consolog', '[codebookActions] dumped loaded codebook to: ' + p);
            return p;
        } catch (err) {
            try { console.error('[codebookActions] failed to dump loaded codebook', err); } catch {}
            return null;
        }
    };

    const loadCodebookFile = async (hostFilePath: string) => {
        if (!utils.isSupportedFile(hostFilePath, SUPPORTED_CODEBOOK_EXTENSIONS)) {
            dialog.showErrorBox(
                i18n.t('messages.load.failed'),
                i18n.t('messages.load.unsupported')
            );
            return;
        }

        const win = getWindow();
        if (win) {
            try {
                const fname = path.basename(hostFilePath || '');
                const msg = fname ? `${i18n.t('page.main.loader')} ${fname}` : i18n.t('page.main.loader');
                win.webContents.send('addCover', msg);
            } catch {
                win.webContents.send('addCover', i18n.t('page.main.loader'));
            }
        }

        try {
            // If the caller might delete the file (ex. drop temp dir), create a durable copy and treat it as source.
            let stableSourcePath = hostFilePath;
            try {
                if (hostFilePath.startsWith(deps.dropTempDir)) {
                    const p = makeStableImportCopyPath(hostFilePath);
                    await fs.promises.mkdir(path.dirname(p), { recursive: true });
                    await fs.promises.copyFile(hostFilePath, p);
                    stableSourcePath = p;
                }
            } catch {
                stableSourcePath = hostFilePath;
            }

            const backend = getBackend();
            const codebook = await loadCodebook(backend, hostFilePath);
            if (!codebook) {
                // Do not fall back automatically; user can switch explicitly.
                return;
            }
            setLoadedCodebook(codebook);
            setLoadedCodebookSourcePath(stableSourcePath);
            setCodebookDirty(false);
            // Reset shadow/override state for the newly loaded codebook.
            clearVarXmlOverrides();
            const shadowPath = makeShadowPathForSource(stableSourcePath);
            setShadowXmlPath(shadowPath);
            // Keep a shadow XML file ready for export.
            try {
                await fs.promises.mkdir(path.dirname(shadowPath), { recursive: true });
                await fs.promises.copyFile(stableSourcePath, shadowPath);
            } catch {
                setShadowXmlPath(null);
            }
            // Background: delay var index/signals so early variable metadata prefetch
            // gets backend priority right after load.
            scheduleBackgroundIndexAndSignals(stableSourcePath, 10000);
            broadcastMonolang();
            if (win && !win.isDestroyed()) {
                win.webContents.send('xmlcodebook', getLoadedCodebook());
            }
        } finally {
            if (win && !win.isDestroyed()) {
                win.webContents.send('removeCover');
            }
        }
    };

    const promptLoadCodebook = async (): Promise<void> => {
        const win = getWindow();
        if (!win) return;
        const { canceled, filePaths } = await dialog.showOpenDialog(win, {
            title: i18n.t('menu.file.loadtitle'),
            filters: [
                {
                    name: i18n.t('menu.file.loadfilter'),
                    extensions: SUPPORTED_CODEBOOK_EXTENSIONS,
                },
            ],
            properties: ['openFile']
        });
        if (canceled || !filePaths || filePaths.length === 0) return;
        const filePath = filePaths[0];
        // Remember load source so export default directory can follow UX expectations.
        try { setLoadedCodebookImportSource('menu'); } catch {}
        await loadCodebookFile(filePath);
    };

    const promptExportDDIXml = async (): Promise<void> => {
        const win = getWindow();
        if (!win) return;
        // Commit any in-progress inline edit before export (change+blur), so
        // Documentation/Variables drafts are materialized to backend state.
        try {
            await win.webContents.executeJavaScript(
                `(() => {
                    try {
                        const a = document.activeElement;
                        if (!a) return true;
                        try { a.dispatchEvent(new Event('change', { bubbles: true })); } catch {}
                        try { a.blur(); } catch {}
                        return true;
                    } catch { return false; }
                })()`,
                true
            );
        } catch {}
        const sourcePath = getLoadedCodebookSourcePath();
        const codebook = getLoadedCodebook();
        if (!codebook) {
            dialog.showErrorBox(i18n.t('messages.export.failed'), i18n.t('messages.export.nocodebook'));
            return;
        }

        const defaultBase = path.basename(sourcePath || 'codeBook.xml');
        const defaultName = defaultBase.toLowerCase().endsWith('.xml')
            ? defaultBase.replace(/\.xml$/i, '.export.xml')
            : `${defaultBase}.export.xml`;

        const importSource = getLoadedCodebookImportSource();
        const defaultDir = (importSource === 'menu' && sourcePath)
            ? path.dirname(sourcePath)
            : os.homedir();

        const { canceled, filePath } = await dialog.showSaveDialog(win, {
            title: i18n.t('menu.file.exportddititle'),
            defaultPath: path.join(defaultDir, defaultName),
            filters: [{ name: i18n.t('menu.file.exportddifilter'), extensions: ['xml'] }],
        });
        if (canceled || !filePath) return;

        try {
            const res = await exportDdiXmlToPath(getBackend(), filePath);
            if (!res.ok) {
                const msg = typeof (res as any).error === 'string' ? (res as any).error : i18n.t('messages.export.failed');
                dialog.showErrorBox(i18n.t('messages.export.failed'), msg);
                return;
            }
            setCodebookDirty(false);
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            dialog.showErrorBox(i18n.t('messages.export.failed'), msg);
        }
    };

    const newCodebook = async (): Promise<void> => {
        const win = getWindow();
        if (win) {
            try { win.webContents.send('addCover', i18n.t('menu.file.new')); } catch {}
        }

        try {
            if (bgIndexStartTimer) {
                clearTimeout(bgIndexStartTimer);
                bgIndexStartTimer = null;
            }
            if (bgIndexAbort) bgIndexAbort.aborted = true;
            const backend = getBackend();
            const ready = await ensureBackendReady(backend);
            if (!ready) return;

            await runOrThrow(backend, 'reset_codebook()', { returnValue: false });
            const normalized = await runOrThrow(backend, 'normalize_codebook(codeBook)');

            setLoadedCodebook(normalized as JsonValue);
            setLoadedCodebookSourcePath(null);
            setLoadedCodebookImportSource('unknown');
            setCodebookDirty(false);
            clearVarXmlOverrides();
            setShadowXmlPath(null);
            setVarXmlIndex(null);

            broadcastMonolang();

            try {
                BrowserWindow.getAllWindows().forEach((w) => {
                    if (!w.isDestroyed()) w.webContents.send('xmlcodebook', getLoadedCodebook());
                });
            } catch {}
        } finally {
            if (win && !win.isDestroyed()) {
                try { win.webContents.send('removeCover'); } catch {}
            }
        }
    };

    return {
        broadcastMonolang,
        dumpLoadedCodebook,
        loadCodebookFile,
        newCodebook,
        promptLoadCodebook,
        promptExportDDIXml,
    };
};
