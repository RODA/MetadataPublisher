/** Builds R expressions and structured worker requests for metadata operations. */

import { escapeForR } from '../../backend/rUtils';

type VariableName = string;
type WeightVariableName = string | null | undefined;

export type VariableSignalBatchItem = {
    name: string;
    signal: unknown;
};

export type MetadataRCommand =
    | { kind: 'get-dataset-origin' }
    | {
        kind: 'load-ddi-bundle';
    }
    | {
        kind: 'set-dataset-origin';
        origin: string;
    }
    | {
        kind: 'load-embedded-dataset-b64';
        payload: string;
    }
    | {
        kind: 'load-embedded-dataset-b64-file';
        filePath: string;
    }
    | {
        kind: 'load-embedded-dataset-binary-file';
        filePath: string;
    }
    | {
        kind: 'write-embedded-dataset-binary-file';
        filePath: string;
    }
    | {
        kind: 'convert-dataset';
        filePath: string;
    }
    | {
        kind: 'normalize-codebook';
    }
    | {
        kind: 'read-dataset-dimensions';
    }
    | {
        kind: 'list-variable-names';
    }
    | {
        kind: 'get-variable-metadata-batch';
        variableNames: VariableName[] | null;
    }
    | {
        kind: 'get-variable-metadata-one';
        variableName: VariableName;
    }
    | {
        kind: 'describe-variable';
        variableName: VariableName;
        weightVariableName?: WeightVariableName;
    }
    | {
        kind: 'describe-variable-stats';
        variableName: VariableName;
        weightVariableName?: WeightVariableName;
    }
    | {
        kind: 'update-variable-meta';
        variableName: VariableName;
        patch: Record<string, unknown>;
    }
    | {
        kind: 'update-variable-categories';
        variableName: VariableName;
        payload: Record<string, unknown>;
    }
    | {
        kind: 'update-variable-doc-state';
        variableName: VariableName;
        docState: Record<string, unknown>;
    }
    | {
        kind: 'update-dataset-var-signals-batch';
        items: VariableSignalBatchItem[];
    }
    | {
        kind: 'get-embedded-dataset-b64';
    }
    | {
        kind: 'get-dataset-content';
        rowStart: number;
        rowCount: number;
        colStart: number;
        colCount: number;
    }
    | {
        kind: 'update-dataset-cell';
        row: number;
        column: string;
        value: string;
    }
    | {
        kind: 'add-dataset-column';
        columnName: string;
        positionOverride: string;
        targetColumn?: string | null;
    }
    | {
        kind: 'remove-dataset-column';
        columnName: string;
    }
    | {
        kind: 'insert-row';
        rowIdx: number;
        positionOverride: string;
    }
    | {
        kind: 'remove-row';
        rowIdx: number;
    }
    | {
        kind: 'update-row-name';
        rowIdx: number;
        newName: string;
    }
    | {
        kind: 'sort-rows';
        columnName: string;
        decreasing: boolean;
    };

const rString = (value: string): string => {
    return `"${escapeForR(value)}"`;
};

const rNullableString = (value: WeightVariableName): string => {
    return value ? rString(value) : 'NULL';
};

const rJsonString = (value: unknown): string => {
    return rString(JSON.stringify(value));
};

