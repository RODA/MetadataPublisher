/** High-level typed operations implemented through the metadata backend command protocol. */

import type { Backend } from '../../backend';
import type { BackendRunOptions, BackendRunResult } from '../../backend/types';
import type { DDIBundle } from '../dditree.types';
import { recoverPendingDataset, DatasetRecoveryError } from './datasetCheckpoint';
import { normalizeOptionalBoolean } from '../core/optionalBoolean';
import * as Types from '../codebook.types';
import {
    getDatasetContentRequest,
    updateDatasetCellRequest,
    addDatasetColumnRequest,
    removeDatasetColumnRequest,
    insertRowRequest,
    removeRowRequest,
    updateRowNameRequest,
    sortRowsRequest,
} from './rCommands';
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

export type LoadedDatasetReloader = (
    backend: Backend
) => Promise<boolean | Types.ReloadLoadedDatasetResult>;

export const ensureBackendReadyNoUi = async (backend: Backend): Promise<boolean> => {
    try {
        await recoverPendingDataset(backend);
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
    opts?: BackendRunOptions
): Promise<unknown> => {
    await recoverPendingDataset(backend);
    const result: BackendRunResult = await backend.run(cmd, {
        returnValue: opts?.returnValue,
        ...(opts?.priority ? { priority: opts.priority } : {}),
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
    opts?: BackendRunOptions
): Promise<unknown> => {
    await recoverPendingDataset(backend);
    if (!backend.runMetadataCommand) {
        return runOrThrowNoUi(backend, fallbackCommand, opts);
    }

    const result: BackendRunResult = await backend.runMetadataCommand(request, {
        returnValue: opts?.returnValue,
        ...(opts?.priority ? { priority: opts.priority } : {}),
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

const ddiBundleFailure = (
    reason: Types.LoadDDIBundleFailureReason,
    error: unknown
): Types.LoadDDIBundleResult => {
    const message = error instanceof Error ? error.message : String(error || reason);
    return {
        ok: false,
        reason,
        error: message || reason,
    };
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

export const isRecoverableBackendError = function(error: unknown): boolean {
    if (error instanceof DatasetRecoveryError) return false;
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

const normalizeReloadLoadedDatasetResult = (
    value: boolean | Types.ReloadLoadedDatasetResult
): Types.ReloadLoadedDatasetResult => {
    if (value && typeof value === 'object' && 'ok' in value) {
        return value;
    }
    return value
        ? { ok: true }
        : {
            ok: false,
            reason: 'load-failed',
            error: 'Loaded dataset reload failed.',
        };
};

const loadedDatasetReloadError = (
    result: Exclude<Types.ReloadLoadedDatasetResult, { ok: true }>
): Error => {
    return new Error(`loaded-dataset-reload-failed(${result.reason}): ${result.error}`);
};

export const runOrRecoverLoadedDataset = async (
    backend: Backend,
    cmd: string,
    reloadLoadedDataset: LoadedDatasetReloader,
    opts?: BackendRunOptions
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

        const reloaded = normalizeReloadLoadedDatasetResult(await reloadLoadedDataset(backend));
        if (!reloaded.ok) {
            throw loadedDatasetReloadError(reloaded);
        }

        return runOrThrowNoUi(backend, cmd, opts);
    }
};

export const runMetadataCommandOrRecoverLoadedDataset = async (
    backend: Backend,
    request: MetadataRCommand,
    fallbackCommand: string,
    reloadLoadedDataset: LoadedDatasetReloader,
    opts?: BackendRunOptions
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

        const reloaded = normalizeReloadLoadedDatasetResult(await reloadLoadedDataset(backend));
        if (!reloaded.ok) {
            throw loadedDatasetReloadError(reloaded);
        }

        return runMetadataCommandOrThrowNoUi(backend, request, fallbackCommand, opts);
    }
};

export const loadDDIBundleResult: Types.LoadDDIBundleResultLoader = async (backend) => {
    if (backend.mode !== 'nativer') {
        return ddiBundleFailure('unsupported-backend', 'DDI bundle loading requires the native R backend.');
    }

    const ready = await ensureBackendReadyNoUi(backend);
    if (!ready) {
        return ddiBundleFailure('backend-not-ready', 'Backend is not ready.');
    }

    try {
        const bundle = await runMetadataCommandOrThrowNoUi(
            backend,
            loadDdiBundleRequest(),
            loadDdiBundleCommand()
        );
        const decoded = decodeDDIBundle(bundle);
        if (!decoded) {
            return ddiBundleFailure('invalid-bundle', 'Invalid DDI bundle payload.');
        }
        return {
            ok: true,
            bundle: decoded,
        };
    }
    catch (error) {
        return ddiBundleFailure('bundle-command-failed', error);
    }
};

export const loadDDIBundle: Types.LoadDDIBundle = async (backend) => {
    const result = await loadDDIBundleResult(backend);
    return result.ok ? result.bundle : null;
};

const ensureMetadataBackendReady = async (backend: Backend): Promise<void> => {
    const ready = await ensureBackendReadyNoUi(backend);
    if (!ready) throw new Error('backend-not-ready');
};

export const listVariableNames = async (
    backend: Backend,
    reloadLoadedDataset: LoadedDatasetReloader
): Promise<string[]> => {
    await ensureMetadataBackendReady(backend);
    const result = await runMetadataCommandOrRecoverLoadedDataset(
        backend,
        listVariableNamesRequest(),
        listVariableNamesCommand(),
        reloadLoadedDataset
    );
    if (!Array.isArray(result)) throw new Error('invalid-variable-names-payload');
    return result.map((name) => String(name));
};

export const listVariableMetadata = async (
    backend: Backend,
    reloadLoadedDataset: LoadedDatasetReloader
): Promise<unknown[]> => {
    return getVariableMetadataBatch(backend, null, reloadLoadedDataset);
};

const asRecord = (value: unknown): Record<string, unknown> | null => {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? value as Record<string, unknown>
        : null;
};

const columnValue = (
    value: unknown,
    index: number,
    length: number,
    key?: string,
): unknown => {
    if (Array.isArray(value)) return value[index];
    if (value && typeof value === 'object') {
        const record = value as Record<string, unknown>;
        if (key && Object.prototype.hasOwnProperty.call(record, key)) return record[key];
        const values = Object.values(record);
        return values[index];
    }
    return length === 1 && index === 0 ? value : undefined;
};

export const variableMetadataRows = (payload: unknown): Array<Record<string, unknown>> | null => {
    const root = asRecord(payload);
    if (!root) return null;
    if (Array.isArray(root.vars)) return root.vars as Array<Record<string, unknown>>;
    if (root.layout !== 'columnar' || Number(root.abi) !== 1) return null;

    const projection = asRecord(root.projection);
    const identity = asRecord(projection?.identity);
    const annotations = asRecord(projection?.annotations);
    const weightSignal = asRecord(projection?.weight_signal);
    const summaries = asRecord(projection?.summaries);
    const xmlMetadata = asRecord(projection?.xml_metadata);
    if (!projection || !identity) return null;

    const rawNames = identity.name;
    const names = Array.isArray(rawNames)
        ? rawNames
        : (rawNames === null || rawNames === undefined ? [] : [rawNames]);
    const length = names.length;
    const rows: Array<Record<string, unknown>> = [];

    for (let index = 0; index < length; index += 1) {
        const numericCompatible = normalizeOptionalBoolean(columnValue(weightSignal?.numeric_compatible, index, length));
        const hasLabels = normalizeOptionalBoolean(columnValue(weightSignal?.has_labels, index, length));
        const hasObservedValue = normalizeOptionalBoolean(columnValue(weightSignal?.has_observed_value, index, length));
        const hasNegativeValue = normalizeOptionalBoolean(columnValue(weightSignal?.has_negative_value, index, length));
        const possibleWeight = numericCompatible === undefined
            || hasLabels === undefined
            || hasObservedValue === undefined
            || hasNegativeValue === undefined
            ? undefined
            : numericCompatible && !hasLabels && hasObservedValue && !hasNegativeValue;

        rows.push({
            name: String(names[index] ?? ''),
            id: columnValue(identity.ID, index, length, String(names[index] ?? '')),
            label: columnValue(annotations?.label, index, length, String(names[index] ?? '')),
            type: columnValue(xmlMetadata?.display_type, index, length),
            measure: columnValue(xmlMetadata?.measurement, index, length, String(names[index] ?? ''))
                ?? columnValue(annotations?.measurement, index, length, String(names[index] ?? '')),
            width: columnValue(xmlMetadata?.width, index, length)
                ?? columnValue(summaries?.width, index, length),
            decimals: columnValue(xmlMetadata?.decimals, index, length)
                ?? columnValue(summaries?.decimals, index, length),
            semantic_type: columnValue(projection.classification, index, length),
            possible_weight: possibleWeight,
            var_xml: columnValue(projection.xml, index, length),
        });
    }

    return rows;
};

export const getVariableMetadataBatch = async (
    backend: Backend,
    names: string[] | null,
    reloadLoadedDataset: LoadedDatasetReloader,
    opts?: { priority?: 'foreground' | 'normal' | 'background' }
): Promise<unknown[]> => {
    await ensureMetadataBackendReady(backend);

    const isAll = names === null;
    const list = isAll
        ? null
        : (Array.isArray(names)
            ? names.map((x) => String(x ?? '').trim()).filter(Boolean)
            : []);

    if (!isAll && !list?.length) return [];

    const payload = await runMetadataCommandOrRecoverLoadedDataset(
        backend,
        getVariableMetadataBatchRequest(list),
        getVariableMetadataBatchCommand(list),
        reloadLoadedDataset,
        opts
    );
    const vars = variableMetadataRows(payload);
    if (!vars) {
        throw new Error('invalid-variable-metadata-payload');
    }

    return vars.map((v) => {
        return {
            name: String(v?.name ?? ''),
            label: String(v?.label ?? ''),
            type: String(v?.type ?? ''),
            measure: String(v?.measure ?? ''),
            width: v?.width,
            decimals: v?.decimals,
            semantic_type: String(v?.semantic_type ?? ''),
            possible_weight: normalizeOptionalBoolean(v?.possible_weight),
            id: v?.id,
            var_xml: typeof v?.var_xml === 'string' ? v.var_xml : ''
        };
    }).filter((v) => !!v.name);
};

export const getVariableMetadataOne = async (
    backend: Backend,
    name: string,
    reloadLoadedDataset: LoadedDatasetReloader
): Promise<unknown | null> => {
    await ensureMetadataBackendReady(backend);
    const result = await runMetadataCommandOrRecoverLoadedDataset(
        backend,
        getVariableMetadataOneRequest(name),
        getVariableMetadataOneCommand(name),
        reloadLoadedDataset
    );
    if (result === null || result === undefined) return null;
    const rows = variableMetadataRows(result);
    if (rows) return rows[0] ?? null;
    if (typeof result !== 'object') throw new Error('invalid-variable-metadata-payload');
    return result;
};

export const describeVariable = async (
    backend: Backend,
    name: string,
    weightVariableName: string | undefined,
    reloadLoadedDataset: LoadedDatasetReloader
): Promise<unknown | null> => {
    await ensureMetadataBackendReady(backend);
    const result = await runMetadataCommandOrRecoverLoadedDataset(
        backend,
        describeVariableRequest(name, weightVariableName),
        describeVariableCommand(name, weightVariableName),
        reloadLoadedDataset
    );
    return result ?? null;
};

export const describeVariableStats = async (
    backend: Backend,
    name: string,
    weightVariableName: string | undefined,
    reloadLoadedDataset: LoadedDatasetReloader
): Promise<unknown | null> => {
    await ensureMetadataBackendReady(backend);
    const result = await runMetadataCommandOrRecoverLoadedDataset(
        backend,
        describeVariableStatsRequest(name, weightVariableName),
        describeVariableStatsCommand(name, weightVariableName),
        reloadLoadedDataset
    );
    return result ?? null;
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

export const getDatasetContent = async (
    backend: Backend,
    rowStart: number,
    rowCount: number,
    colStart: number,
    colCount: number,
    reloadLoadedDataset: LoadedDatasetReloader
): Promise<any> => {
    const ready = await ensureBackendReadyNoUi(backend);
    if (!ready) throw new Error('backend-not-ready');

    const result = await runMetadataCommandOrRecoverLoadedDataset(
        backend,
        getDatasetContentRequest(rowStart, rowCount, colStart, colCount),
        `mp_get_dataset_content(${rowStart}, ${rowCount}, ${colStart}, ${colCount})`,
        reloadLoadedDataset
    );
    return result;
};

export const updateDatasetCell = async (
    backend: Backend,
    row: number,
    column: string,
    value: string,
    reloadLoadedDataset: LoadedDatasetReloader
): Promise<any> => {
    const ready = await ensureBackendReadyNoUi(backend);
    if (!ready) throw new Error('backend-not-ready');

    const result = await runMetadataCommandOrRecoverLoadedDataset(
        backend,
        updateDatasetCellRequest(row, column, value),
        `mp_update_dataset_cell(${row}, "${column}", "${value}")`,
        reloadLoadedDataset
    );
    return result;
};

export const addDatasetColumn = async (
    backend: Backend,
    columnName: string,
    positionOverride: string,
    targetColumn: string | null,
    reloadLoadedDataset: LoadedDatasetReloader
): Promise<any> => {
    const ready = await ensureBackendReadyNoUi(backend);
    if (!ready) throw new Error('backend-not-ready');

    const result = await runMetadataCommandOrRecoverLoadedDataset(
        backend,
        addDatasetColumnRequest(columnName, positionOverride, targetColumn),
        `mp_insert_column("${columnName}", "${positionOverride}", ${targetColumn ? `"${targetColumn}"` : 'NULL'})`,
        reloadLoadedDataset
    );
    return result;
};

export const removeDatasetColumn = async (
    backend: Backend,
    columnName: string,
    reloadLoadedDataset: LoadedDatasetReloader
): Promise<any> => {
    const ready = await ensureBackendReadyNoUi(backend);
    if (!ready) throw new Error('backend-not-ready');

    const result = await runMetadataCommandOrRecoverLoadedDataset(
        backend,
        removeDatasetColumnRequest(columnName),
        `mp_remove_column("${columnName}")`,
        reloadLoadedDataset
    );
    return result;
};

export const insertRow = async (
    backend: Backend,
    rowIdx: number,
    positionOverride: string,
    reloadLoadedDataset: LoadedDatasetReloader
): Promise<any> => {
    const ready = await ensureBackendReadyNoUi(backend);
    if (!ready) throw new Error('backend-not-ready');

    const result = await runMetadataCommandOrRecoverLoadedDataset(
        backend,
        insertRowRequest(rowIdx, positionOverride),
        `mp_insert_row(${rowIdx}, "${positionOverride}")`,
        reloadLoadedDataset
    );
    return result;
};

export const removeRow = async (
    backend: Backend,
    rowIdx: number,
    reloadLoadedDataset: LoadedDatasetReloader
): Promise<any> => {
    const ready = await ensureBackendReadyNoUi(backend);
    if (!ready) throw new Error('backend-not-ready');

    const result = await runMetadataCommandOrRecoverLoadedDataset(
        backend,
        removeRowRequest(rowIdx),
        `mp_remove_row(${rowIdx})`,
        reloadLoadedDataset
    );
    return result;
};

export const updateRowName = async (
    backend: Backend,
    rowIdx: number,
    newName: string,
    reloadLoadedDataset: LoadedDatasetReloader
): Promise<any> => {
    const ready = await ensureBackendReadyNoUi(backend);
    if (!ready) throw new Error('backend-not-ready');

    const result = await runMetadataCommandOrRecoverLoadedDataset(
        backend,
        updateRowNameRequest(rowIdx, newName),
        `mp_update_row_name(${rowIdx}, "${newName}")`,
        reloadLoadedDataset
    );
    return result;
};

export const sortRows = async (
    backend: Backend,
    columnName: string,
    decreasing: boolean,
    reloadLoadedDataset: LoadedDatasetReloader
): Promise<any> => {
    const ready = await ensureBackendReadyNoUi(backend);
    if (!ready) throw new Error('backend-not-ready');

    const result = await runMetadataCommandOrRecoverLoadedDataset(
        backend,
        sortRowsRequest(columnName, decreasing),
        `mp_sort_rows("${columnName}", ${decreasing ? 'TRUE' : 'FALSE'})`,
        reloadLoadedDataset
    );
    return result;
};
