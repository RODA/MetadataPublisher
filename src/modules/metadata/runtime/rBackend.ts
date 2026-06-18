import type { Backend } from '../../backend';
import type { BackendRunResult } from '../../backend/types';
import type { DDIBundle } from '../dditree.types';
import * as Types from '../codebook.types';
import {
    describeVariableRequest,
    describeVariableCommand,
    describeVariableStatsRequest,
    describeVariableStatsCommand,
    getVariableMetadataBatchRequest,
    getVariableMetadataBatchCommand,
    getVariableMetadataOneRequest,
    getVariableMetadataOneCommand,
    listVariableNamesRequest,
    listVariableNamesCommand,
    loadDdiBundleRequest,
    loadDdiBundleCommand,
    updateVariableCategoriesRequest,
    updateVariableCategoriesCommand,
    updateVariableDocStateRequest,
    updateVariableDocStateCommand,
    updateVariableMetaRequest,
    updateVariableMetaCommand,
    type MetadataRCommand,
} from './rCommands';

export type LoadedDatasetReloader = (backend: Backend) => Promise<boolean>;

export const ensureBackendReadyNoUi = async (backend: Backend): Promise<boolean> => {
    try {
        const init = await backend.ensureReady();
        return init === 'ready';
    }
    catch {
        return false;
    }
};

export const runOrThrowNoUi = async (
    backend: Backend,
    cmd: string,
    opts?: { returnValue?: boolean }
): Promise<unknown> => {
    const result: BackendRunResult = await backend.run(cmd, {
        returnValue: opts?.returnValue
    }).catch((error) => {
        const message = error instanceof Error ? error.message : String(error);

        return {
            ok: false,
            error: message
        };
    });

    if (!result.ok) {
        throw new Error(String(result.error ?? 'Backend error'));
    }

    return result.result;
};

export const runMetadataCommandOrThrowNoUi = async (
    backend: Backend,
    request: MetadataRCommand,
    fallbackCommand: string,
    opts?: { returnValue?: boolean }
): Promise<unknown> => {
    if (!backend.runMetadataCommand) {
        return runOrThrowNoUi(backend, fallbackCommand, opts);
    }

    const result: BackendRunResult = await backend.runMetadataCommand(request, {
        returnValue: opts?.returnValue
    }).catch((error) => {
        const message = error instanceof Error ? error.message : String(error);

        return {
            ok: false,
            error: message
        };
    });

    if (!result.ok) {
        throw new Error(String(result.error ?? 'Backend error'));
    }

    return result.result;
};

export const decodeDDIBundle: Types.DecodeDDIBundle = (value) => {
    if (!value || typeof value !== 'object') return null;
    const obj = value as Record<string, unknown>;
    if (!('tree' in obj) || !('elements' in obj)) return null;

    return value as DDIBundle;
};

export const decodeStringArray: Types.DecodeStringArray = (value) => {
    return Array.isArray(value) ? (value as string[]) : [];
};

export const reconnectBackend = async (backend: Backend): Promise<boolean> => {
    try {
        if (typeof backend.restart === 'function') {
            return await backend.restart() === 'ready';
        }

        return await ensureBackendReadyNoUi(backend);
    }
    catch {
        return false;
    }
};

const isRecoverableBackendError = function(error: unknown): boolean {
    const message = String(error instanceof Error ? error.message : error).toLowerCase();

    return [
        'backend not ready',
        'session terminated',
        'session stopped',
        'session is not initialized',
        'failed to send expression',
        'data processing component',
        'object \'dataset\' not found',
        'object "dataset" not found',
        'dataset not found'
    ].some((part) => {
        return message.includes(part);
    });
};

export const runOrRecoverLoadedDataset = async (
    backend: Backend,
    cmd: string,
    reloadLoadedDataset: LoadedDatasetReloader,
    opts?: { returnValue?: boolean }
): Promise<unknown> => {
    try {
        return await runOrThrowNoUi(backend, cmd, opts);
    }
    catch (firstError) {
        if (!isRecoverableBackendError(firstError)) {
            throw firstError;
        }

        const reconnected = await reconnectBackend(backend);
        if (!reconnected) {
            throw firstError;
        }

        const reloaded = await reloadLoadedDataset(backend);
        if (!reloaded) {
            throw firstError;
        }

        return runOrThrowNoUi(backend, cmd, opts);
    }
};

