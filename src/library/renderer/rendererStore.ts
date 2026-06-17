type RendererState = {
  datasetMissing: boolean;
  datasetSelectionKind: RendererDatasetSelectionKind;
  datasetSelectedVariable: string | null;
  lastDatasetSelectedVariable: string | null;
};

type RendererStateListener = (state: Readonly<RendererState>) => void;
export type RendererDatasetSelectionKind = 'editor' | 'variable' | null;

const createInitialState = (): RendererState => ({
  datasetMissing: false,
  datasetSelectionKind: null,
  datasetSelectedVariable: null,
  lastDatasetSelectedVariable: null,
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
