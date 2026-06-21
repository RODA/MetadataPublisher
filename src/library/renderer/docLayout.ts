/** Initializes documentation panels, toolbar actions, and persisted split layout. */

import { invokeTypedMain } from '../../transport/appClient';
import { IpcInvoke } from '../../transport/ipcRoutes';
import { i18n } from '../../i18n';
import type * as DL from './docLayout.types';
import { FONT_SCALE_DEFAULT, FONT_SCALE_KEY, FONT_SCALE_MAX, FONT_SCALE_MIN } from './constants';
import { renderDocTree } from './docTree';
import { getRendererFontScale, setRendererFontScale } from './fontScaleState';
import { disposeDocSplitter, initDocSplitter } from './splitters';

let docLayoutInitialized = false;
let refreshTreeLabelsForLocaleHandler: (() => void) | null = null;

export const refreshTreeLabelsForLocale: DL.RefreshTreeLabelsForLocale = () => {
  if (refreshTreeLabelsForLocaleHandler) refreshTreeLabelsForLocaleHandler();
};

export const setRefreshTreeLabelsForLocaleHandler: DL.SetRefreshTreeLabelsForLocaleHandler = (handler) => {
  refreshTreeLabelsForLocaleHandler = typeof handler === 'function' ? handler : null;
};

export const getToolbarButtons: DL.GetToolbarButtons = () => {
  const toolbar = document.getElementById('toolbar') as HTMLElement | null;
  const slot = toolbar?.querySelector('.tree-controls') as HTMLElement | null;
  const addElement = toolbar?.querySelector('#btnAddElement') as HTMLButtonElement | null;
  const addChild = toolbar?.querySelector('#btnAddChild') as HTMLButtonElement | null;
  const addSibling = toolbar?.querySelector('#btnAddSibling') as HTMLButtonElement | null;
  const ctrlButtons = slot ? Array.from(slot.querySelectorAll('button')) as HTMLButtonElement[] : [];
  const deleteNode = slot?.querySelector('#btnDeleteNode') as HTMLButtonElement | null;
  return { toolbar, slot, addElement, addChild, addSibling, deleteNode, ctrlButtons };
};

export const renderDocPlaceholder: DL.RenderDocPlaceholder = () => {
  if (docLayoutInitialized) return;
  const docAreaEl = document.getElementById('docArea') as HTMLElement | null;
  if (!docAreaEl) return;
  docAreaEl.innerHTML = '';
  const msg = document.createElement('p');
  msg.className = 'labels-area__message';
  msg.textContent = i18n.t('page.doc.selectVariable');
  docAreaEl.appendChild(msg);
};

export const ensureDocLayout: DL.EnsureDocLayout = () => {
  if (docLayoutInitialized) return;
  const docAreaEl = document.getElementById('docArea') as HTMLElement | null;
  if (!docAreaEl) return;
  docLayoutInitialized = true;
  docAreaEl.innerHTML = '';
  const layout = document.createElement('div');
  layout.className = 'doc-layout';
  const treeArea = document.createElement('div');
  treeArea.id = 'docTreeArea';
  treeArea.className = 'doc-tree-area';
  const splitter = document.createElement('div');
  splitter.id = 'docSplitterV';
  splitter.className = 'splitter';
  splitter.setAttribute('role', 'separator');
  splitter.setAttribute('aria-orientation', 'vertical');
  splitter.tabIndex = 0;
  layout.appendChild(treeArea);
  layout.appendChild(splitter);
  const metaTop = document.createElement('div');
  metaTop.id = 'docMetaTop';
  metaTop.className = 'doc-meta-top';
  const metaDesc = document.createElement('div');
  metaDesc.id = 'docMetaDesc';
  metaDesc.className = 'doc-meta-bottom-left meta-leaf-bottom-left';
  const metaRight = document.createElement('div');
  metaRight.id = 'docMetaBottomRight';
  metaRight.className = 'doc-meta-bottom-right meta-leaf-bottom-right';
  layout.appendChild(metaTop);
  layout.appendChild(metaDesc);
  layout.appendChild(metaRight);
  docAreaEl.appendChild(layout);
  renderDocTree(treeArea);
  initDocSplitter(layout, splitter);
};

export const isDocLayoutInitialized: DL.IsDocLayoutInitialized = () => docLayoutInitialized;

export const resetDocLayout: DL.ResetDocLayout = () => {
  renderDocTree(null);
  disposeDocSplitter();
  docLayoutInitialized = false;
  const docAreaEl = document.getElementById('docArea') as HTMLElement | null;
  if (docAreaEl) docAreaEl.innerHTML = '';
};

const clampFontScale = (val: number): number => Math.min(FONT_SCALE_MAX, Math.max(FONT_SCALE_MIN, val));

export const getFontScale: DL.GetFontScale = () => getRendererFontScale();

export const applyFontScale: DL.ApplyFontScale = (val, opts) => {
  const nextFontScale = clampFontScale(val);
  setRendererFontScale(nextFontScale);
  document.documentElement.style.setProperty('--font-scale', String(nextFontScale));
  const fontScaleLabel = document.querySelector('.font-zoom__label') as HTMLSpanElement | null;
  if (fontScaleLabel) fontScaleLabel.textContent = `${Math.round(nextFontScale * 100)}%`;
  if (!opts?.persist) return;
  try { localStorage.setItem(FONT_SCALE_KEY, nextFontScale.toFixed(2)); } catch {}
  void invokeTypedMain(IpcInvoke.fontScaleSet, nextFontScale).catch(() => {
    // The live scale remains usable for this session even if host persistence fails.
  });
};

export const loadFontScale: DL.LoadFontScale = () => {
  let stored = FONT_SCALE_DEFAULT;
  try {
    const raw = localStorage.getItem(FONT_SCALE_KEY);
    const parsed = raw ? parseFloat(raw) : NaN;
    if (!Number.isNaN(parsed)) stored = parsed;
  } catch {}
  invokeTypedMain(IpcInvoke.fontScaleGet).then((val) => {
    const n = typeof val === 'number' ? val : stored;
    applyFontScale(n, { persist: false });
  }).catch(() => applyFontScale(stored, { persist: false }));
};

export { FONT_SCALE_STEP } from './constants';
