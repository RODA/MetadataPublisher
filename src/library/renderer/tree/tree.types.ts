/** JSON tree and metadata contracts consumed by renderer tree views. */

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [k: string]: JsonValue };

export type TreeNode = {
  id: string;
  label: string;
  pathIdx: number[];
  name?: string;
  repeatable?: boolean;
  children?: TreeNode[];
};

export type NormNode = {
  name: string;
  value?: string | null;
  attributes?: Record<string, string> | null;
  children?: NormNode[];
};

export type ElementsIndex = { [k: string]: string } | undefined;
export type LabelMode = 'name' | 'title' | 'both';
export type RawElements = { [k: string]: any } | undefined;

export type DatasetTreeUiState = {
  indicatorExpanded: boolean;
  varsExpanded: boolean;
  selectedKind: 'editor' | 'variable' | null;
  selectedVariable: string | null;
  variableNames: string[] | null;
  variableMetadata: VariableMeta[] | null;
  bottomTab?: 'stats' | 'doc';
};

export type VariableMeta = {
  name: string;
  label?: string;
  type?: string;
  width?: number | string | null;
  decimals?: number | string | null;
  measure?: string;
  possible_weight?: boolean;
  has_more_doc?: boolean | null;
};

export type TreeUiSnapshot = {
  expanded: Set<string>;
  focusedId: string | null;
  selectedId: string | null;
  dataset?: DatasetTreeUiState;
};

export type InitTree = () => void;
