/** Variable category and labels-editor state contracts. */

export type VariableCategories = {
  values?: unknown;
  labels?: unknown;
  na_values?: unknown;
  na_range?: unknown;
  type?: unknown;
  possibleWeight?: boolean;
};

export type LabelRow = {
  value: string;
  label: string;
  isMissing: boolean;
};

export type RenderLabelsArea = (
  varName: string | null,
  categories?: VariableCategories | null,
  opts?: { loading?: boolean; error?: boolean; statsAvailable?: boolean }
) => void;

export type RerenderLabelsAreaContent = () => void;
