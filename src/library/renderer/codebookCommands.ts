import { ipcRenderer } from 'electron';

export type CodebookCommand = Record<string, unknown> | string;

export type ApplyCodebookCommandResult = {
    ok: boolean;
    reason?: string;
    error?: string;
};

export const applyCodebookCommand = async (
    cmd: CodebookCommand
): Promise<ApplyCodebookCommandResult> => {
    try {
        const payload = typeof cmd === 'string' ? cmd : JSON.stringify(cmd);
        if (!payload) return { ok: false, reason: 'invalid-command' };
        const res = await ipcRenderer.invoke('apply-codebook-command', payload);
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