export const serializeMetadataRCommand = (request: MetadataRCommand): string => {
    switch (request.kind) {
        case 'get-dataset-origin':
            return 'get_dataset_origin()';
        case 'load-ddi-bundle':
            return 'ddi_tree_elements()';

        case 'set-dataset-origin':
            return `set_dataset_origin(${rString(request.origin)})`;

        case 'load-embedded-dataset-b64':
            return `load_embedded_dataset_b64(${rString(request.payload)})`;

        case 'load-embedded-dataset-b64-file':
            return `load_embedded_dataset_b64_file(${rString(request.filePath)})`;

        case 'load-embedded-dataset-binary-file':
            return `load_embedded_dataset_binary_file(${rString(request.filePath)})`;

        case 'write-embedded-dataset-binary-file':
            return `write_embedded_dataset_binary_file(${rString(request.filePath)})`;

        case 'convert-dataset':
            return `convert_dataset(${rString(request.filePath)})`;

        case 'normalize-codebook':
            return 'normalize_codebook(codeBook)';

        case 'read-dataset-dimensions':
            return 'if (exists("dataset", envir = .GlobalEnv)) list(caseQnty = nrow(dataset), varQnty = ncol(dataset)) else list(caseQnty = NA_integer_, varQnty = NA_integer_)';

        case 'list-variable-names':
            return 'variable_names()';

        case 'get-variable-metadata-batch':
            return `get_dataDscr_payload_batch(${rJsonString(request.variableNames)})`;

        case 'get-variable-metadata-one':
            return `get_variable_meta(${rString(request.variableName)})`;

        case 'describe-variable':
            return `describe_variable(${rString(request.variableName)}, wt = ${rNullableString(request.weightVariableName)})`;

        case 'describe-variable-stats':
            return `describe_variable_stats(${rString(request.variableName)}, wt = ${rNullableString(request.weightVariableName)})`;

        case 'update-variable-meta':
            return `update_variable_meta(${rString(request.variableName)}, ${rJsonString(request.patch ?? {})})`;

        case 'update-variable-categories':
            return `update_variable_categories(${rString(request.variableName)}, ${rJsonString(request.payload ?? {})})`;

        case 'update-variable-doc-state':
            return `update_variable_doc_state(${rString(request.variableName)}, ${rJsonString(request.docState ?? {})})`;

        case 'update-dataset-var-signals-batch': {
            return `update_dataset_var_signals_batch(${rJsonString({ vars: request.items })})`;
        }

        case 'get-embedded-dataset-b64':
            return 'get_embedded_dataset_b64()';

        case 'get-dataset-content':
            return `mp_get_dataset_content(${request.rowStart}, ${request.rowCount}, ${request.colStart}, ${request.colCount})`;

        case 'update-dataset-cell':
            return `mp_update_dataset_cell(${request.row}, ${rString(request.column)}, ${rString(request.value)})`;

        case 'add-dataset-column':
            return `mp_insert_column(${rString(request.columnName)}, ${rString(request.positionOverride)}, ${rNullableString(request.targetColumn)})`;

        case 'remove-dataset-column':
            return `mp_remove_column(${rString(request.columnName)})`;

        case 'insert-row':
            return `mp_insert_row(${request.rowIdx}, ${rString(request.positionOverride)})`;

        case 'remove-row':
            return `mp_remove_row(${request.rowIdx})`;

        case 'update-row-name':
            return `mp_update_row_name(${request.rowIdx}, ${rString(request.newName)})`;

        case 'sort-rows':
            return `mp_sort_rows(${rString(request.columnName)}, ${request.decreasing ? "TRUE" : "FALSE"})`;

        default: {
            const unreachable: never = request;
            return unreachable;
        }
    }
};

export const loadDdiBundleCommand = (): string => {
    return serializeMetadataRCommand({ kind: 'load-ddi-bundle' });
};

export const loadDdiBundleRequest = (): MetadataRCommand => {
    return { kind: 'load-ddi-bundle' };
};

export const setDatasetOriginCommand = (origin: string): string => {
    return serializeMetadataRCommand({
        kind: 'set-dataset-origin',
        origin
    });
};

export const setDatasetOriginRequest = (origin: string): MetadataRCommand => {
    return {
        kind: 'set-dataset-origin',
        origin
    };
};

export const loadEmbeddedDatasetB64Command = (payload: string): string => {
    return serializeMetadataRCommand({
        kind: 'load-embedded-dataset-b64',
        payload
    });
};

export const loadEmbeddedDatasetB64Request = (payload: string): MetadataRCommand => {
    return {
        kind: 'load-embedded-dataset-b64',
        payload
    };
};

export const loadEmbeddedDatasetB64FileCommand = (filePath: string): string => {
    return serializeMetadataRCommand({
        kind: 'load-embedded-dataset-b64-file',
        filePath
    });
};

export const loadEmbeddedDatasetB64FileRequest = (filePath: string): MetadataRCommand => {
    return {
        kind: 'load-embedded-dataset-b64-file',
        filePath
    };
};

export const loadEmbeddedDatasetBinaryFileRequest = (filePath: string): MetadataRCommand => {
    return {
        kind: 'load-embedded-dataset-binary-file',
        filePath
    };
};

export const writeEmbeddedDatasetBinaryFileRequest = (filePath: string): MetadataRCommand => {
    return {
        kind: 'write-embedded-dataset-binary-file',
        filePath
    };
};

export const convertDatasetCommand = (filePath: string): string => {
    return serializeMetadataRCommand({
        kind: 'convert-dataset',
        filePath
    });
};

export const convertDatasetRequest = (filePath: string): MetadataRCommand => {
    return {
        kind: 'convert-dataset',
        filePath
    };
};

export const normalizeCodebookCommand = (): string => {
    return serializeMetadataRCommand({ kind: 'normalize-codebook' });
};

export const normalizeCodebookRequest = (): MetadataRCommand => {
    return { kind: 'normalize-codebook' };
};

export const readDatasetDimensionsCommand = (): string => {
    return serializeMetadataRCommand({ kind: 'read-dataset-dimensions' });
};

export const readDatasetDimensionsRequest = (): MetadataRCommand => {
    return { kind: 'read-dataset-dimensions' };
};

export const listVariableNamesCommand = (): string => {
    return serializeMetadataRCommand({ kind: 'list-variable-names' });
};

export const listVariableNamesRequest = (): MetadataRCommand => {
    return { kind: 'list-variable-names' };
};

export const getVariableMetadataBatchCommand = (variableNames: string[] | null): string => {
    return serializeMetadataRCommand({
        kind: 'get-variable-metadata-batch',
        variableNames
    });
};

