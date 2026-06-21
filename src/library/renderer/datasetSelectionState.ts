/** Owns the selected variable and table row across dataset view rerenders. */

type DatasetSelectionState = {
  datasetMissing: boolean;
  datasetSelectionKind: RendererDatasetSelectionKind;
  datasetSelectedVariable: string | null;
  lastDatasetSelectedVariable: string | null;
};

type DatasetSelectionStateListener = (state: Readonly<DatasetSelectionState>) => void;
export type RendererDatasetSelectionKind = 'editor' | 'variable' | null;

const createInitialState = (): DatasetSelectionState => ({
  datasetMissing: false,
  datasetSelectionKind: null,
  datasetSelectedVariable: null,
  lastDatasetSelectedVariable: null,
});

class DatasetSelectionStore {
  private state = createInitialState();
  private listeners = new Set<DatasetSelectionStateListener>();

  getState(): Readonly<DatasetSelectionState> {
    return this.state;
  }

  update(patch: Partial<DatasetSelectionState>): void {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener(this.state));
  }

  subscribe(listener: DatasetSelectionStateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export const datasetSelectionStore = new DatasetSelectionStore();

export const isRendererDatasetMissing = (): boolean => datasetSelectionStore.getState().datasetMissing;

export const setRendererDatasetMissing = (datasetMissing: boolean): void => {
  datasetSelectionStore.update({ datasetMissing });
};

export const getRendererDatasetSelectionKind = (): RendererDatasetSelectionKind => {
  return datasetSelectionStore.getState().datasetSelectionKind;
};

export const setRendererDatasetSelectionKind = (datasetSelectionKind: RendererDatasetSelectionKind): void => {
  datasetSelectionStore.update({ datasetSelectionKind });
};

export const getRendererDatasetSelectedVariable = (): string | null => {
  return datasetSelectionStore.getState().datasetSelectedVariable;
};

export const setRendererDatasetSelectedVariable = (datasetSelectedVariable: string | null): void => {
  datasetSelectionStore.update({ datasetSelectedVariable });
};

export const getLastRendererDatasetSelectedVariable = (): string | null => {
  return datasetSelectionStore.getState().lastDatasetSelectedVariable;
};

export const setLastRendererDatasetSelectedVariable = (lastDatasetSelectedVariable: string | null): void => {
  datasetSelectionStore.update({ lastDatasetSelectedVariable });
};

export const setRendererDatasetSelection = (
  datasetSelectionKind: RendererDatasetSelectionKind,
  datasetSelectedVariable: string | null
): void => {
  datasetSelectionStore.update({ datasetSelectionKind, datasetSelectedVariable });
};

export const resetRendererDatasetSelection = (): void => {
  datasetSelectionStore.update({
    datasetSelectionKind: null,
    datasetSelectedVariable: null,
    lastDatasetSelectedVariable: null,
  });
};
