/** Defines the typed request and response contract for every main-process invocation. */

import { IpcInvoke } from './ipcRoutes';

export type IpcResult = {
    ok: boolean;
    reason?: string;
    error?: string;
};

export type ApplyCodebookCommandResult = IpcResult & {
    xml?: string;
};

export type UpdateVariableMetaResult = IpcResult & {
    name?: string;
};

export type VariableXmlFragmentResult = IpcResult & {
    xml?: string;
    xmlns?: string;
    prefix?: string;
};

export type PrimeVariableFragmentsResult = IpcResult & {
    processed?: string[];
    done?: number;
    total?: number;
    remaining?: string[];
    deferred?: 'foreground' | 'user-active' | null;
};

export type AboutInfoResult = {
    version: string;
    authorName: string;
    authorUrl: string;
};

export type DdiSearchOptions = {
    [key: string]: unknown;
};

export type DdiInsertElementResult = IpcResult & {
    reason?: string;
};

export type DatasetSplitValue = {
    topLeft: number;
    top: number;
};

export type MetaSplitValue = {
    top: number;
    left: number;
};

export type DocSplitValue = {
    left: number;
};

export type TreeLabelMode = 'name' | 'title' | 'both';

export type IpcInvokeArgs = {
    [IpcInvoke.applyCodebookCommand]: [cmdJson: string];
    [IpcInvoke.applyVariableDocCommand]: [variableName: string, cmdJson: string];
    [IpcInvoke.ddiElements]: [];
    [IpcInvoke.ddiGetElement]: [name: string];
    [IpcInvoke.ddiGlobalAttributes]: [];
    [IpcInvoke.ddiInsertElement]: [
        name: string,
        attributes?: string[],
        includeValue?: boolean,
        allowExisting?: boolean,
        explicitPath?: string[] | null
    ];
    [IpcInvoke.ddiSearchElements]: [query: string, opts?: DdiSearchOptions];
    [IpcInvoke.ddiTree]: [];
    [IpcInvoke.describeVariable]: [variableName: string, weightVariableName?: string | null];
    [IpcInvoke.describeVariableStats]: [variableName: string, weightVariableName?: string | null];
    [IpcInvoke.fontScaleGet]: [];
    [IpcInvoke.fontScaleSet]: [value: number];
    [IpcInvoke.getAboutInfo]: [];
    [IpcInvoke.getTreeLabelMode]: [];
    [IpcInvoke.getXmlCodebook]: [];
    [IpcInvoke.loadDroppedFile]: [name: string, data: Uint8Array];
    [IpcInvoke.monolangGet]: [];
    [IpcInvoke.primeVariableFragmentsBatch]: [variableNames: string[]];
    [IpcInvoke.splitDatasetGet]: [];
    [IpcInvoke.splitDocGet]: [];
    [IpcInvoke.splitMetaGet]: [];
    [IpcInvoke.updateVariableCategories]: [variableName: string, payload: unknown];
    [IpcInvoke.updateVariableDocState]: [variableName: string, docState: unknown];
    [IpcInvoke.updateVariableMeta]: [variableName: string, patch: Record<string, unknown>];
    [IpcInvoke.variableCategoriesFromFragment]: [variableName: string];
    [IpcInvoke.variableMetaBatch]: [variableNames: string[]];
    [IpcInvoke.variableMetadata]: [];
    [IpcInvoke.variableNames]: [];
    [IpcInvoke.variableOrderSet]: [variableNames: string[]];
    [IpcInvoke.variableXmlFragment]: [variableName: string];
};

export type IpcInvokeResult = {
    [IpcInvoke.applyCodebookCommand]: ApplyCodebookCommandResult;
    [IpcInvoke.applyVariableDocCommand]: ApplyCodebookCommandResult;
    [IpcInvoke.ddiElements]: unknown;
    [IpcInvoke.ddiGetElement]: unknown | null;
    [IpcInvoke.ddiGlobalAttributes]: unknown;
    [IpcInvoke.ddiInsertElement]: DdiInsertElementResult;
    [IpcInvoke.ddiSearchElements]: unknown[];
    [IpcInvoke.ddiTree]: unknown;
    [IpcInvoke.describeVariable]: unknown | null;
    [IpcInvoke.describeVariableStats]: unknown;
    [IpcInvoke.fontScaleGet]: number;
    [IpcInvoke.fontScaleSet]: number;
    [IpcInvoke.getAboutInfo]: AboutInfoResult;
    [IpcInvoke.getTreeLabelMode]: TreeLabelMode;
    [IpcInvoke.getXmlCodebook]: unknown;
    [IpcInvoke.loadDroppedFile]: IpcResult;
    [IpcInvoke.monolangGet]: boolean;
    [IpcInvoke.primeVariableFragmentsBatch]: PrimeVariableFragmentsResult;
    [IpcInvoke.splitDatasetGet]: DatasetSplitValue;
    [IpcInvoke.splitDocGet]: DocSplitValue;
    [IpcInvoke.splitMetaGet]: MetaSplitValue;
    [IpcInvoke.updateVariableCategories]: IpcResult;
    [IpcInvoke.updateVariableDocState]: IpcResult;
    [IpcInvoke.updateVariableMeta]: UpdateVariableMetaResult;
    [IpcInvoke.variableCategoriesFromFragment]: unknown;
    [IpcInvoke.variableMetaBatch]: unknown[];
    [IpcInvoke.variableMetadata]: unknown[];
    [IpcInvoke.variableNames]: string[];
    [IpcInvoke.variableOrderSet]: IpcResult;
    [IpcInvoke.variableXmlFragment]: VariableXmlFragmentResult;
};

export type TypedIpcInvokeRoute = keyof IpcInvokeArgs & keyof IpcInvokeResult;
