/** Loads dataset metadata and switches the main renderer into dataset-oriented views. */

import {
  ShowDatasetView,
  ShowDataEditorView,
  HideDatasetView
} from './dataset.types';

export const applyDatasetToolbarState = () => {
  const toolbar = document.getElementById('toolbar') as HTMLElement | null;
  const controlsSlot = toolbar?.querySelector('.tree-controls') as HTMLElement | null;
  if (!controlsSlot) return;
  const contentArea = document.querySelector('.content') as HTMLElement | null;
  const disable = !!(contentArea?.classList.contains('dataset-view') || contentArea?.classList.contains('data-editor-view'));
  const buttons = controlsSlot.querySelectorAll('button');
  buttons.forEach((button) => {
    const btn = button as HTMLButtonElement;
    if (disable) {
      if (!btn.dataset.dsLock) btn.dataset.dsLock = btn.disabled ? '1' : '0';
      btn.disabled = true;
    } else if (btn.dataset.dsLock) {
      if (btn.dataset.dsLock === '0') btn.disabled = false;
      delete btn.dataset.dsLock;
    }
  });
  controlsSlot.classList.toggle('dataset-controls-disabled', disable);
};

type ContentView = 'metadata' | 'dataset' | 'data-editor';

const setContentView = (mode: ContentView) => {
  const contentArea = document.querySelector('.content') as HTMLElement | null;
  if (!contentArea) return;
  if (mode === 'metadata') {
    contentArea.classList.remove('dataset-view', 'data-editor-view');
  } else if (mode === 'dataset') {
    contentArea.classList.add('dataset-view');
    contentArea.classList.remove('data-editor-view');
  } else if (mode === 'data-editor') {
    contentArea.classList.add('data-editor-view');
    contentArea.classList.remove('dataset-view');
  }
  applyDatasetToolbarState();
};

export const showDatasetView: ShowDatasetView = () => {
  setContentView('dataset');
};

export const showDataEditorView: ShowDataEditorView = () => {
  setContentView('data-editor');
};

export const hideDatasetView: HideDatasetView = () => {
  setContentView('metadata');
};