export const runMetadataCommandOrRecoverLoadedDataset = async (
    backend: Backend,
    request: MetadataRCommand,
    fallbackCommand: string,
    reloadLoadedDataset: LoadedDatasetReloader,
    opts?: { returnValue?: boolean }
): Promise<unknown> => {
    try {
        return await runMetadataCommandOrThrowNoUi(backend, request, fallbackCommand, opts);
    }
    catch (firstError) {
        if (!isRecoverableBackendError(firstError)) {
            throw firstError;
        }

        const reconnected = await reconnectBackend(backend);
        if (!reconnected) {
            throw firstError;
        }

        const reloaded = await reloadLoadedDataset(backend);
        if (!reloaded) {
            throw firstError;
        }

        return runMetadataCommandOrThrowNoUi(backend, request, fallbackCommand, opts);
    }
};

export const loadDDIBundle: Types.LoadDDIBundle = async (backend) => {
    if (backend.mode !== 'nativer') return null;

    const ready = await ensureBackendReadyNoUi(backend);
    if (!ready) return null;

    try {
        const bundle = await runMetadataCommandOrThrowNoUi(
            backend,
            loadDdiBundleRequest(),
            loadDdiBundleCommand()
        );
        return decodeDDIBundle(bundle);
    }
    catch {
        return null;
    }
};

export const listVariableNames = async (
    backend: Backend,
    reloadLoadedDataset: LoadedDatasetReloader
): Promise<string[]> => {
    const ready = await ensureBackendReadyNoUi(backend);
    if (!ready) return [];

    try {
        const result = await runMetadataCommandOrRecoverLoadedDataset(
            backend,
            listVariableNamesRequest(),
            listVariableNamesCommand(),
            reloadLoadedDataset
        );
        return decodeStringArray(result);
    }
    catch {
        return [];
    }
};

export const listVariableMetadata = async (
    backend: Backend,
    reloadLoadedDataset: LoadedDatasetReloader
): Promise<unknown[]> => {
    const ready = await ensureBackendReadyNoUi(backend);
    if (!ready) return [];

    try {
        const names = await runMetadataCommandOrRecoverLoadedDataset(
            backend,
            listVariableNamesRequest(),
            listVariableNamesCommand(),
            reloadLoadedDataset
        );
        const arr = decodeStringArray(names);

        return arr.map((name) => {
            return { name };
        });
    }
    catch {
        return [];
    }
};

export const getVariableMetadataBatch = async (
    backend: Backend,
    names: string[],
    reloadLoadedDataset: LoadedDatasetReloader
): Promise<unknown[]> => {
    const ready = await ensureBackendReadyNoUi(backend);
    if (!ready) return [];

    const list = Array.isArray(names)
        ? names.map((x) => String(x ?? '').trim()).filter(Boolean)
        : [];

    if (!list.length) return [];

    try {
        const payload = await runMetadataCommandOrRecoverLoadedDataset(
            backend,
            getVariableMetadataBatchRequest(list),
            getVariableMetadataBatchCommand(list),
            reloadLoadedDataset
        ) as Record<string, unknown> | null;
        const vars = Array.isArray((payload as any)?.vars) ? ((payload as any).vars as any[]) : [];

        return vars.map((v) => {
            return {
                name: String(v?.name ?? ''),
                label: String(v?.label ?? ''),
                type: String(v?.type ?? ''),
                measure: String(v?.measure ?? ''),
                width: v?.width,
                decimals: v?.decimals,
                possible_weight: !!v?.possible_weight,
                id: v?.id,
                var_xml: typeof v?.var_xml === 'string' ? v.var_xml : ''
            };
        }).filter((v) => {
            return !!v.name;
        });
    }
    catch {
        return [];
    }
};

