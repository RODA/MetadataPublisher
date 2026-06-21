/** Shared picker element, mode, option, and selection contracts. */

export type PickerAttribute = { name: string; description?: string };

export type PickerElement = {
    name: string;
    title?: string;
    description?: string;
    examples?: string[];
    attributes?: PickerAttribute[];
    recommended?: boolean;
    deprecated?: boolean;
    path?: string[];
    allPaths?: string[][];
    score?: number;
};

export type PickerSearchOptions = {
    maxResults?: number;
    includeDeprecated?: boolean;
    regex?: boolean;
    title?: boolean;
    description?: boolean;
    attributes?: boolean;
    examples?: boolean;
};

export type PickerSearchResult = any;
export type PickerInsertElementResult = { ok: boolean; reason?: string; error?: string };

export type PickerDocInsertPayload = {
    name: string;
    path: string[] | null;
    insertMode: string | null;
    parentIdxPath: number[] | null;
    includeContent: boolean;
    attrs: string[];
};

export type PickerTreeLabelMode = 'name' | 'title' | 'both';
