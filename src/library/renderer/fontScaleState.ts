/** Stores and applies the renderer font scale independently of its host persistence. */

import { FONT_SCALE_DEFAULT } from './constants';

type FontScaleListener = (fontScale: number) => void;

let fontScale = FONT_SCALE_DEFAULT;
const listeners = new Set<FontScaleListener>();

export const getRendererFontScale = (): number => fontScale;

export const setRendererFontScale = (nextFontScale: number): void => {
  fontScale = nextFontScale;
  listeners.forEach((listener) => listener(fontScale));
};

export const subscribeRendererFontScale = (listener: FontScaleListener): () => void => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