export const getVariableMetadataOne = async (
    backend: Backend,
    name: string,
    reloadLoadedDataset: LoadedDatasetReloader
): Promise<unknown | null> => {
    const ready = await ensureBackendReadyNoUi(backend);
    if (!ready) return null;

    try {
        const result = await runMetadataCommandOrRecoverLoadedDataset(
            backend,
            getVariableMetadataOneRequest(name),
            getVariableMetadataOneCommand(name),
            reloadLoadedDataset
        );

        return (result && typeof result === 'object') ? result : null;
    }
    catch {
        return null;
    }
};

export const describeVariable = async (
    backend: Backend,
    name: string,
    weightVariableName: string | undefined,
    reloadLoadedDataset: LoadedDatasetReloader
): Promise<unknown | null> => {
    const ready = await ensureBackendReadyNoUi(backend);
    if (!ready) return null;

    try {
        const result = await runMetadataCommandOrRecoverLoadedDataset(
            backend,
            describeVariableRequest(name, weightVariableName),
            describeVariableCommand(name, weightVariableName),
            reloadLoadedDataset
        );

        return result ?? null;
    }
    catch {
        return null;
    }
};

export const describeVariableStats = async (
    backend: Backend,
    name: string,
    weightVariableName: string | undefined,
    reloadLoadedDataset: LoadedDatasetReloader
): Promise<unknown | null> => {
    const ready = await ensureBackendReadyNoUi(backend);
    if (!ready) return null;

    try {
        const result = await runMetadataCommandOrRecoverLoadedDataset(
            backend,
            describeVariableStatsRequest(name, weightVariableName),
            describeVariableStatsCommand(name, weightVariableName),
            reloadLoadedDataset
        );

        return result ?? null;
    }
    catch {
        return null;
    }
};

export const updateVariableMeta = async (
    backend: Backend,
    name: string,
    patch: Record<string, unknown>,
    reloadLoadedDataset: LoadedDatasetReloader
): Promise<{ ok: boolean; error?: string; name?: string }> => {
    const ready = await ensureBackendReadyNoUi(backend);
    if (!ready) return { ok: false, error: 'backend-not-ready' };

    try {
        const result = await runMetadataCommandOrRecoverLoadedDataset(
            backend,
            updateVariableMetaRequest(name, patch ?? {}),
            updateVariableMetaCommand(name, patch ?? {}),
            reloadLoadedDataset
        );

        if (result && typeof result === 'object' && (result as any).ok === true) {
            const nextName = (result as any).name;

            return {
                ok: true,
                name: typeof nextName === 'string' ? nextName : undefined
            };
        }

        return { ok: true };
    }
    catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false, error: message };
    }
};

export const updateVariableCategories = async (
    backend: Backend,
    name: string,
    payload: Record<string, unknown>,
    reloadLoadedDataset: LoadedDatasetReloader
): Promise<{ ok: boolean; error?: string }> => {
    const ready = await ensureBackendReadyNoUi(backend);
    if (!ready) return { ok: false, error: 'backend-not-ready' };

    try {
        const result = await runMetadataCommandOrRecoverLoadedDataset(
            backend,
            updateVariableCategoriesRequest(name, payload ?? {}),
            updateVariableCategoriesCommand(name, payload ?? {}),
            reloadLoadedDataset
        );

        if (result && typeof result === 'object' && (result as any).ok === true) {
            return { ok: true };
        }

        return { ok: true };
    }
    catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false, error: message };
    }
};

export const updateVariableDocState = async (
    backend: Backend,
    name: string,
    docState: Record<string, unknown>,
    reloadLoadedDataset: LoadedDatasetReloader
): Promise<{ ok: boolean; error?: string }> => {
    const ready = await ensureBackendReadyNoUi(backend);
    if (!ready) return { ok: false, error: 'backend-not-ready' };

    try {
        const result = await runMetadataCommandOrRecoverLoadedDataset(
            backend,
            updateVariableDocStateRequest(name, docState ?? {}),
            updateVariableDocStateCommand(name, docState ?? {}),
            reloadLoadedDataset
        );

        if (result && typeof result === 'object' && (result as any).ok === true) {
            return { ok: true };
        }

        return { ok: true };
    }
    catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false, error: message };
    }
};
