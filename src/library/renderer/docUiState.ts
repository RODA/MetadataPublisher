/** Centralizes active documentation tabs and the currently rendered metadata state. */

import type { DocMetaState } from './docMeta.types';

export type MetaUiFieldState = { height?: number };
export type MetaUiState = { contentHeight?: number; attrs: Record<string, MetaUiFieldState> };

const docMetaStateByVariable: Record<string, Record<string, DocMetaState>> = {};
const metaUiStateByPath: Record<string, MetaUiState> = {};

export const getDocMetaStateByVariable = () => docMetaStateByVariable;

export const getDocMetaStateBucket = (variableKey: string) => {
  return (docMetaStateByVariable[variableKey] ||= {});
};

export const hasDocMetaAttribute = (
  predicate: (name: string, state: { enabled: boolean; value: string }) => boolean
) => {
  return Object.values(docMetaStateByVariable).some((bucket) =>
    Object.values(bucket).some((state) =>
      Object.entries(state.attrs || {}).some(([name, value]) => predicate(name, value))
    )
  );
};

export const deleteDocMetaAttributes = (predicate: (name: string) => boolean) => {
  Object.values(docMetaStateByVariable).forEach((bucket) => {
    Object.values(bucket).forEach((state) => {
      Object.keys(state.attrs || {}).forEach((name) => {
        if (predicate(name)) delete state.attrs[name];
      });
    });
  });
};

export const getMetaUiState = (pathKey: string): MetaUiState => {
  return (metaUiStateByPath[pathKey] ||= { contentHeight: undefined, attrs: {} });
};

export const setMetaUiState = (pathKey: string, state: MetaUiState) => {
  metaUiStateByPath[pathKey] = state;
};

export const clearDocUiState = () => {
  Object.keys(docMetaStateByVariable).forEach((key) => { delete docMetaStateByVariable[key]; });
  Object.keys(metaUiStateByPath).forEach((key) => { delete metaUiStateByPath[key]; });
};
