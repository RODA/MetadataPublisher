/** Manages backend restart and runtime-library diagnostics exposed to the UI. */

import * as fs from 'fs';

import type { Backend } from '../../backend';
import * as Types from '../codebook.types';
import * as metadataRBackend from '../runtime/rBackend';
import type { MetadataRCommand } from '../runtime/rCommands';

type CodebookRuntimeActionsDeps = {
    getSourcePath: () => string | null;
    loadCodebook: Types.LoadCodebook;
};

export const createCodebookRuntimeActions = (deps: CodebookRuntimeActionsDeps) => {
    const reconnectBackend = async (backend: Backend): Promise<boolean> => {
        return metadataRBackend.reconnectBackend(backend);
    };

    const reloadCurrentDatasetIntoBackend = async (
        backend: Backend
    ): Promise<Types.ReloadLoadedDatasetResult> => {
        // Recovery must use the stable session source, not the user's original
        // drop path, which may already have disappeared.
        const sourcePath = deps.getSourcePath();
        if (!sourcePath) {
            return {
                ok: false,
                reason: 'missing-source',
                error: 'No loaded dataset source path is available.',
            };
        }
        try {
            // Check readability separately so callers can distinguish a lost
            // source file from an R-side loading failure.
            await fs.promises.access(sourcePath, fs.constants.R_OK);
        } catch (error) {
            return {
                ok: false,
                reason: 'source-unreadable',
                error: error instanceof Error ? error.message : String(error),
            };
        }
        try {
            const reloaded = await deps.loadCodebook(backend, sourcePath);
            if (reloaded) return { ok: true };
            return {
                ok: false,
                reason: 'load-failed',
                error: 'Loaded dataset reload returned no codebook.',
            };
        } catch (error) {
            return {
                ok: false,
                reason: 'load-failed',
                error: error instanceof Error ? error.message : String(error),
            };
        }
    };

    const runOrRecoverLoadedDataset = async (
        backend: Backend,
        cmd: string,
        opts?: { returnValue?: boolean }
    ): Promise<unknown> => {
        return metadataRBackend.runOrRecoverLoadedDataset(
            backend,
            cmd,
            reloadCurrentDatasetIntoBackend,
            opts
        );
    };

    const runMetadataCommandOrRecoverLoadedDataset = async (
        backend: Backend,
        request: MetadataRCommand,
        fallbackCommand: string,
        opts?: { returnValue?: boolean }
    ): Promise<unknown> => {
        return metadataRBackend.runMetadataCommandOrRecoverLoadedDataset(
            backend,
            request,
            fallbackCommand,
            reloadCurrentDatasetIntoBackend,
            opts
        );
    };

    return {
        reconnectBackend,
        reloadCurrentDatasetIntoBackend,
        runMetadataCommandOrRecoverLoadedDataset,
        runOrRecoverLoadedDataset,
    };
};
