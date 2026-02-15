import { DDIBundle, JsonValue } from "./dditree.types";
import type { Backend } from '../backend';

export type ElementAttribute = {
    name: string;
    description: string;
};

export type ElementIndexEntry = {
    name: string;
    title: string;
    description: string;
    examples: string[];
    attributes: ElementAttribute[];
    deprecated: boolean;
    recommended: boolean;
    optional: boolean;
    children: string[];
    parents: string[];
    path: string[];
    allPaths: string[][];
};

export type SearchOptions = {
    maxResults?: number;
    includeDeprecated?: boolean;
    regex?: boolean;
    title?: boolean;
    description?: boolean;
    attributes?: boolean;
    examples?: boolean;
};

export type SearchResult = ElementIndexEntry & { score: number };

export type ElementIndex = {
    byName: Map<string, ElementIndexEntry>;
    search: (query: string, opts?: SearchOptions) => SearchResult[];
};

export type RawAttributes = Record<string, { description?: string } | unknown>;

export type PathIndex = Map<string, string[][]>;

export type TreeNode = {
    name?: string;
    children?: TreeNode[];
};

export type NormalizeAttrName = (name: string) => string;
export type IsTreeNode = (v: unknown) => v is TreeNode;
export type FlattenText = (value: unknown) => string;
export type NormalizeAttributes = (raw: unknown) => ElementAttribute[];

export type JsonValueBoolean = (root: JsonValue | null) => boolean;
export type JsonValueVoid = (root: JsonValue | null) => void;
export type JsonValuePath = (tree: JsonValue | null) => PathIndex;

export type BuildElementIndex = (tree: JsonValue | null, elements: unknown) => ElementIndex;
export type FindChildWithIndex = (parent: any, childName: string) => { child: any | null; index: number }
export type EnsureChild = (parent: any, childName: string, init?: Record<string, unknown>) => { child: any; index: number } | null;
export type FindChild = (parent: any, childName: string) => any | null;
export type GetNodeByIdxPath = (root: any, idxPath: number[]) => { parent: any | null; node: any | null; index: number }
export type BuildChildOrder = (tree: any) => Map<string, string[]>;
export type SetDDIBundle = (bundle: DDIBundle | null) => void;
export type SearchDDIElements = (query: string, opts?: SearchOptions) => SearchResult[];
export type GetDDIElement = (name: string) => ElementIndexEntry | null;


/* codebookActions */
export type DecodeDDIBundle = (value: unknown) => DDIBundle | null;
export type DecodeStringArray = (value: unknown) => string[];
export type LoadCodebook = (
    backend: Backend,
    hostFilePath: string,
    opts?: {
        onStage?: (stage: 'loading-ddiwr' | 'loading-file') => void;
    }
) => Promise<JsonValue | null>;
export type LoadDDIBundle = (backend: Backend) => Promise<DDIBundle | null>;
export type ListVariableNames = (backend: Backend) => Promise<string[]>;
export type ListVariableMetadata = (backend: Backend) => Promise<unknown[]>;
export type GetVariableMetadataBatch = (backend: Backend, names: string[]) => Promise<unknown[]>;
export type GetVariableMetadataOne = (backend: Backend, name: string) => Promise<unknown | null>;
export type DescribeVariable = (backend: Backend, name: string, weightVariableName?: string) => Promise<unknown | null>;
export type DescribeVariableStats = (backend: Backend, name: string, weightVariableName?: string) => Promise<unknown | null>;
export type ApplyCodebookCommand = (
    backend: Backend,
    cmdJson: string
) => Promise<{ ok: boolean; error?: string; updated?: JsonValue | null }>;

export type UpdateVariableMeta = (
    backend: Backend,
    name: string,
    patch: Record<string, unknown>
) => Promise<{ ok: boolean; error?: string; name?: string }>;

export type UpdateVariableCategories = (
    backend: Backend,
    name: string,
    payload: Record<string, unknown>
) => Promise<{ ok: boolean; error?: string }>;

export type UpdateVariableDocState = (
    backend: Backend,
    name: string,
    docState: Record<string, unknown>
) => Promise<{ ok: boolean; error?: string }>;
