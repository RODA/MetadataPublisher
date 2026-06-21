/** Implements draggable panel splitters and persists normalized layout fractions. */

import { invokeTypedMain, sendMain } from '../../transport/appClient';
import { IpcInvoke, IpcSend } from '../../transport/ipcRoutes';

import {
  InitSplitter,
  InitDatasetSplitters,
  InitDocSplitter,
  EnsureMetaSplitSettings,
  InitLeafSplitter,
  InitLeafBottomSplitter
} from './splitters.types';
import { createLifecycleOwnerRegistry } from './lifecycleOwners';

const metaLeafSplitState: Record<string, number> = {};
const metaLeafBottomSplitState: Record<string, number> = {};
let metaSplitSettingsLoaded = false;
const splitterOwners = createLifecycleOwnerRegistry();

export const disposeDocSplitter = (): void => splitterOwners.dispose('doc');
export const disposeMetaLeafSplitters = (): void => splitterOwners.disposeMatching((key) => key.startsWith('meta-leaf:'));
export const disposeAllSplitters = (): void => splitterOwners.disposeAll();

export const initSplitter: InitSplitter = () => {
  splitterOwners.dispose('main');
  const LS_KEY = 'mp-left-width';
  const root = document.documentElement;
  const content = document.querySelector('.content') as HTMLElement | null;
  const treeArea = document.querySelector('.tree-area') as HTMLElement | null;
  const splitter = document.getElementById('splitter') as HTMLElement | null;
  const DATASET_MIN_WIDTH = 320 + 280 + 4;

  if (!content || !splitter) return;
  const owner = splitterOwners.begin('main');

  const getCssVarPx = (name: string): number => {
    const v = getComputedStyle(root).getPropertyValue(name).trim();
    return parseFloat(v.replace('px', '')) || 0;
  };

  const setTreeWidth = (px: number) => {
    root.style.setProperty('--tree-width', `${px}px`);
  };

  try {
    const saved = localStorage.getItem(LS_KEY);
    if (saved) setTreeWidth(parseFloat(saved));
  } catch {}

  const defaultLeft = getCssVarPx('--tree-width');
  const splitterWidth = getCssVarPx('--splitter-width') || 3;
  const getScrollReserve = () => {
    if (!treeArea) return 0;
    // Only reserve extra space if actual scrollbars are present (content overflows).
    if (treeArea.scrollHeight <= treeArea.clientHeight) return 0;
    const diff = treeArea.offsetWidth - treeArea.clientWidth;
    return diff > 0 ? diff : 0;
  };
  const getMinLeft = () => (getCssVarPx('--tree-min-width') || 200) + getScrollReserve();
  const getMinMeta = () => Math.max(getCssVarPx('--meta-min-width') || 260, DATASET_MIN_WIDTH);

  let dragging = false;
  let pendingRaf = false;
  let lastClientX = 0;

  const scheduleMove = () => {
    if (pendingRaf || !dragging) return;
    pendingRaf = true;
    window.requestAnimationFrame(() => {
      pendingRaf = false;
      if (!dragging) return;
      const rect = content.getBoundingClientRect();
      const MIN_LEFT = getMinLeft();
      const MIN_META = getMinMeta();
      const contentWidth = rect.width;
      const maxLeft = contentWidth - splitterWidth - MIN_META;
      let nextLeft = lastClientX - rect.left - splitterWidth / 2;
      nextLeft = Math.max(MIN_LEFT, Math.min(maxLeft, nextLeft));
      setTreeWidth(Math.round(nextLeft));
    });
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!dragging) return;
    lastClientX = e.clientX;
    scheduleMove();
  };

  const stopDragging = () => {
    if (!dragging) return;
    dragging = false;
    document.body.classList.remove('dragging');
    scheduleMove();
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', stopDragging);
    try {
      const current = getCssVarPx('--tree-width');
      localStorage.setItem(LS_KEY, String(current));
    } catch {}
  };

  splitter.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    dragging = true;
    lastClientX = e.clientX;
    document.body.classList.add('dragging');
    window.addEventListener('pointermove', onPointerMove, { signal: owner.signal });
    window.addEventListener('pointerup', stopDragging, { signal: owner.signal });
  }, { signal: owner.signal });

  splitter.addEventListener('keydown', (e: KeyboardEvent) => {
    const step = e.shiftKey ? 20 : 10;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const current = getCssVarPx('--tree-width');
      const rect = content.getBoundingClientRect();
      const contentWidth = rect.width;
      const MIN_LEFT = getMinLeft();
      const MIN_META = getMinMeta();
      const maxLeft = contentWidth - splitterWidth - MIN_META;
      const delta = e.key === 'ArrowLeft' ? -step : step;
      const next = Math.max(MIN_LEFT, Math.min(maxLeft, current + delta));
      setTreeWidth(next);
      try { localStorage.setItem(LS_KEY, String(next)); } catch {}
      e.preventDefault();
    } else if (e.key === 'Enter') {
      setTreeWidth(defaultLeft);
      try { localStorage.setItem(LS_KEY, String(defaultLeft)); } catch {}
    }
  }, { signal: owner.signal });

  splitter.addEventListener('dblclick', () => {
    setTreeWidth(defaultLeft);
    try { localStorage.setItem(LS_KEY, String(defaultLeft)); } catch {}
  }, { signal: owner.signal });
};

