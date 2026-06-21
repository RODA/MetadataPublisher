/** Owns defensive copies of variable metadata and category caches. */

const copyCacheRow = <T = unknown>(row: T): T => {
  if (row && typeof row === 'object' && !Array.isArray(row)) {
    return { ...(row as Record<string, unknown>) } as T;
  }
  return row;
};

let variableListLoading = false;
let variableMetadataCache: unknown[] | null = null;
let variableNamesCache: string[] | null = null;
let variablePrefetchPromise: Promise<void> | null = null;

export const getRendererVariableNamesCache = (): string[] | null => {
  return variableNamesCache ? [...variableNamesCache] : null;
};

export const setRendererVariableNamesCache = (nextVariableNamesCache: string[] | null): void => {
  variableNamesCache = Array.isArray(nextVariableNamesCache) ? [...nextVariableNamesCache] : null;
};

export const getRendererVariableMetadataCache = <T = unknown>(): T[] | null => {
  return variableMetadataCache ? variableMetadataCache.map((row) => copyCacheRow(row)) as T[] : null;
};

export const setRendererVariableMetadataCache = (nextVariableMetadataCache: unknown[] | null): void => {
  variableMetadataCache = Array.isArray(nextVariableMetadataCache)
    ? nextVariableMetadataCache.map((row) => copyCacheRow(row))
    : null;
};

export const resetRendererVariableCache = (): void => {
  variableListLoading = false;
  variableMetadataCache = null;
  variableNamesCache = null;
  variablePrefetchPromise = null;
};

export const isRendererVariableListLoading = (): boolean => variableListLoading;

export const setRendererVariableListLoading = (nextVariableListLoading: boolean): void => {
  variableListLoading = nextVariableListLoading;
};

export const getRendererVariablePrefetchPromise = (): Promise<void> | null => {
  return variablePrefetchPromise;
};

export const setRendererVariablePrefetchPromise = (
  nextVariablePrefetchPromise: Promise<void> | null
): void => {
  variablePrefetchPromise = nextVariablePrefetchPromise;
};
