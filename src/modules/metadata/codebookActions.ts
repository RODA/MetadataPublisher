import { BrowserWindow, dialog } from 'electron';
import * as path from 'path';
import { i18n } from '../../i18n';
import * as utils from '../../library/utils';
import { getBackend } from '../backend';
import { ensureBackendReady, runOrThrow } from '../backend/helpers';
import { escapeForR } from '../backend/rUtils';
import { SUPPORTED_CODEBOOK_EXTENSIONS } from './codebook.constants';
import type { DDIBundle, JsonValue } from './dditree.types';
import { getLoadedCodebook, getMonolang, setLoadedCodebook } from './codebook';
import * as Types from './codebook.types';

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
            console.log('[codebookActions] mounting host directory', dirname);
            await backend.mount({ what: dirname, where: '/hostfile' });
            filePath = `/hostfile/${filename}`;
        }

        console.log('[codebookActions] loading codebook via backend', hostFilePath);
        const initCmd = `codeBook <- getCodebook("${escapeForR(filePath)}", ignore = "dataDscr", dataset = TRUE)`;
        await runOrThrow(backend, initCmd, { returnValue: false });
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

type CodebookActionsDeps = {
    getMainWindow: () => BrowserWindow | null;
    dropTempDir: string;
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
            const backend = getBackend();
            const codebook = await loadCodebook(backend, hostFilePath);
            if (!codebook) {
                // Do not fall back automatically; user can switch explicitly.
                return;
            }
            setLoadedCodebook(codebook);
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
        await loadCodebookFile(filePath);
    };

    return {
        broadcastMonolang,
        dumpLoadedCodebook,
        loadCodebookFile,
        promptLoadCodebook,
    };
};