export const initDatasetSplitters: InitDatasetSplitters = () => {
  splitterOwners.dispose('dataset');
  const area = document.getElementById('datasetArea') as HTMLElement | null;
  const splitTopV = document.getElementById('dsSplitterTopV') as HTMLElement | null;
  const splitH = document.getElementById('dsSplitterH') as HTMLElement | null;
  if (!area || !splitTopV || !splitH) return;
  const owner = splitterOwners.begin('dataset');

  const getRect = () => area.getBoundingClientRect();
  const TOP_LEFT_MIN = 240;
  const TOP_RIGHT_MIN = 240;

  let topLeftFrac = 0.5;
  let topFrac = 0.5;

  const applyFromFrac = () => {
    if (owner.signal.aborted) return;
    const rect = getRect();
    const topSplitWidth = splitTopV.getBoundingClientRect().width || 2;
    area.style.setProperty('--ds-top-left-width', `${Math.round((rect.width - topSplitWidth) * topLeftFrac)}px`);
    area.style.setProperty('--ds-top-height', `${Math.round(rect.height * topFrac)}px`);
  };

  invokeTypedMain(IpcInvoke.splitDatasetGet)
    .then((v) => {
      if (v && typeof v === 'object') {
        const lfTop = Number((v as any).topLeft ?? (v as any).left);
        const tf = Number((v as any).top);
        if (Number.isFinite(lfTop) && lfTop > 0 && lfTop < 1) topLeftFrac = lfTop;
        if (Number.isFinite(tf) && tf > 0 && tf < 1) topFrac = tf;
      }
    })
    .finally(() => applyFromFrac())
    .catch(() => applyFromFrac());

  window.addEventListener('resize', () => applyFromFrac(), { signal: owner.signal });
  try {
    const contentArea = document.querySelector('.content') as HTMLElement | null;
    if (contentArea) {
      const obs = new MutationObserver(() => {
        if (contentArea.classList.contains('dataset-view')) {
          window.requestAnimationFrame(() => applyFromFrac());
        }
      });
      obs.observe(contentArea, { attributes: true, attributeFilter: ['class'] });
      owner.onDispose(() => obs.disconnect());
    }
  } catch {}

  const saveFracs = () => {
    const rect = getRect();
    const topSplitWidth = splitTopV.getBoundingClientRect().width || 2;
    const usableTopWidth = Math.max(1, rect.width - topSplitWidth);
    const topLeftPx = parseFloat(getComputedStyle(area).getPropertyValue('--ds-top-left-width').replace('px', '').trim()) || 0;
    const topPx = parseFloat(getComputedStyle(area).getPropertyValue('--ds-top-height').replace('px', '').trim()) || 0;
    topLeftFrac = Math.max(0.05, Math.min(0.95, topLeftPx / usableTopWidth));
    topFrac = Math.max(0.1, Math.min(0.9, topPx / Math.max(1, rect.height)));
    try { sendMain(IpcSend.splitDatasetSet, topLeftFrac, topFrac); } catch {}
  };

  const setTopLeft = (px: number) => {
    const rect = getRect();
    const splitWidth = splitTopV.getBoundingClientRect().width || 2;
    const min = TOP_LEFT_MIN;
    const max = Math.max(min, rect.width - splitWidth - TOP_RIGHT_MIN);
    area.style.setProperty('--ds-top-left-width', `${Math.min(max, Math.max(min, Math.round(px)))}px`);
  };
  const setTop = (px: number) => {
    const rect = getRect();
    const min = 120;
    const max = Math.max(min, rect.height - 120);
    area.style.setProperty('--ds-top-height', `${Math.min(max, Math.max(min, Math.round(px)))}px`);
  };
  let draggingTopV = false;
  const onMoveTopV = (e: MouseEvent) => {
    if (!draggingTopV) return;
    setTopLeft(e.clientX - getRect().left);
  };
  const endTopV = () => {
    draggingTopV = false;
    window.removeEventListener('mousemove', onMoveTopV);
    window.removeEventListener('mouseup', endTopV);
    saveFracs();
  };
  splitTopV.addEventListener('mousedown', (e) => {
    draggingTopV = true;
    window.addEventListener('mousemove', onMoveTopV, { signal: owner.signal });
    window.addEventListener('mouseup', endTopV, { signal: owner.signal });
    e.preventDefault();
  }, { signal: owner.signal });
  splitTopV.addEventListener('keydown', (e) => {
    const step = (e.shiftKey ? 25 : 10);
    const current = parseFloat(getComputedStyle(area).getPropertyValue('--ds-top-left-width').replace('px', '').trim()) || 0;
    if (e.key === 'ArrowLeft') { setTopLeft(current - step); e.preventDefault(); }
    if (e.key === 'ArrowRight') { setTopLeft(current + step); e.preventDefault(); }
    saveFracs();
  }, { signal: owner.signal });

  let draggingH = false;
  const onMoveH = (e: MouseEvent) => {
    if (!draggingH) return;
    setTop(e.clientY - getRect().top);
  };
  const endH = () => {
    draggingH = false;
    window.removeEventListener('mousemove', onMoveH);
    window.removeEventListener('mouseup', endH);
    saveFracs();
  };
  splitH.addEventListener('mousedown', (e) => {
    draggingH = true;
    window.addEventListener('mousemove', onMoveH, { signal: owner.signal });
    window.addEventListener('mouseup', endH, { signal: owner.signal });
    e.preventDefault();
  }, { signal: owner.signal });
  splitH.addEventListener('keydown', (e) => {
    const step = (e.shiftKey ? 25 : 10);
    const current = parseFloat(getComputedStyle(area).getPropertyValue('--ds-top-height').replace('px', '').trim()) || 0;
    if (e.key === 'ArrowUp') { setTop(current - step); e.preventDefault(); }
    if (e.key === 'ArrowDown') { setTop(current + step); e.preventDefault(); }
    saveFracs();
  }, { signal: owner.signal });
};

