import { FONT_SCALE_DEFAULT } from './constants';

type RendererState = {
  datasetMissing: boolean;
  datasetSelectionKind: RendererDatasetSelectionKind;
  datasetSelectedVariable: string | null;
  enterCommitListenerInstalled: boolean;
  fontScale: number;
  lastDatasetSelectedVariable: string | null;
  suppressCommitUntil: number;
  variableListLoading: boolean;
  variableMetadataCache: unknown[] | null;
  variableNamesCache: string[] | null;
  variablePrefetchPromise: Promise<void> | null;
  weightVariableName: string | null;
};

type RendererStateListener = (state: Readonly<RendererState>) => void;
export type RendererDatasetSelectionKind = 'editor' | 'variable' | null;

const copyCacheRow = <T = unknown>(row: T): T => {
  if (row && typeof row === 'object' && !Array.isArray(row)) {
    return { ...(row as Record<string, unknown>) } as T;
  }
  return row;
};

const createInitialState = (): RendererState => ({
  datasetMissing: false,
  datasetSelectionKind: null,
  datasetSelectedVariable: null,
  enterCommitListenerInstalled: false,
  fontScale: FONT_SCALE_DEFAULT,
  lastDatasetSelectedVariable: null,
  suppressCommitUntil: 0,
  variableListLoading: false,
  variableMetadataCache: null,
  variableNamesCache: null,
  variablePrefetchPromise: null,
  weightVariableName: null,
});

class RendererStore {
  private state = createInitialState();
  private listeners = new Set<RendererStateListener>();

  getState(): Readonly<RendererState> {
    return this.state;
  }

  update(patch: Partial<RendererState>): void {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener(this.state));
  }

  subscribe(listener: RendererStateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export const rendererStore = new RendererStore();

export const getRendererFontScale = (): number => rendererStore.getState().fontScale;

export const setRendererFontScale = (fontScale: number): void => {
  rendererStore.update({ fontScale });
};

export const isRendererDatasetMissing = (): boolean => rendererStore.getState().datasetMissing;

export const setRendererDatasetMissing = (datasetMissing: boolean): void => {
  rendererStore.update({ datasetMissing });
};

export const getRendererDatasetSelectionKind = (): RendererDatasetSelectionKind => {
  return rendererStore.getState().datasetSelectionKind;
};

export const setRendererDatasetSelectionKind = (datasetSelectionKind: RendererDatasetSelectionKind): void => {
  rendererStore.update({ datasetSelectionKind });
};

export const getRendererDatasetSelectedVariable = (): string | null => {
  return rendererStore.getState().datasetSelectedVariable;
};

export const setRendererDatasetSelectedVariable = (datasetSelectedVariable: string | null): void => {
  rendererStore.update({ datasetSelectedVariable });
};

export const getLastRendererDatasetSelectedVariable = (): string | null => {
  return rendererStore.getState().lastDatasetSelectedVariable;
};

export const setLastRendererDatasetSelectedVariable = (lastDatasetSelectedVariable: string | null): void => {
  rendererStore.update({ lastDatasetSelectedVariable });
};

export const setRendererDatasetSelection = (
  datasetSelectionKind: RendererDatasetSelectionKind,
  datasetSelectedVariable: string | null
): void => {
  rendererStore.update({ datasetSelectionKind, datasetSelectedVariable });
};

export const resetRendererDatasetSelection = (): void => {
  rendererStore.update({
    datasetSelectionKind: null,
    datasetSelectedVariable: null,
    lastDatasetSelectedVariable: null,
  });
};

export const getRendererVariableNamesCache = (): string[] | null => {
  const names = rendererStore.getState().variableNamesCache;
  return names ? [...names] : null;
};

export const setRendererVariableNamesCache = (variableNamesCache: string[] | null): void => {
  rendererStore.update({
    variableNamesCache: Array.isArray(variableNamesCache) ? [...variableNamesCache] : null,
  });
};

export const getRendererVariableMetadataCache = <T = unknown>(): T[] | null => {
  const rows = rendererStore.getState().variableMetadataCache;
  return rows ? rows.map((row) => copyCacheRow(row)) as T[] : null;
};

export const setRendererVariableMetadataCache = (variableMetadataCache: unknown[] | null): void => {
  rendererStore.update({
    variableMetadataCache: Array.isArray(variableMetadataCache)
      ? variableMetadataCache.map((row) => copyCacheRow(row))
      : null,
  });
};

export const resetRendererVariableCache = (): void => {
  rendererStore.update({
    variableListLoading: false,
    variableMetadataCache: null,
    variableNamesCache: null,
    variablePrefetchPromise: null,
  });
};

export const isRendererVariableListLoading = (): boolean => {
  return rendererStore.getState().variableListLoading;
};

export const setRendererVariableListLoading = (variableListLoading: boolean): void => {
  rendererStore.update({ variableListLoading });
};

export const getRendererVariablePrefetchPromise = (): Promise<void> | null => {
  return rendererStore.getState().variablePrefetchPromise;
};

export const setRendererVariablePrefetchPromise = (variablePrefetchPromise: Promise<void> | null): void => {
  rendererStore.update({ variablePrefetchPromise });
};

export const getRendererWeightVariableName = (): string | null => {
  return rendererStore.getState().weightVariableName;
};

export const setRendererWeightVariableName = (weightVariableName: string | null): void => {
  rendererStore.update({ weightVariableName });
};

export const isEnterCommitListenerInstalled = (): boolean => {
  return rendererStore.getState().enterCommitListenerInstalled;
};

export const markEnterCommitListenerInstalled = (): void => {
  rendererStore.update({ enterCommitListenerInstalled: true });
};

export const suppressCommitFor = (durationMs: number): void => {
  const safeDuration = Number.isFinite(durationMs) ? Math.max(0, durationMs) : 0;
  rendererStore.update({ suppressCommitUntil: Date.now() + safeDuration });
};

export const shouldSuppressCommit = (): boolean => {
  return Date.now() < rendererStore.getState().suppressCommitUntil;
};
