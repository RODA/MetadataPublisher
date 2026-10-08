/** Retains exact dataset bytes outside R while a replacement may restart the runtime. */

import type { Backend, BackendRunResult } from '../../backend';
import { setDatasetOriginCommand, setDatasetOriginRequest } from './rCommands';

export type DatasetCheckpoint = { restore: () => Promise<void> };
export class DatasetRecoveryError extends Error {}

type PendingRecovery = { restore: () => Promise<void>; running?: Promise<void> };
const pending = new WeakMap<Backend, PendingRecovery>();

export const retainDatasetRecovery = (backend: Backend, restore: () => Promise<void>): void => {
    if (pending.has(backend)) throw new DatasetRecoveryError('Previous dataset recovery is still pending.');
    pending.set(backend, { restore });
};

export const recoverPendingDataset = async (backend: Backend): Promise<void> => {
    const recovery = pending.get(backend);
    if (!recovery) return;
    if (!recovery.running) {
        recovery.running = Promise.resolve().then(recovery.restore).then(() => {
            pending.delete(backend);
        }).catch((error) => {
            // Retain the snapshot and pause until a later command can recover.
            recovery.running = undefined;
            throw new DatasetRecoveryError(`Previous data could not be restored: ${error instanceof Error ? error.message : String(error)}`);
        });
    }
    await recovery.running;
};

const requireSuccess = (result: BackendRunResult): void => {
    if (!result.ok || (result.result && typeof result.result === 'object' && (result.result as { ok?: unknown }).ok === false)) {
        throw new Error(result.error || 'Dataset checkpoint command failed.');
    }
};

export const captureDatasetCheckpoint = async (backend: Backend): Promise<DatasetCheckpoint> => {
    await recoverPendingDataset(backend);
    if (!backend.getEmbeddedDataset || !backend.loadEmbeddedDataset) {
        throw new Error('This backend cannot preserve the current dataset during loading.');
    }
    const origin = await backend.run('get_dataset_origin()');
    requireSuccess(origin);
    if (!['xml', 'foreign', 'unknown'].includes(String(origin.result))) {
        throw new Error('Dataset origin checkpoint is invalid.');
    }
    const saved = await backend.getEmbeddedDataset();
    if (!saved.ok) throw new Error(saved.error);
    const chunks: Uint8Array[] = [];
    const reader = saved.stream.getReader();
    let completed = false;
    try {
        while (true) {
            const next = await reader.read();
            if (next.done) break;
            // The native reader and browser transfer may reuse their buffers.
            chunks.push(next.value.slice());
        }
        completed = true;
    } finally {
        if (!completed) { try { await reader.cancel(); } catch {} }
        reader.releaseLock();
    }
    return {
        restore: async () => {
            const stream = new ReadableStream<Uint8Array>({
                start(controller) {
                    for (const chunk of chunks) controller.enqueue(chunk.slice());
                    controller.close();
                },
            });
            requireSuccess(await backend.loadEmbeddedDataset!(stream));
            const request = setDatasetOriginRequest(String(origin.result));
            requireSuccess(await (backend.runMetadataCommand
                ? backend.runMetadataCommand(request, { returnValue: false })
                : backend.run(setDatasetOriginCommand(String(origin.result)), { returnValue: false })));
        },
    };
};
