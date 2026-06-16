import { invokeTypedMain } from '../../transport/electron/rendererIpc';
import type { ApplyCodebookCommandResult } from '../../transport/ipcContracts';
import { IpcInvoke } from '../../transport/ipcRoutes';

export type CodebookCommand = Record<string, unknown> | string;

export const applyCodebookCommand = async (
    cmd: CodebookCommand
): Promise<ApplyCodebookCommandResult> => {
    try {
        const payload = typeof cmd === 'string' ? cmd : JSON.stringify(cmd);
        if (!payload) return { ok: false, reason: 'invalid-command' };
        const res = await invokeTypedMain(IpcInvoke.applyCodebookCommand, payload);
        if (res && typeof res === 'object' && 'ok' in res) {
            const result = res as ApplyCodebookCommandResult;
            if (!result.ok) {
                try { console.error('[codebook] apply command failed', result); } catch {}
            }
            return result;
        }
        return { ok: false, reason: 'invalid-response' };
    } catch {
        try { console.error('[codebook] apply command failed', { reason: 'apply-failed' }); } catch {}
        return { ok: false, reason: 'apply-failed' };
    }
};

export const applyVariableDocCommand = async (
    variableName: string,
    cmd: CodebookCommand
): Promise<ApplyCodebookCommandResult> => {
    try {
        const payload = typeof cmd === 'string' ? cmd : JSON.stringify(cmd);
        if (!variableName || !payload) return { ok: false, reason: 'invalid-command' };
        const res = await invokeTypedMain(IpcInvoke.applyVariableDocCommand, String(variableName), payload);
        if (res && typeof res === 'object' && 'ok' in res) {
            const result = res as ApplyCodebookCommandResult;
            if (!result.ok) {
                try { console.error('[codebook] apply variable doc command failed', result); } catch {}
            }
            return result;
        }
        return { ok: false, reason: 'invalid-response' };
    } catch {
        try { console.error('[codebook] apply variable doc command failed', { reason: 'apply-failed' }); } catch {}
        return { ok: false, reason: 'apply-failed' };
    }
};
