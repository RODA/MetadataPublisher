import { FONT_SCALE_DEFAULT } from './constants';

type RendererState = {
  datasetMissing: boolean;
  fontScale: number;
};

type RendererStateListener = (state: Readonly<RendererState>) => void;

const createInitialState = (): RendererState => ({
  datasetMissing: false,
  fontScale: FONT_SCALE_DEFAULT,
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
