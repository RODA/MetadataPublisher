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

export type DocumentLanguageState = {
    languages: string[];
    selectedLanguage: string | null;
    pendingReviewCount: number;
    selectedPendingReviewCount: number;
};

export type IpcInvokeArgs = {
    [IpcInvoke.addDatasetColumn]: [columnName: string, positionOverride: string, targetColumn: string | null];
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
    [IpcInvoke.documentLanguageConfirm]: [];
    [IpcInvoke.documentLanguageGet]: [];
    [IpcInvoke.documentLanguageSet]: [language: string];
    [IpcInvoke.fontScaleGet]: [];
    [IpcInvoke.fontScaleSet]: [value: number];
    [IpcInvoke.getAboutInfo]: [];
    [IpcInvoke.getDatasetContent]: [rowStart: number, rowCount: number, colStart: number, colCount: number];
    [IpcInvoke.getTreeLabelMode]: [];
    [IpcInvoke.getXmlCodebook]: [];
    [IpcInvoke.insertRow]: [rowIdx: number, positionOverride: string];
    [IpcInvoke.loadDroppedFile]: [name: string, data: Uint8Array];
    [IpcInvoke.monolangGet]: [];
    [IpcInvoke.primeVariableFragmentsBatch]: [variableNames: string[]];
    [IpcInvoke.removeDatasetColumn]: [columnName: string];
    [IpcInvoke.removeRow]: [rowIdx: number];
    [IpcInvoke.sortRows]: [columnName: string, decreasing: boolean];
    [IpcInvoke.splitDatasetGet]: [];
    [IpcInvoke.splitDocGet]: [];
    [IpcInvoke.splitMetaGet]: [];
    [IpcInvoke.updateDatasetCell]: [row: number, column: string, value: string];
    [IpcInvoke.updateRowName]: [rowIdx: number, newName: string];
    [IpcInvoke.updateVariableCategories]: [variableName: string, payload: unknown];
    [IpcInvoke.updateVariableDocState]: [variableName: string, docState: unknown];
    [IpcInvoke.updateVariableMeta]: [variableName: string, patch: Record<string, unknown>];
    [IpcInvoke.variableCategoriesFromFragment]: [variableName: string];
    [IpcInvoke.variableLanguageProjection]: [variableNames: string[]];
    [IpcInvoke.variableMetaBatch]: [variableNames: string[]];
    [IpcInvoke.variableMetadata]: [];
    [IpcInvoke.variableNames]: [];
    [IpcInvoke.variableOrderSet]: [variableNames: string[]];
    [IpcInvoke.variableXmlFragment]: [variableName: string];
};

export type IpcInvokeResult = {
    [IpcInvoke.addDatasetColumn]: IpcResult & { name?: string };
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
    [IpcInvoke.documentLanguageConfirm]: IpcResult & { state: DocumentLanguageState };
    [IpcInvoke.documentLanguageGet]: DocumentLanguageState;
    [IpcInvoke.documentLanguageSet]: IpcResult & { state: DocumentLanguageState };
    [IpcInvoke.fontScaleGet]: number;
    [IpcInvoke.fontScaleSet]: number;
    [IpcInvoke.getAboutInfo]: AboutInfoResult;
    [IpcInvoke.getDatasetContent]: IpcResult & { data?: any };
    [IpcInvoke.getTreeLabelMode]: TreeLabelMode;
    [IpcInvoke.getXmlCodebook]: unknown;
    [IpcInvoke.insertRow]: IpcResult;
    [IpcInvoke.loadDroppedFile]: IpcResult;
    [IpcInvoke.monolangGet]: boolean;
    [IpcInvoke.primeVariableFragmentsBatch]: PrimeVariableFragmentsResult;
    [IpcInvoke.removeDatasetColumn]: IpcResult;
    [IpcInvoke.removeRow]: IpcResult;
    [IpcInvoke.sortRows]: IpcResult;
    [IpcInvoke.splitDatasetGet]: DatasetSplitValue;
    [IpcInvoke.splitDocGet]: DocSplitValue;
    [IpcInvoke.splitMetaGet]: MetaSplitValue;
    [IpcInvoke.updateDatasetCell]: IpcResult;
    [IpcInvoke.updateRowName]: IpcResult;
    [IpcInvoke.updateVariableCategories]: IpcResult;
    [IpcInvoke.updateVariableDocState]: IpcResult;
    [IpcInvoke.updateVariableMeta]: UpdateVariableMetaResult;
    [IpcInvoke.variableCategoriesFromFragment]: unknown;
    [IpcInvoke.variableLanguageProjection]: Array<{ name: string; label: string }>;
    [IpcInvoke.variableMetaBatch]: unknown[];
    [IpcInvoke.variableMetadata]: unknown[];
    [IpcInvoke.variableNames]: string[];
    [IpcInvoke.variableOrderSet]: IpcResult;
    [IpcInvoke.variableXmlFragment]: VariableXmlFragmentResult;
};

export type TypedIpcInvokeRoute = keyof IpcInvokeArgs & keyof IpcInvokeResult;
