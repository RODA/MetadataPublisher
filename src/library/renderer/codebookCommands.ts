/** Typed renderer commands for mutating codebook and variable documentation state. */

import { invokeTypedMain } from '../../transport/appClient';
import { createLogger } from '../logger';
import type { ApplyCodebookCommandResult } from '../../transport/ipcContracts';
import { IpcInvoke } from '../../transport/ipcRoutes';

const logger = createLogger('renderer:codebook');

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
                logger.error('apply codebook command failed', { result });
            }
            return result;
        }
        return { ok: false, reason: 'invalid-response' };
    } catch {
        logger.error('apply codebook command failed', { reason: 'apply-failed' });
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
                logger.error('apply variable doc command failed', { result });
            }
            return result;
        }
        return { ok: false, reason: 'invalid-response' };
    } catch {
        logger.error('apply variable doc command failed', { reason: 'apply-failed' });
        return { ok: false, reason: 'apply-failed' };
    }
};
