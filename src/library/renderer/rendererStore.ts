import { FONT_SCALE_DEFAULT } from './constants';

type RendererState = {
  datasetMissing: boolean;
  enterCommitListenerInstalled: boolean;
  fontScale: number;
  suppressCommitUntil: number;
};

type RendererStateListener = (state: Readonly<RendererState>) => void;

const createInitialState = (): RendererState => ({
  datasetMissing: false,
  enterCommitListenerInstalled: false,
  fontScale: FONT_SCALE_DEFAULT,
  suppressCommitUntil: 0,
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
