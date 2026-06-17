import { escapeForR } from '../../backend/rUtils';

type VariableName = string;
type WeightVariableName = string | null | undefined;

export type VariableSignalBatchItem = {
    name: string;
    signal: unknown;
};

export type MetadataRCommand =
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
        kind: 'update-dataset-var-signals-batch';
        items: VariableSignalBatchItem[];
    };

const rString = (value: string): string => {
    return `"${escapeForR(value)}"`;
};

const rNullableString = (value: WeightVariableName): string => {
    return value ? rString(value) : 'NULL';
};

export const serializeMetadataRCommand = (request: MetadataRCommand): string => {
    switch (request.kind) {
        case 'describe-variable':
            return `describe_variable(${rString(request.variableName)}, wt = ${rNullableString(request.weightVariableName)})`;

        case 'describe-variable-stats':
            return `describe_variable_stats(${rString(request.variableName)}, wt = ${rNullableString(request.weightVariableName)})`;

        case 'update-dataset-var-signals-batch': {
            const payload = escapeForR(JSON.stringify({ vars: request.items }));
            return `update_dataset_var_signals_batch("${payload}")`;
        }

        default: {
            const unreachable: never = request;
            return unreachable;
        }
    }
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

export const updateDatasetVarSignalsBatchCommand = (
    items: VariableSignalBatchItem[]
): string => {
    return serializeMetadataRCommand({
        kind: 'update-dataset-var-signals-batch',
        items
    });
};