export const initDocSplitter: InitDocSplitter = (container, splitter) => {
  const owner = splitterOwners.begin('doc');
  const MIN_LEFT = 200;
  const MIN_RIGHT = 200;

  const getRect = () => container.getBoundingClientRect();

  let leftFrac = 0.5;

  const applyFromFrac = () => {
    if (owner.signal.aborted) return;
    const rect = getRect();
    const splitWidth = splitter.getBoundingClientRect().width || 2;
    const usableWidth = Math.max(1, rect.width - splitWidth);
    const min = MIN_LEFT;
    const max = Math.max(min, usableWidth - MIN_RIGHT);
    const targetPx = Math.min(max, Math.max(min, Math.round(usableWidth * leftFrac)));
    container.style.setProperty('--doc-left-width', `${targetPx}px`);
  };

  invokeTypedMain(IpcInvoke.splitDocGet)
    .then((v) => {
      if (v && typeof v === 'object') {
        const lf = Number((v as any).left);
        if (Number.isFinite(lf) && lf > 0 && lf < 1) leftFrac = lf;
      }
    })
    .finally(() => applyFromFrac())
    .catch(() => applyFromFrac());

  window.addEventListener('resize', applyFromFrac, { signal: owner.signal });

  const saveFrac = () => {
    const rect = getRect();
    const splitWidth = splitter.getBoundingClientRect().width || 2;
    const usableWidth = Math.max(1, rect.width - splitWidth);
    const leftPx = parseFloat(getComputedStyle(container).getPropertyValue('--doc-left-width').replace('px', '').trim()) || 0;
    if (usableWidth > 0) {
      leftFrac = Math.max(0.05, Math.min(0.95, leftPx / usableWidth));
      try { sendMain(IpcSend.splitDocSet, leftFrac); } catch {}
    }
  };

  const setLeft = (px: number) => {
    const rect = getRect();
    const splitWidth = splitter.getBoundingClientRect().width || 2;
    const min = MIN_LEFT;
    const max = Math.max(min, rect.width - splitWidth - MIN_RIGHT);
    const clamped = Math.min(max, Math.max(min, Math.round(px)));
    container.style.setProperty('--doc-left-width', `${clamped}px`);
    saveFrac();
  };

  let dragging = false;
  const onMove = (e: MouseEvent) => {
    if (!dragging) return;
    const rect = getRect();
    setLeft(e.clientX - rect.left);
  };
  const endDrag = () => {
    dragging = false;
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', endDrag);
  };

  splitter.addEventListener('mousedown', (e) => {
    dragging = true;
    window.addEventListener('mousemove', onMove, { signal: owner.signal });
    window.addEventListener('mouseup', endDrag, { signal: owner.signal });
    e.preventDefault();
  }, { signal: owner.signal });

  splitter.addEventListener('keydown', (e: KeyboardEvent) => {
    const step = e.shiftKey ? 25 : 10;
    const current = parseFloat(getComputedStyle(container).getPropertyValue('--doc-left-width').replace('px', '').trim()) || 0;
    if (e.key === 'ArrowLeft') { setLeft(current - step); e.preventDefault(); }
    if (e.key === 'ArrowRight') { setLeft(current + step); e.preventDefault(); }
    // saveFrac is called by setLeft
  }, { signal: owner.signal });
};