export const getVariableMetadataBatchRequest = (variableNames: string[] | null): MetadataRCommand => {
    return {
        kind: 'get-variable-metadata-batch',
        variableNames
    };
};

export const getVariableMetadataOneCommand = (variableName: string): string => {
    return serializeMetadataRCommand({
        kind: 'get-variable-metadata-one',
        variableName
    });
};

export const getVariableMetadataOneRequest = (variableName: string): MetadataRCommand => {
    return {
        kind: 'get-variable-metadata-one',
        variableName
    };
};

export const describeVariableCommand = (
    variableName: string,
    weightVariableName?: WeightVariableName
): string => {
    return serializeMetadataRCommand({
        kind: 'describe-variable',
        variableName,
        weightVariableName
    });
};

export const describeVariableRequest = (
    variableName: string,
    weightVariableName?: WeightVariableName
): MetadataRCommand => {
    return {
        kind: 'describe-variable',
        variableName,
        weightVariableName
    };
};

export const describeVariableStatsCommand = (
    variableName: string,
    weightVariableName?: WeightVariableName
): string => {
    return serializeMetadataRCommand({
        kind: 'describe-variable-stats',
        variableName,
        weightVariableName
    });
};

export const describeVariableStatsRequest = (
    variableName: string,
    weightVariableName?: WeightVariableName
): MetadataRCommand => {
    return {
        kind: 'describe-variable-stats',
        variableName,
        weightVariableName
    };
};

export const updateVariableMetaCommand = (
    variableName: string,
    patch: Record<string, unknown>
): string => {
    return serializeMetadataRCommand({
        kind: 'update-variable-meta',
        variableName,
        patch
    });
};

export const updateVariableMetaRequest = (
    variableName: string,
    patch: Record<string, unknown>
): MetadataRCommand => {
    return {
        kind: 'update-variable-meta',
        variableName,
        patch
    };
};

export const updateVariableCategoriesCommand = (
    variableName: string,
    payload: Record<string, unknown>
): string => {
    return serializeMetadataRCommand({
        kind: 'update-variable-categories',
        variableName,
        payload
    });
};

export const updateVariableCategoriesRequest = (
    variableName: string,
    payload: Record<string, unknown>
): MetadataRCommand => {
    return {
        kind: 'update-variable-categories',
        variableName,
        payload
    };
};

export const updateVariableDocStateCommand = (
    variableName: string,
    docState: Record<string, unknown>
): string => {
    return serializeMetadataRCommand({
        kind: 'update-variable-doc-state',
        variableName,
        docState
    });
};

export const updateVariableDocStateRequest = (
    variableName: string,
    docState: Record<string, unknown>
): MetadataRCommand => {
    return {
        kind: 'update-variable-doc-state',
        variableName,
        docState
    };
};

export const updateDatasetVarSignalsBatchCommand = (
    items: VariableSignalBatchItem[]
): string => {
    return serializeMetadataRCommand({
        kind: 'update-dataset-var-signals-batch',
        items
    });
};

export const updateDatasetVarSignalsBatchRequest = (
    items: VariableSignalBatchItem[]
): MetadataRCommand => {
    return {
        kind: 'update-dataset-var-signals-batch',
        items
    };
};

export const getEmbeddedDatasetB64Command = (): string => {
    return serializeMetadataRCommand({ kind: 'get-embedded-dataset-b64' });
};

export const getEmbeddedDatasetB64Request = (): MetadataRCommand => {
    return { kind: 'get-embedded-dataset-b64' };
};

export const getDatasetContentRequest = (rowStart: number, rowCount: number, colStart: number, colCount: number): MetadataRCommand => ({
    kind: 'get-dataset-content',
    rowStart,
    rowCount,
    colStart,
    colCount,
});

export const updateDatasetCellRequest = (row: number, column: string, value: string): MetadataRCommand => ({
    kind: 'update-dataset-cell',
    row,
    column,
    value,
});

export const addDatasetColumnRequest = (columnName: string, positionOverride: string, targetColumn?: string | null): MetadataRCommand => ({
    kind: 'add-dataset-column',
    columnName,
    positionOverride,
    targetColumn,
});

export const removeDatasetColumnRequest = (columnName: string): MetadataRCommand => ({
    kind: 'remove-dataset-column',
    columnName,
});

export const insertRowRequest = (rowIdx: number, positionOverride: string): MetadataRCommand => ({
    kind: 'insert-row',
    rowIdx,
    positionOverride,
});

export const removeRowRequest = (rowIdx: number): MetadataRCommand => ({
    kind: 'remove-row',
    rowIdx,
});

export const updateRowNameRequest = (rowIdx: number, newName: string): MetadataRCommand => ({
    kind: 'update-row-name',
    rowIdx,
    newName,
});

export const sortRowsRequest = (columnName: string, decreasing: boolean): MetadataRCommand => ({
    kind: 'sort-rows',
    columnName,
    decreasing,
});