export const ensureMetaSplitSettings: EnsureMetaSplitSettings = () => {
  if (metaSplitSettingsLoaded) return;
  metaSplitSettingsLoaded = true;
  try {
    invokeTypedMain(IpcInvoke.splitMetaGet).then((v) => {
      if (v && typeof v === 'object') {
        const t = Number((v as any).top);
        const l = Number((v as any).left);
        if (Number.isFinite(t) && t > 0 && t < 1) metaLeafSplitState.global = t;
        if (Number.isFinite(l) && l > 0 && l < 1) metaLeafBottomSplitState.global = l;
        const leaf = document.querySelector('.meta-leaf') as HTMLElement | null;
        if (leaf) {
          const topFrac = metaLeafSplitState.global ?? 0.55;
          const rect = leaf.getBoundingClientRect();
          const totalH = rect.height || 1;
          const topPx = Math.round(totalH * topFrac);
          leaf.style.setProperty('--meta-leaf-top-height', `${topPx}px`);
          const bottom = leaf.querySelector('.meta-leaf-bottom') as HTMLElement | null;
          if (bottom) {
            const leftFrac = metaLeafBottomSplitState.global ?? 0.5;
            const rectB = bottom.getBoundingClientRect();
            const totalW = rectB.width || 1;
            const leftPx = Math.round(totalW * leftFrac);
            bottom.style.setProperty('--meta-leaf-left-width', `${leftPx}px`);
          }
        }
      }
    }).catch(() => {});
  } catch {}
};

export const initLeafSplitter: InitLeafSplitter = (container, splitter, key) => {
  const owner = splitterOwners.begin(`meta-leaf:top:${key}`);
  const MIN_TOP = 120;
  const MIN_BOTTOM = 160;
  ensureMetaSplitSettings();
  let frac = typeof metaLeafSplitState[key] === 'number' ? metaLeafSplitState[key] : 0.55;

  const applyFromFrac = () => {
    if (owner.signal.aborted) return;
    const rect = container.getBoundingClientRect();
    const total = rect.height || 1;
    const maxTop = Math.max(MIN_TOP, total - MIN_BOTTOM);
    const topPx = Math.min(maxTop, Math.max(MIN_TOP, total * frac));
    container.style.setProperty('--meta-leaf-top-height', `${Math.round(topPx)}px`);
  };

  applyFromFrac();
  window.addEventListener('resize', applyFromFrac, { signal: owner.signal });

  let dragging = false;
  const onMove = (e: MouseEvent) => {
    if (!dragging) return;
    const rect = container.getBoundingClientRect();
    const y = e.clientY - rect.top;
    const maxTop = Math.max(MIN_TOP, rect.height - MIN_BOTTOM);
    const topPx = Math.min(maxTop, Math.max(MIN_TOP, y));
    container.style.setProperty('--meta-leaf-top-height', `${Math.round(topPx)}px`);
    if (rect.height > 0) {
      frac = topPx / rect.height;
      metaLeafSplitState[key] = frac;
      const leftFrac = metaLeafBottomSplitState[key] ?? 0.5;
      try { sendMain(IpcSend.splitMetaSet, frac, leftFrac); } catch {}
    }
  };
  const endDrag = () => {
    dragging = false;
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', endDrag);
  };
  splitter.addEventListener('mousedown', (e) => {
    dragging = true;
    window.addEventListener('mousemove', onMove, { signal: owner.signal });
    window.addEventListener('mouseup', endDrag, { signal: owner.signal });
    e.preventDefault();
  }, { signal: owner.signal });
};

export const initLeafBottomSplitter: InitLeafBottomSplitter = (container, splitter, key) => {
  const owner = splitterOwners.begin(`meta-leaf:bottom:${key}`);
  const MIN_LEFT = 160;
  const MIN_RIGHT = 160;
  ensureMetaSplitSettings();
  let frac = typeof metaLeafBottomSplitState[key] === 'number' ? metaLeafBottomSplitState[key] : 0.5;

  const applyFromFrac = () => {
    if (owner.signal.aborted) return;
    const rect = container.getBoundingClientRect();
    const total = rect.width || 1;
    const maxLeft = Math.max(MIN_LEFT, total - MIN_RIGHT);
    const leftPx = Math.min(maxLeft, Math.max(MIN_LEFT, total * frac));
    container.style.setProperty('--meta-leaf-left-width', `${Math.round(leftPx)}px`);
  };

  applyFromFrac();
  window.addEventListener('resize', applyFromFrac, { signal: owner.signal });

  let dragging = false;
  const onMove = (e: MouseEvent) => {
    if (!dragging) return;
    const rect = container.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const maxLeft = Math.max(MIN_LEFT, rect.width - MIN_RIGHT);
    const leftPx = Math.min(maxLeft, Math.max(MIN_LEFT, x));
    container.style.setProperty('--meta-leaf-left-width', `${Math.round(leftPx)}px`);
    if (rect.width > 0) {
      frac = leftPx / rect.width;
      metaLeafBottomSplitState[key] = frac;
      const topFrac = metaLeafSplitState[key] ?? 0.55;
      try { sendMain(IpcSend.splitMetaSet, topFrac, frac); } catch {}
    }
  };
  const endDrag = () => {
    dragging = false;
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', endDrag);
  };
  splitter.addEventListener('mousedown', (e) => {
    dragging = true;
    window.addEventListener('mousemove', onMove, { signal: owner.signal });
    window.addEventListener('mouseup', endDrag, { signal: owner.signal });
    e.preventDefault();
  }, { signal: owner.signal });
};
