// Minimal preload for the Main window: wire cover overlay listeners
import { coms } from '../modules/coms';
import { cover } from '../modules/cover';
import { contextBridge, ipcRenderer } from 'electron';
import { i18n } from '../i18n';
import * as path from 'path';
import { CheckboxControl } from '../interfaces/main';
import { renderutils } from '../library/renderutils';
import { utils } from '../library/utils';
import Sortable = require('sortablejs');

coms.on('addCover', (text: unknown) => {
  try {
    cover.addCover(typeof text === 'string' ? text : undefined);
  } catch {}
});

coms.on('removeCover', () => {
  try {
    cover.removeCover();
  } catch {}
});

export {};
let FULL_PATH_RENDERING = false;
let DEBUG_LABELS = false;
let AVOID_DATA_DSCR = true;
let labelsArea: HTMLElement | null = null;
let statsArea: HTMLElement | null = null;
let docArea: HTMLElement | null = null;
let metaArea: HTMLElement | null = null;
let metaContent: HTMLElement | null = null;
let setDatasetLoading: (visible: boolean) => void = () => {};
const I18N_BASE = path.resolve(__dirname);
let refreshTreeLabelsForLocale: (() => void) | null = null;
let weightVariableName: string | null = null;
const FONT_SCALE_KEY = 'mp-font-scale';
const FONT_SCALE_DEFAULT = 1;
const FONT_SCALE_MIN = 0.7;
const FONT_SCALE_MAX = 1.4;
const FONT_SCALE_STEP = 0.05;
let docLayoutInitialized = false;
let ensureDocLayout: (() => void) | null = null;
let renderDocPlaceholder: (() => void) | null = null;
type DocMetaAttrState = { enabled: boolean; value: string };
type DocMetaState = { hasContent: boolean; content: string; contentHeight?: number; attrs: Record<string, DocMetaAttrState> };
// Persist documentation state per variable and per element in its local doc tree
const docMetaStateByVariable: Record<string, Record<string, DocMetaState>> = {};
type MetaUiFieldState = { height?: number };
type MetaUiState = { contentHeight?: number; attrs: Record<string, MetaUiFieldState> };
const metaUiStateByPath: Record<string, MetaUiState> = {};
let docSelectedElementName: string | null = null;
let docSelectedPath: number[] | null = null;
let rawElementsForRepeatable: { [k: string]: any } | undefined;
let renderDocMetaFn: ((elementName: string) => void) | null = null;

type DocTreeNode = { name: string; children?: DocTreeNode[] };
const docTreesByVariable: Record<string, DocTreeNode> = {};

const createDefaultDocTree = (): DocTreeNode => ({
  name: 'var',
  children: [
    {
      name: 'qstn',
      children: [
        { name: 'preQTxt' },
        { name: 'qstnLit' },
        { name: 'postQTxt' },
        { name: 'ivuInstr' },
      ],
    },
    { name: 'txt' },
    { name: 'concept' },
  ],
});

const getCurrentDocTreeRoot = (): DocTreeNode => {
  const key = datasetSelectionKindGlobal === 'variable' && datasetSelectedVariableGlobal
    ? String(datasetSelectedVariableGlobal)
    : '__default__';
  if (!docTreesByVariable[key]) {
    docTreesByVariable[key] = createDefaultDocTree();
  }
  return docTreesByVariable[key];
};

const insertIntoDocTree = (root: DocTreeNode, parentName: string, childName: string) => {
  const norm = (n: string) => normalizeName(n).toLowerCase();
  const targetNorm = norm(parentName);
  const childNorm = norm(childName);
  const repeatable = isRepeatable(childNorm);

  const visit = (node: DocTreeNode): boolean => {
    if (norm(node.name) === targetNorm) {
      if (!node.children) node.children = [];
      const existing = node.children.find((c) => norm(c.name) === childNorm);
      if (existing && !repeatable) return true; // already there, not repeatable
      node.children.push({ name: childName });
      return true;
    }
    if (!node.children) return false;
    for (const child of node.children) {
      if (visit(child)) return true;
    }
    return false;
  };

  if (!visit(root)) {
    if (!root.children) root.children = [];
    // If parent not found, attach under root (avoid duplicates if not repeatable)
    const existing = root.children.find((c) => norm(c.name) === childNorm);
    if (!existing || repeatable) root.children.push({ name: childName });
  }
};

const addSiblingInDocTree = (root: DocTreeNode, path: number[] | null, targetName: string) => {
  if (!path || !path.length) return;
  const base = normalizeName(targetName);
  if (base.toLowerCase() === 'var') return;
  if (!isRepeatable(base)) return;
  const loc = getDocLocationByPath(root, path);
  if (!loc || !loc.parent.children) return;
  const siblings = loc.parent.children;
  const original = siblings[loc.index];
  const clone: DocTreeNode = {
    name: original.name,
    children: original.children ? original.children.map((c) => ({ ...c })) : undefined,
  };
  const insertAt = loc.index + 1;
  siblings.splice(insertAt, 0, clone);
  docSelectedPath = [...path.slice(0, -1), insertAt];
};

const getDocLocationByPath = (root: DocTreeNode, path: number[] | null): { parent: DocTreeNode; index: number } | null => {
  if (!path || path.length === 0) return null;
  let parent: DocTreeNode = root;
  for (let i = 0; i < path.length - 1; i += 1) {
    const idx = path[i];
    if (!parent.children || idx < 0 || idx >= parent.children.length) return null;
    parent = parent.children[idx];
  }
  const index = path[path.length - 1];
  if (!parent.children || index < 0 || index >= parent.children.length) return null;
  return { parent, index };
};

const deleteFromDocTreeByPath = (root: DocTreeNode, path: number[] | null) => {
  if (!path || path.length === 0) return;
  const loc = getDocLocationByPath(root, path);
  if (!loc || !loc.parent.children) return;
  loc.parent.children.splice(loc.index, 1);
};

function isRepeatable(base: string, _ignore?: Record<string, unknown>): boolean {
  const e = rawElementsForRepeatable ? (rawElementsForRepeatable[base] || rawElementsForRepeatable[base + ''] || undefined) : undefined;
  if (!e) return false;
  // Heuristics: consider common fields that denote multiplicity
  const v = (e.repeatable ?? e.isRepeatable ?? e.multiple ?? e.cardinality ?? e.occurs ?? e.maxOccurs) as any;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 1 && v !== 0;
  if (typeof v === 'string') {
    const s = v.toLowerCase();
    if (s === 'true' || s === 'multiple' || s === 'many' || s === 'unbounded') return true;
    const n = parseInt(s, 10); if (!Number.isNaN(n)) return n !== 1 && n !== 0;
  }
  return false;
}

function hasDocAllowedChildren(name: string | null): boolean {
  if (!name || !rawElementsForRepeatable) return false;
  const norm = normalizeName(name);
  const meta = rawElementsForRepeatable[norm] ?? rawElementsForRepeatable[name];
  if (!meta || typeof meta !== 'object') return false;
  const rawChildren = (meta as any).children ?? (meta as any).subelements ?? (meta as any).elements;
  if (!rawChildren) return false;
  if (Array.isArray(rawChildren)) return rawChildren.length > 0;
  if (typeof rawChildren === 'object') {
    return Object.values(rawChildren).some((group: any) => {
      if (Array.isArray(group)) return group.length > 0;
      if (group && typeof group === 'object' && 'name' in group) return true;
      if (typeof group === 'string' && group) return true;
      return false;
    });
  }
  return true;
}
const isDocTabActive = (): boolean => {
  const docBtn = document.getElementById('btnBottomDoc') as HTMLButtonElement | null;
  return !!docBtn && docBtn.classList.contains('is-active');
};

const labelsState: {
  currentVar: string | null;
  categories: VariableCategories | null;
  lastOptions: { loading?: boolean; error?: boolean; statsAvailable?: boolean } | undefined;
} = {
  currentVar: null,
  categories: null,
  lastOptions: undefined,
};

type StatsColumnDef = { key: StatsColumnKey; label: string };
type StatsColumnConfig = { key: StatsColumnKey; labelKey: string };

const STATS_COLUMN_CONFIGS: StatsColumnConfig[] = [
  { key: 'cpd', labelKey: 'page.stats.frequency.cumulative' },
];

const getStatsColumnDefs = (): StatsColumnDef[] => (
  STATS_COLUMN_CONFIGS.map((config) => ({
    key: config.key,
    label: i18n.t(config.labelKey),
  }))
);

type SummaryFieldDef = {
  key: SummaryFieldKey;
  label: string;
  cardLabel: string;
  dataKeys: string[];
  cardLabelClass?: string;
};

type SummaryFieldConfig = {
  key: SummaryFieldKey;
  dataKey: string;
  labelKey: string;
  extraDataKeys?: string[];
  dataKeyI18nKey?: string;
  cardLabel?: string;
  cardLabelClass?: string;
};

const SUMMARY_FIELD_CONFIGS: SummaryFieldConfig[] = [
  {
    key: 'min',
    dataKey: 'Min.',
    labelKey: 'page.summary.min.label',
    extraDataKeys: ['Minimum', 'Min'],
    dataKeyI18nKey: 'page.summary.min.key'
  },
  {
    key: 'q1',
    dataKey: '1st Qu.',
    labelKey: 'page.summary.q1.label',
    extraDataKeys: ['1st Quartile', 'Q1'],
    dataKeyI18nKey: 'page.summary.q1.key'
  },
  {
    key: 'median',
    dataKey: 'Median',
    labelKey: 'page.summary.median.label',
    extraDataKeys: ['2nd Quartile', 'Q2'],
    dataKeyI18nKey: 'page.summary.median.key'
  },
  {
    key: 'q3',
    dataKey: '3rd Qu.',
    labelKey: 'page.summary.q3.label',
    extraDataKeys: ['3rd Quartile', 'Q3'],
    dataKeyI18nKey: 'page.summary.q3.key'
  },
  {
    key: 'max',
    dataKey: 'Max.',
    labelKey: 'page.summary.max.label',
    extraDataKeys: ['Maximum', 'Max'],
    dataKeyI18nKey: 'page.summary.max.key'
  },
  {
    key: 'mean',
    dataKey: 'Mean',
    labelKey: 'page.summary.mean.label',
    extraDataKeys: ['Average', 'Avg', 'x̄'],
    cardLabel: 'x',
    cardLabelClass: 'ds-stats-summary__label--mean',
  },
  {
    key: 'stddev',
    dataKey: 'St.Dev.',
    labelKey: 'page.summary.stddev.label',
    extraDataKeys: ['Std. Dev.', 'Std Dev', 'StdDev', 'StDev', 'Std Deviation', 'Standard deviation'],
    dataKeyI18nKey: 's'
  },
];

const getSummaryFieldDefs = (): SummaryFieldDef[] => (
  SUMMARY_FIELD_CONFIGS.map((def) => {
    const dataKeys = new Set<string>();
    const pushKey = (value?: string) => {
      if (!value) return;
      const text = value.trim();
      if (text) dataKeys.add(text);
    };
    pushKey(def.dataKey);
    def.extraDataKeys?.forEach((key) => pushKey(key));
    const labelText = i18n.t(def.labelKey);
    pushKey(labelText);
    const cardLabelTextRaw = def.cardLabel ?? (def.dataKeyI18nKey ? i18n.t(def.dataKeyI18nKey) : def.dataKey);
    const cardLabelText = cardLabelTextRaw?.trim() || def.dataKey;
    pushKey(cardLabelText);
    return {
      key: def.key,
      label: labelText,
      cardLabel: cardLabelText,
      dataKeys: Array.from(dataKeys),
      cardLabelClass: def.cardLabelClass,
    };
  })
);

const statsOptions: StatsOptions = {
  weighted: false,
  rOutput: false,
  validMode: false,
  showBarChart: true,
  showLabels: true,
  showPercent: true,
  showMissing: true,
  columns: {
    cpd: false,
  },
  summary: {
    min: true,
    q1: true,
    median: true,
    q3: true,
    max: true,
    mean: true,
    stddev: true,
  },
};

const statsState: { currentVar: string | null; data: VariableStatsDetails | null; lastOpts?: { loading?: boolean; error?: boolean } } = {
  currentVar: null,
  data: null,
  lastOpts: undefined,
};

// i18n: initialize with whatever main chose (will be synced shortly)
try {
  i18n.init(i18n.getLocale(), I18N_BASE);
} catch {}

// Expose minimal API to the page
try {
  contextBridge.exposeInMainWorld('i18n', {
    t: (key: string) => i18n.t(key, undefined, I18N_BASE),
    getLocale: () => i18n.getLocale(),
    setLocale: (lang: string) => coms.sendTo('main', 'setLanguage', lang),
    translatePage: () => i18n.translateDocument(document, I18N_BASE),
  });
} catch {}

// When main announces a language change, refresh the page texts
coms.on('i18nLanguageChanged', (langUnknown: unknown) => {
  try {
    const lang = String(langUnknown);
    i18n.setLocale(lang, I18N_BASE);
    i18n.translateDocument(document, I18N_BASE);
    const statsBtn = document.getElementById('btnBottomStats') as HTMLButtonElement | null;
    const docBtn = document.getElementById('btnBottomDoc') as HTMLButtonElement | null;
    if (statsBtn) statsBtn.title = i18n.t('page.bottom.tabs.stats');
    if (docBtn) docBtn.title = i18n.t('page.bottom.tabs.doc');
    if (refreshTreeLabelsForLocale) refreshTreeLabelsForLocale();
    rerenderStatsAreaContent();
    rerenderLabelsAreaContent();
  } catch {}
});

// Auto-translate once DOM is ready, but defer heavy init until after first paint.
  try {
    const scheduleInitialUi = () => {
      const run = () => {
        try { i18n.translateDocument(document, I18N_BASE); } catch {}
        try { initSplitter(); } catch {}
        try { initTree(); } catch {}
        try { initDatasetSplitters(); } catch {}
      };
      const ric = (window as any).requestIdleCallback as ((cb: () => void, opts?: { timeout?: number }) => void) | undefined;
      const schedule = () => {
        if (typeof ric === 'function') ric(run, { timeout: 800 });
        else setTimeout(run, 0);
      };
      requestAnimationFrame(schedule);
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', scheduleInitialUi);
    } else {
      scheduleInitialUi();
    }
  } catch {}

// --- Resizable tree/metadata splitter ---
function initSplitter() {
  const LS_KEY = 'mp-left-width';
  const root = document.documentElement;
  const content = document.querySelector('.content') as HTMLElement | null;
  const treeArea = document.querySelector('.tree-area') as HTMLElement | null;
  const splitter = document.getElementById('splitter') as HTMLElement | null;
  const DATASET_MIN_WIDTH = 320 + 280 + 4;

  if (!content || !splitter) return;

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
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', stopDragging);
  });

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
  });

  splitter.addEventListener('dblclick', () => {
    setTreeWidth(defaultLeft);
    try { localStorage.setItem(LS_KEY, String(defaultLeft)); } catch {}
  });
}

// --- Dataset Area splitters (vertical and horizontal) ---
function initDatasetSplitters() {
  const area = document.getElementById('datasetArea') as HTMLElement | null;
  const splitTopV = document.getElementById('dsSplitterTopV') as HTMLElement | null;
  const splitH = document.getElementById('dsSplitterH') as HTMLElement | null;
  if (!area || !splitTopV || !splitH) return;

  const getRect = () => area.getBoundingClientRect();
  const TOP_LEFT_MIN = 240;
  const TOP_RIGHT_MIN = 240;

  let topLeftFrac = 0.5;
  let topFrac = 0.5;

  const applyFromFrac = () => {
    const rect = getRect();
    const topSplitWidth = splitTopV.getBoundingClientRect().width || 2;
    area.style.setProperty('--ds-top-left-width', `${Math.round((rect.width - topSplitWidth) * topLeftFrac)}px`);
    area.style.setProperty('--ds-top-height', `${Math.round(rect.height * topFrac)}px`);
  };

  ipcRenderer.invoke('get-dataset-split')
    .then((v: any) => {
      if (v && typeof v === 'object') {
        const lfTop = Number((v as any).topLeft ?? (v as any).left);
        const tf = Number(v.top);
        if (Number.isFinite(lfTop) && lfTop > 0 && lfTop < 1) topLeftFrac = lfTop;
        if (Number.isFinite(tf) && tf > 0 && tf < 1) topFrac = tf;
      }
    })
    .finally(() => applyFromFrac())
    .catch(() => applyFromFrac());

  window.addEventListener('resize', () => applyFromFrac());
  try {
    const contentArea = document.querySelector('.content') as HTMLElement | null;
    if (contentArea) {
      const obs = new MutationObserver(() => {
        if (contentArea.classList.contains('dataset-view')) {
          window.requestAnimationFrame(() => applyFromFrac());
        }
      });
      obs.observe(contentArea, { attributes: true, attributeFilter: ['class'] });
    }
  } catch {}

  const saveFracs = () => {
    const rect = getRect();
    const topSplitWidth = splitTopV.getBoundingClientRect().width || 2;
    const usableTopWidth = Math.max(1, rect.width - topSplitWidth);
    const topLeftPx = parseFloat(getComputedStyle(area).getPropertyValue('--ds-top-left-width').replace('px', '').trim()) || 0;
    const topPx  = parseFloat(getComputedStyle(area).getPropertyValue('--ds-top-height').replace('px', '').trim()) || 0;
    topLeftFrac = Math.max(0.05, Math.min(0.95, topLeftPx / usableTopWidth));
    topFrac = Math.max(0.1, Math.min(0.9, topPx / Math.max(1, rect.height)));
    try { ipcRenderer.send('set-dataset-split', topLeftFrac, topFrac); } catch {}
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
    const min = 120; const max = Math.max(min, rect.height - 120);
    area.style.setProperty('--ds-top-height', `${Math.min(max, Math.max(min, Math.round(px)))}px`);
  };
  let draggingTopV = false;
  const onMoveTopV = (e: MouseEvent) => {
    if (!draggingTopV) return;
    setTopLeft(e.clientX - getRect().left);
  };
  const endTopV = () => { draggingTopV = false; window.removeEventListener('mousemove', onMoveTopV); window.removeEventListener('mouseup', endTopV); saveFracs(); };
  splitTopV.addEventListener('mousedown', (e) => { draggingTopV = true; window.addEventListener('mousemove', onMoveTopV); window.addEventListener('mouseup', endTopV); e.preventDefault(); });
  splitTopV.addEventListener('keydown', (e) => {
    const step = (e.shiftKey ? 25 : 10);
    const current = parseFloat(getComputedStyle(area).getPropertyValue('--ds-top-left-width').replace('px', '').trim()) || 0;
    if (e.key === 'ArrowLeft') { setTopLeft(current - step); e.preventDefault(); }
    if (e.key === 'ArrowRight') { setTopLeft(current + step); e.preventDefault(); }
    saveFracs();
  });

  let draggingH = false;
  const onMoveH = (e: MouseEvent) => {
    if (!draggingH) return;
    setTop(e.clientY - getRect().top);
  };
  const endH = () => { draggingH = false; window.removeEventListener('mousemove', onMoveH); window.removeEventListener('mouseup', endH); saveFracs(); };
  splitH.addEventListener('mousedown', (e) => { draggingH = true; window.addEventListener('mousemove', onMoveH); window.addEventListener('mouseup', endH); e.preventDefault(); });
  splitH.addEventListener('keydown', (e) => {
    const step = (e.shiftKey ? 25 : 10);
    const current = parseFloat(getComputedStyle(area).getPropertyValue('--ds-top-height').replace('px', '').trim()) || 0;
    if (e.key === 'ArrowUp') { setTop(current - step); e.preventDefault(); }
    if (e.key === 'ArrowDown') { setTop(current + step); e.preventDefault(); }
    saveFracs();
  });
}

function initDocSplitter(container: HTMLElement, splitter: HTMLElement) {
  const MIN_LEFT = 200;
  const MIN_RIGHT = 200;

  const getRect = () => container.getBoundingClientRect();

  let leftFrac = 0.5;

  const applyFromFrac = () => {
    const rect = getRect();
    const splitWidth = splitter.getBoundingClientRect().width || 2;
    const usableWidth = Math.max(1, rect.width - splitWidth);
    const min = MIN_LEFT;
    const max = Math.max(min, usableWidth - MIN_RIGHT);
    const targetPx = Math.min(max, Math.max(min, Math.round(usableWidth * leftFrac)));
    container.style.setProperty('--doc-left-width', `${targetPx}px`);
  };

  ipcRenderer.invoke('get-doc-split')
    .then((v: any) => {
      if (v && typeof v === 'object') {
        const lf = Number((v as any).left);
        if (Number.isFinite(lf) && lf > 0 && lf < 1) leftFrac = lf;
      }
    })
    .finally(() => applyFromFrac())
    .catch(() => applyFromFrac());

  window.addEventListener('resize', applyFromFrac);

  const saveFrac = () => {
    const rect = getRect();
    const splitWidth = splitter.getBoundingClientRect().width || 2;
    const usableWidth = Math.max(1, rect.width - splitWidth);
    const leftPx = parseFloat(getComputedStyle(container).getPropertyValue('--doc-left-width').replace('px', '').trim()) || 0;
    if (usableWidth > 0) {
      leftFrac = Math.max(0.05, Math.min(0.95, leftPx / usableWidth));
      try { ipcRenderer.send('set-doc-split', leftFrac); } catch {}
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
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', endDrag);
    e.preventDefault();
  });

  splitter.addEventListener('keydown', (e: KeyboardEvent) => {
    const step = e.shiftKey ? 25 : 10;
    const current = parseFloat(getComputedStyle(container).getPropertyValue('--doc-left-width').replace('px', '').trim()) || 0;
    if (e.key === 'ArrowLeft') { setLeft(current - step); e.preventDefault(); }
    if (e.key === 'ArrowRight') { setLeft(current + step); e.preventDefault(); }
    // saveFrac is called by setLeft
  });
}

function ensureMetaSplitSettings() {
  if (metaSplitSettingsLoaded) return;
  metaSplitSettingsLoaded = true;
  try {
    ipcRenderer.invoke('get-meta-split').then((v: any) => {
      if (v && typeof v === 'object') {
        const t = Number(v.top);
        const l = Number(v.left);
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
}

function initLeafSplitter(container: HTMLElement, splitter: HTMLElement, key: string) {
  const MIN_TOP = 120;
  const MIN_BOTTOM = 160;
  ensureMetaSplitSettings();
  let frac = typeof metaLeafSplitState[key] === 'number' ? metaLeafSplitState[key] : 0.55;

  const applyFromFrac = () => {
    const rect = container.getBoundingClientRect();
    const total = rect.height || 1;
    const maxTop = Math.max(MIN_TOP, total - MIN_BOTTOM);
    const topPx = Math.min(maxTop, Math.max(MIN_TOP, total * frac));
    container.style.setProperty('--meta-leaf-top-height', `${Math.round(topPx)}px`);
  };

  applyFromFrac();
  window.addEventListener('resize', applyFromFrac);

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
      try { ipcRenderer.send('set-meta-split', frac, leftFrac); } catch {}
    }
  };
  const endDrag = () => {
    dragging = false;
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', endDrag);
  };
  splitter.addEventListener('mousedown', (e) => {
    dragging = true;
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', endDrag);
    e.preventDefault();
  });
}

function initLeafBottomSplitter(container: HTMLElement, splitter: HTMLElement, key: string) {
  const MIN_LEFT = 160;
  const MIN_RIGHT = 160;
  ensureMetaSplitSettings();
  let frac = typeof metaLeafBottomSplitState[key] === 'number' ? metaLeafBottomSplitState[key] : 0.5;

  const applyFromFrac = () => {
    const rect = container.getBoundingClientRect();
    const total = rect.width || 1;
    const maxLeft = Math.max(MIN_LEFT, total - MIN_RIGHT);
    const leftPx = Math.min(maxLeft, Math.max(MIN_LEFT, total * frac));
    container.style.setProperty('--meta-leaf-left-width', `${Math.round(leftPx)}px`);
  };

  applyFromFrac();
  window.addEventListener('resize', applyFromFrac);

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
      try { ipcRenderer.send('set-meta-split', topFrac, frac); } catch {}
    }
  };
  const endDrag = () => {
    dragging = false;
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', endDrag);
  };
  splitter.addEventListener('mousedown', (e) => {
    dragging = true;
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', endDrag);
    e.preventDefault();
  });
}

type VariableCategories = {
  values?: unknown;
  labels?: unknown;
  na_values?: unknown;
  na_range?: unknown;
  type?: unknown;
  possibleWeight?: boolean;
};

type LabelRow = {
  value: string;
  label: string;
  isMissing: boolean;
};

type NumericRange = {
  min: number;
  max: number;
};

type VariableTableDetails = {
  output: string | null;
  outputNoLabels: string | null;
  values: string[];
  names: string[];
  fre: (string | null)[];
  rel: (string | null)[];
  per: (string | null)[];
  vld: (string | null)[];
  cpd: (string | null)[];
};

type VariableSummaryDetails = {
  names: string[];
  values: (string | null)[];
};

type VariableStatsDetails = {
  unweightedTable: VariableTableDetails | null;
  weightedTable: VariableTableDetails | null;
  unweightedSummary: VariableSummaryDetails | null;
  weightedSummary: VariableSummaryDetails | null;
};

type StatsColumnKey = 'cpd';
type SummaryFieldKey = 'min' | 'q1' | 'median' | 'q3' | 'max' | 'mean' | 'stddev';

type StatsOptions = {
  weighted: boolean;
  rOutput: boolean;
  validMode: boolean;
  showBarChart: boolean;
  showLabels: boolean;
  showPercent: boolean;
  showMissing: boolean;
  columns: Record<StatsColumnKey, boolean>;
  summary: Record<SummaryFieldKey, boolean>;
};

const normalizeStringList = (src: unknown): string[] => {
  if (!Array.isArray(src)) return [];
  return src.map((value) => {
    if (value === null || value === undefined) return '';
    return String(value);
  });
};

const normalizeNumericRange = (src: unknown): NumericRange | null => {
  if (!Array.isArray(src) || src.length < 2) return null;
  const first = utils.asNumeric(src[0]);
  const second = utils.asNumeric(src[1]);
  if (Number.isNaN(first) || Number.isNaN(second)) return null;
  return {
    min: Math.min(first, second),
    max: Math.max(first, second),
  };
};

const normalizeStatColumn = (src: unknown): (string | null)[] => {
  if (!Array.isArray(src)) return [];
  return src.map((value) => {
    if (value === null || value === undefined) return null;
    const text = String(value).trim();
    if (!text || text.toLowerCase() === 'na' || text.toLowerCase() === 'nan') return null;
    return text;
  });
};

const normalizeSummaryValues = (src: unknown): (string | null)[] => {
  if (!Array.isArray(src)) return [];
  return src.map((value) => {
    if (value === null || value === undefined) return null;
    const num = utils.asNumeric(value);
    if (Number.isNaN(num)) return String(value);
    return String(num);
  });
};

const prettyXmlExample = (raw: string): string => {
  const str = (raw || '').trim();
  if (!str.startsWith('<')) return raw;
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(str, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) return raw;
    const indentNode = (node: Node, depth: number, out: string[]): void => {
      const pad = '  '.repeat(depth);
      const children = Array.from(node.childNodes);
      if (node.nodeType === Node.ELEMENT_NODE) {
        const el = node as Element;
        const attrs = Array.from(el.attributes).map((a) => `${a.name}="${a.value}"`).join(' ');
        const open = attrs ? `<${el.tagName} ${attrs}>` : `<${el.tagName}>`;
        out.push(`${pad}${open}`);
        children.forEach((child) => indentNode(child, depth + 1, out));
        out.push(`${pad}</${el.tagName}>`);
      } else if (node.nodeType === Node.TEXT_NODE) {
        const text = (node.textContent || '').trim();
        if (text) out.push(`${pad}${text}`);
      }
    };
    const lines: string[] = [];
    indentNode(doc.documentElement, 0, lines);
    return lines.join('\n');
  } catch {
    return raw;
  }
};

const normalizeOutputText = (src: unknown): string | null => {
  if (typeof src === 'string') return src;
  if (Array.isArray(src)) return src.map((value) => (value === null || value === undefined ? '' : String(value))).join('\n');
  return null;
};

const normalizeTableDetails = (src: unknown): VariableTableDetails | null => {
  if (!src || typeof src !== 'object') return null;
  const obj = src as Record<string, unknown>;
  return {
    output: normalizeOutputText(obj.output),
    outputNoLabels: normalizeOutputText((obj as any).output_nolabels),
    values: normalizeStringList(obj.values),
    names: normalizeStringList(obj.names),
    fre: normalizeStatColumn(obj.fre),
    rel: normalizeStatColumn(obj.rel),
    per: normalizeStatColumn(obj.per),
    vld: normalizeStatColumn(obj.vld),
    cpd: normalizeStatColumn(obj.cpd),
  };
};

const normalizeSummaryDetails = (src: unknown): VariableSummaryDetails | null => {
  if (!src || typeof src !== 'object') return null;
  const obj = src as Record<string, unknown>;
  return {
    names: normalizeStringList(obj.names),
    values: normalizeSummaryValues(obj.values),
  };
};

const isValueWithinRange = (value: string, range: NumericRange | null): boolean => {
  if (!range) return false;
  const numericValue = utils.asNumeric(value);
  if (Number.isNaN(numericValue)) return false;
  return numericValue >= range.min && numericValue <= range.max;
};

const typeIncludesCharacter = (typeInfo: unknown): boolean => {
  if (!typeInfo) return false;
  const matcher = (value: unknown) => typeof value === 'string' && value.toLowerCase() === 'character';
  if (Array.isArray(typeInfo)) return typeInfo.some(matcher);
  return matcher(typeInfo);
};

let variableDetailsNonce = 0;

const renderLabelsArea = (
  varName: string | null,
  categories?: VariableCategories | null,
  opts?: { loading?: boolean; error?: boolean; statsAvailable?: boolean }
) => {
  if (!labelsArea) return;
  labelsArea.innerHTML = '';
  labelsState.currentVar = varName;
  labelsState.categories = categories ?? null;
  labelsState.lastOptions = opts ? { ...opts } : undefined;

  if (!varName) {
    const prompt = document.createElement('p');
    prompt.className = 'labels-area__message';
    const key = opts?.error ? 'page.labels.loadError' : 'page.labels.selectVariable';
    prompt.textContent = i18n.t(key, undefined, I18N_BASE);
    labelsArea.appendChild(prompt);
    return;
  }

  if (opts?.loading) {
    const loading = document.createElement('p');
    loading.className = 'labels-area__message';
    loading.textContent = i18n.t('page.labels.loading');
    labelsArea.appendChild(loading);
    return;
  }

  if (opts?.error) {
    const msg = document.createElement('p');
    msg.className = 'labels-area__message';
    msg.textContent = i18n.t('page.labels.loadError');
    labelsArea.appendChild(msg);
    return;
  }

  const values = normalizeStringList(categories?.values);
  const labels = normalizeStringList(categories?.labels);
  const missingValues = normalizeStringList(categories?.na_values);
  const missingRange = normalizeNumericRange(categories?.na_range);
  let rangeActive = !!missingRange;
  const rangeAllowed = !typeIncludesCharacter(categories?.type);
  if (!rangeAllowed) rangeActive = false;
  const rows = Math.max(values.length, labels.length);

  const missingSet = new Set(missingValues);
  const labelCheckboxes: HTMLElement[] = [];
  const setLabelCheckboxesDisabled = (disabled: boolean) => {
    labelCheckboxes.forEach((checkbox) => {
      checkbox.classList.toggle('custom-checkbox--disabled', disabled);
      checkbox.setAttribute('aria-disabled', disabled ? 'true' : 'false');
      const nextTabIndex = disabled ? -1 : 0;
      if (checkbox.tabIndex !== nextTabIndex) checkbox.tabIndex = nextTabIndex;
    });
  };
  const isMissingValue = (valueText: string): boolean => (
    missingSet.has(valueText) || isValueWithinRange(valueText, missingRange)
  );
  const rowData: LabelRow[] = [];
  for (let i = 0; i < rows; i += 1) {
    const valueStr = values[i] ?? '';
    const labelStr = labels[i] ?? '';
    rowData.push({
      value: valueStr,
      label: labelStr,
      isMissing: isMissingValue(valueStr),
    });
  }
  const parseNegativeNumber = (value: string): number | null => {
    const numericValue = utils.asNumeric(value);
    if (Number.isNaN(numericValue) || numericValue >= 0) return null;
    return numericValue;
  };
  const nonMissingRows = rowData.filter((row) => !row.isMissing);
  const missingRows = rowData.filter((row) => row.isMissing);
  const missingRowsWithNumbers = missingRows.map((row) => ({
    row,
    numericValue: parseNegativeNumber(row.value),
  }));
  const missingNegativeRows = missingRowsWithNumbers
    .filter((entry): entry is { row: LabelRow; numericValue: number } => entry.numericValue !== null)
    .sort((a, b) => b.numericValue - a.numericValue)
    .map((entry) => entry.row);
  const missingOtherRows = missingRowsWithNumbers
    .filter((entry) => entry.numericValue === null)
    .map((entry) => entry.row);
  const orderedRows = [
    ...nonMissingRows,
    ...missingNegativeRows,
    ...missingOtherRows,
  ];
  let tbody: HTMLTableSectionElement | null = null;
  let table: HTMLTableElement | null = null;
  let thead: HTMLTableSectionElement | null = null;
  let rangeControls: HTMLDivElement | null = null;
  let rangeCheckboxWrapper: HTMLDivElement | null = null;
  let rangeCheckbox: HTMLElement | null = null;
  let rangeRow: HTMLTableRowElement | null = null;
  let rangeInputs: HTMLDivElement | null = null;
  let minInput: HTMLInputElement | null = null;
  let maxInput: HTMLInputElement | null = null;

  table = document.createElement('table');
  table.className = 'ds-labels-table';
  thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  const labelsHeader = i18n.t('page.metadata.label');
  const valueHeader = i18n.t('page.metadata.value');
  const missingHeader = i18n.t('page.metadata.missingFlag');
  ['', missingHeader, valueHeader, labelsHeader, ''].forEach((column, idx) => {
    const th = document.createElement('th');
    if (idx === 0) th.className = 'ds-labels-table__drag';
    if (idx === 1) th.className = 'ds-labels-table__missing';
    if (idx === 2) th.className = 'ds-labels-table__value';
    if (idx === 3) th.className = 'ds-labels-table__label';
    if (idx === 4) th.className = 'ds-labels-table__actions';
    th.textContent = column;
    headRow.appendChild(th);
  });
  thead.appendChild(headRow);
  table.appendChild(thead);
  tbody = document.createElement('tbody');
  const tbodyEl = tbody;

  const makeDataRow = (value: string, label: string, isMissing: boolean) => {
    const tr = document.createElement('tr');
    tr.className = 'ds-labels-data-row';

    const dragCell = document.createElement('td');
    dragCell.className = 'ds-labels-table__drag';
    const dragHandle = document.createElement('button');
    dragHandle.type = 'button';
    dragHandle.className = 'ds-labels-drag';
    const dragLabel = i18n.t('page.labels.dragToReorder');
    dragHandle.title = dragLabel;
    dragHandle.setAttribute('aria-label', dragLabel);
    dragCell.appendChild(dragHandle);
    tr.appendChild(dragCell);

    const missingCell = document.createElement('td');
    missingCell.className = 'ds-labels-table__missing';

    const customCheckbox = renderutils.makeCheckbox(isMissing);
    const toggleCustomCheckbox = () => {
      if (rangeActive) return;
      const current = customCheckbox.getAttribute('aria-checked') === 'true';
      customCheckbox.setAttribute('aria-checked', current ? 'false' : 'true');
    };
    customCheckbox.addEventListener('click', () => toggleCustomCheckbox());
    customCheckbox.addEventListener('keydown', (event) => {
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        toggleCustomCheckbox();
      }
    });
    labelCheckboxes.push(customCheckbox);
    missingCell.appendChild(customCheckbox);
    tr.appendChild(missingCell);

    const valueCell = document.createElement('td');
    valueCell.className = 'ds-labels-table__value';
    const valueInput = document.createElement('input');
    valueInput.type = 'text';
    valueInput.value = value;
    valueInput.className = 'ds-labels-table__input';
    valueCell.appendChild(valueInput);
    tr.appendChild(valueCell);

    const labelCell = document.createElement('td');
    labelCell.className = 'ds-labels-table__label';
    const labelInput = document.createElement('input');
    labelInput.type = 'text';
    labelInput.value = label;
    labelInput.className = 'ds-labels-table__input';
    labelCell.appendChild(labelInput);
    tr.appendChild(labelCell);

    const actionsCell = document.createElement('td');
    actionsCell.className = 'ds-labels-table__actions';
    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'ds-labels-delete';
    const deleteLabel = i18n.t('page.metadata.deleteCategory');
    deleteBtn.title = deleteLabel;
    deleteBtn.setAttribute('aria-label', deleteLabel);
    const deleteIcon = document.createElement('img');
    deleteIcon.src = '../assets/xcircle.svg';
    deleteIcon.alt = '';
    deleteIcon.setAttribute('aria-hidden', 'true');
    deleteBtn.appendChild(deleteIcon);
    deleteBtn.addEventListener('click', () => {
      tr.remove();
      const checkboxIndex = labelCheckboxes.indexOf(customCheckbox);
      if (checkboxIndex !== -1) labelCheckboxes.splice(checkboxIndex, 1);
    });
    actionsCell.appendChild(deleteBtn);
    tr.appendChild(actionsCell);
    return tr;
  };

  orderedRows.forEach(({ value, label, isMissing }) => {
    const tr = makeDataRow(value, label, isMissing);

    tbodyEl.appendChild(tr);
  });
  table.appendChild(tbodyEl);
  Sortable.create(tbodyEl, {
    handle: '.ds-labels-drag',
    draggable: 'tr.ds-labels-data-row',
    animation: 120,
    ghostClass: 'ds-labels-row--dragover',
    chosenClass: 'ds-labels-row--dragging',
    fallbackOnBody: true,
    swapThreshold: 0.5,
  });
  const addRow = document.createElement('tr');
  addRow.className = 'ds-labels-add-row';
  const addLabelCell = document.createElement('td');
  addLabelCell.className = 'ds-labels-add-row__cell';
  addLabelCell.colSpan = 4;
  const addLabelContent = document.createElement('div');
  addLabelContent.className = 'ds-labels-add-row__content';
  const addCategoryLabel = document.createElement('span');
  addCategoryLabel.className = 'ds-labels-add-row__label';
  addCategoryLabel.textContent = i18n.t('page.metadata.addCategory');
  addLabelContent.appendChild(addCategoryLabel);
  addLabelCell.appendChild(addLabelContent);
  addRow.appendChild(addLabelCell);
  const addButtonCell = document.createElement('td');
  addButtonCell.className = 'ds-labels-table__actions';
  const addCategoryBtn = document.createElement('button');
  addCategoryBtn.type = 'button';
  addCategoryBtn.className = 'ds-labels-add';
  const addCategoryIcon = document.createElement('img');
  addCategoryIcon.src = '../assets/plus.svg';
  addCategoryIcon.alt = '';
  addCategoryIcon.setAttribute('aria-hidden', 'true');
  addCategoryBtn.appendChild(addCategoryIcon);
  addButtonCell.appendChild(addCategoryBtn);
  addRow.appendChild(addButtonCell);
  tbodyEl.appendChild(addRow);

  addCategoryBtn.addEventListener('click', () => {
    if (!tbodyEl) return;
    const newRow = makeDataRow('', '', false);
    tbodyEl.insertBefore(newRow, addRow);
    setLabelCheckboxesDisabled(rangeAllowed && rangeActive);
  });

  labelsArea.appendChild(table);

  const updateRangeUI = () => {
    if (!rangeControls || !rangeCheckbox || !rangeCheckboxWrapper || !rangeInputs || !minInput || !maxInput) return;
    const inputsEnabled = rangeAllowed && rangeActive;
    rangeCheckbox.setAttribute('aria-checked', rangeActive ? 'true' : 'false');
    rangeCheckbox.setAttribute('aria-disabled', rangeAllowed ? 'false' : 'true');
    rangeCheckbox.classList.toggle('custom-checkbox--disabled', !rangeAllowed);
    rangeCheckbox.tabIndex = rangeAllowed ? 0 : -1;
    rangeCheckboxWrapper.setAttribute('aria-disabled', rangeAllowed ? 'false' : 'true');
    rangeControls.setAttribute('aria-disabled', rangeAllowed ? 'false' : 'true');
    rangeControls.classList.toggle('ds-labels-range-controls--disabled', !rangeAllowed);
    minInput.disabled = !inputsEnabled;
    maxInput.disabled = !inputsEnabled;
    rangeInputs.classList.toggle('ds-labels-range-inputs--disabled', !inputsEnabled);
    setLabelCheckboxesDisabled(inputsEnabled);
  };

  if (tbody) {
    rangeControls = document.createElement('div');
    rangeControls.className = 'ds-labels-range-controls';
    rangeCheckboxWrapper = document.createElement('div');
    rangeCheckboxWrapper.className = 'ds-labels-range-checkbox';
    rangeCheckbox = renderutils.makeCheckbox(rangeActive);
    const toggleRangeCheckbox = () => {
      if (!rangeAllowed) return;
      rangeActive = !rangeActive;
      updateRangeUI();
    };
    rangeCheckbox.addEventListener('click', () => toggleRangeCheckbox());
    rangeCheckboxWrapper.appendChild(rangeCheckbox);
    const rangeLabel = document.createElement('span');
    rangeLabel.className = 'ds-labels-range-label';
    rangeLabel.textContent = i18n.t('page.metadata.range');

    rangeInputs = document.createElement('div');
    rangeInputs.className = 'ds-labels-range-inputs';
    const minWrapper = document.createElement('label');
    minWrapper.className = 'ds-labels-range-inputs__item';
    minInput = document.createElement('input');
    minInput.type = 'text';
    minInput.value = missingRange ? String(missingRange.min) : '';
    minInput.placeholder = i18n.t('page.metadata.rangeMin');
    minInput.className = 'ds-labels-table__input ds-labels-range-input';
    minWrapper.appendChild(minInput);

    const maxWrapper = document.createElement('label');
    maxWrapper.className = 'ds-labels-range-inputs__item';
    maxInput = document.createElement('input');
    maxInput.type = 'text';
    maxInput.value = missingRange ? String(missingRange.max) : '';
    maxInput.placeholder = i18n.t('page.metadata.rangeMax');
    maxInput.className = 'ds-labels-table__input ds-labels-range-input';
    maxWrapper.appendChild(maxInput);

    rangeInputs.appendChild(minWrapper);
    rangeInputs.appendChild(maxWrapper);

    rangeControls.appendChild(rangeLabel);
    rangeControls.appendChild(rangeInputs);

    rangeRow = document.createElement('tr');
    rangeRow.className = 'ds-labels-range-row';
    const rangeDragSpacer = document.createElement('td');
    rangeDragSpacer.className = 'ds-labels-table__drag';
    rangeRow.appendChild(rangeDragSpacer);
    const rangeMissingCell = document.createElement('td');
    rangeMissingCell.className = 'ds-labels-table__missing ds-labels-table__missing--range';
    rangeMissingCell.appendChild(rangeCheckboxWrapper);
    rangeRow.appendChild(rangeMissingCell);
    const rangeContentCell = document.createElement('td');
    rangeContentCell.className = 'ds-labels-table__range-content';
    rangeContentCell.colSpan = 3;
    rangeContentCell.appendChild(rangeControls);
    rangeRow.appendChild(rangeContentCell);
    tbody.appendChild(rangeRow);
    updateRangeUI();
  }

};

const formatNumberValue = (numeric: number, opts?: Intl.NumberFormatOptions): string => (
  numeric.toLocaleString(undefined, { maximumFractionDigits: 3, ...opts })
);

const formatStatDisplay = (value: string | null, fallbackDash = false): string => {
  if (value === null || value === undefined) return fallbackDash ? '—' : '';
  const text = String(value).trim();
  if (!text) return fallbackDash ? '—' : '';
  const numeric = utils.asNumeric(text);
  if (Number.isNaN(numeric)) return text;
  return formatNumberValue(numeric);
};

const rerenderStatsAreaContent = () => {
  renderStatsArea(statsState.currentVar, statsState.data ?? undefined, statsState.lastOpts);
};

const rerenderLabelsAreaContent = () => {
  renderLabelsArea(
    labelsState.currentVar,
    labelsState.categories ?? undefined,
    labelsState.lastOptions,
  );
};

const renderStatsArea = (
  varName: string | null,
  statsData?: VariableStatsDetails | null,
  opts?: { loading?: boolean; error?: boolean }
) => {
  const ensureStatsArea = (): HTMLElement | null => {
    if (statsArea && document.body.contains(statsArea)) return statsArea;
    statsArea = document.getElementById('statsArea') as HTMLElement | null;
    return statsArea;
  };

  const ensureDatasetSplitDefaults = () => {
    try {
      const area = document.getElementById('datasetArea') as HTMLElement | null;
      if (!area) return;
      const rect = area.getBoundingClientRect();
      if (rect.height < 10 || rect.width < 10) return; // likely hidden
      const styles = getComputedStyle(area);
      const parsePx = (v: string | null | undefined) => {
        const n = Number.parseFloat((v || '').replace('px', '').trim());
        return Number.isFinite(n) ? n : 0;
      };
      const topPx = parsePx(styles.getPropertyValue('--ds-top-height'));
      const leftPx = parsePx(styles.getPropertyValue('--ds-left-width'));
      const splitPx = parsePx(styles.getPropertyValue('--splitter-width')) || 2;
      const minTop = 120;
      const minLeft = 320;
      const minRight = 280;
      const targetTop = Math.max(minTop, Math.round(rect.height * 0.5));
      const maxLeft = Math.max(minLeft, rect.width - splitPx - minRight);
      const targetLeft = Math.min(maxLeft, Math.max(minLeft, Math.round(rect.width * 0.65)));
      if (topPx <= 0) area.style.setProperty('--ds-top-height', `${targetTop}px`);
      if (leftPx <= 0) area.style.setProperty('--ds-left-width', `${targetLeft}px`);
    } catch {}
  };

  const appendFallbackError = (err?: unknown) => {
    try {
      const area = ensureStatsArea();
      if (!area) return;
      const msg = document.createElement('p');
      msg.className = 'labels-area__message';
      msg.textContent = i18n.t('page.stats.renderError');
      area.innerHTML = '';
      area.appendChild(msg);
    } catch {}
  };

  const area = ensureStatsArea();
  if (!area) {
    appendFallbackError();
    return;
  }
  ensureDatasetSplitDefaults();

  area.innerHTML = '';
  const summaryFieldDefs = getSummaryFieldDefs();
  const statsColumnDefs = getStatsColumnDefs();

  const makeMessage = (text: string) => {
    const p = document.createElement('p');
    p.className = 'labels-area__message';
    p.textContent = text;
    return p;
  };

  if (!varName) {
    statsState.currentVar = null;
    statsState.data = null;
    statsState.lastOpts = undefined;
    area.appendChild(makeMessage(i18n.t('page.stats.selectVariable')));
    return;
  }

  if (opts?.loading) {
    statsState.lastOpts = { loading: true };
    area.appendChild(makeMessage(i18n.t('page.stats.loading')));
    return;
  }

  if (opts?.error || !statsData) {
    statsState.currentVar = varName;
    statsState.data = null;
    statsState.lastOpts = opts;
    const msg = opts?.error ? i18n.t('page.stats.error') : i18n.t('page.stats.none');
    area.appendChild(makeMessage(msg));
    return;
  }

  try {
    statsState.currentVar = varName;
    statsState.data = statsData;
    statsState.lastOpts = undefined;

    const weightModeAllowed = !!(weightVariableName && varName && weightVariableName !== varName);
    if (statsOptions.weighted && !weightModeAllowed) statsOptions.weighted = false;

    const layout = document.createElement('div');
    layout.className = 'ds-stats-layout';
    const optionsCol = document.createElement('div');
    optionsCol.className = 'ds-stats-options';
    const contentCol = document.createElement('div');
    contentCol.className = 'ds-stats-content';
    layout.appendChild(optionsCol);
    layout.appendChild(contentCol);
    area.appendChild(layout);

  const createOptionCheckbox = (
    labelText: string,
    checked: boolean,
    onChange: (next: boolean) => void,
    opts?: { disabled?: boolean; parent?: HTMLElement },
  ): CheckboxControl => {
    const wrapper = document.createElement('label');
    wrapper.className = 'ds-stats-checkbox';
    const checkbox = renderutils.makeCheckbox(checked);
    checkbox.classList.add('ds-stats-checkbox__box');
    const text = document.createElement('span');
    text.className = 'ds-stats-checkbox__text';
    text.textContent = labelText;
    wrapper.appendChild(checkbox);
    wrapper.appendChild(text);
    const parent = opts?.parent ?? optionsCol;
    parent.appendChild(wrapper);
    let disabled = !!opts?.disabled;
    const applyDisabled = () => {
      checkbox.classList.toggle('custom-checkbox--disabled', disabled);
      checkbox.setAttribute('aria-disabled', disabled ? 'true' : 'false');
      wrapper.classList.toggle('is-disabled', disabled);
    };
    const isChecked = () => checkbox.getAttribute('aria-checked') === 'true';
    const setChecked = (next: boolean, emit = false) => {
      checkbox.setAttribute('aria-checked', next ? 'true' : 'false');
      if (emit) onChange(next);
    };
    const toggle = () => {
      if (disabled) return;
      const next = !isChecked();
      setChecked(next, true);
    };
    checkbox.addEventListener('click', (event) => { event.preventDefault(); toggle(); });
    checkbox.addEventListener('keydown', (event) => {
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        toggle();
      }
    });
    wrapper.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      if (target && target.closest('.custom-checkbox')) return;
      event.preventDefault();
      toggle();
    });
    applyDisabled();
    return {
      wrapper,
      setChecked: (next: boolean) => setChecked(next, false),
      setDisabled: (flag: boolean) => { disabled = flag; applyDisabled(); },
      isChecked,
    };
  };

  // const optionsHeading = document.createElement('div');
  // optionsHeading.className = 'ds-stats-options__heading';
  // optionsHeading.textContent = i18n.t('page.stats.heading.options');
  // optionsHeading.style.marginTop = '10px';
  // optionsCol.appendChild(optionsHeading);

  createOptionCheckbox(
    i18n.t('page.stats.weighted'),
    statsOptions.weighted,
    (next) => {
      statsOptions.weighted = next;
          const targetVar = statsState.currentVar;
          if (targetVar) {
            void loadVariableDetails(targetVar, { statsOnly: true });
          } else {
            rerenderStatsAreaContent();
          }
        }, { disabled: !weightModeAllowed }
      );

  const summaryHeading = document.createElement('div');
  summaryHeading.className = 'ds-stats-options__heading';
  summaryHeading.textContent = i18n.t('page.stats.heading.summaryMetrics');
  summaryHeading.style.marginTop = '15px';
  optionsCol.appendChild(summaryHeading);
  const summaryAvailable = !!statsData.unweightedSummary || !!statsData.weightedSummary;
  summaryFieldDefs.forEach((def) => {
    createOptionCheckbox(
      def.label,
      statsOptions.summary[def.key],
      (next) => {
        statsOptions.summary[def.key] = next;
        rerenderStatsAreaContent();
      }, { disabled: !summaryAvailable }
    );
  });

  const columnsHeading = document.createElement('div');
  columnsHeading.className = 'ds-stats-options__heading';
  columnsHeading.textContent = i18n.t('page.stats.heading.frequencyOptions');
  columnsHeading.style.marginTop = '15px';
  optionsCol.appendChild(columnsHeading);

  const columnControls: Partial<Record<StatsColumnKey, CheckboxControl>> = {};
  const frequencyControls: {
    rOutput?: CheckboxControl;
    labels?: CheckboxControl;
    showMissing?: CheckboxControl;
    showBar?: CheckboxControl;
    valid?: CheckboxControl;
    percent?: CheckboxControl;
  } = {};
  let frequencyDataAvailable = true;
  const applyCumulativeGuard = () => {
    const control = columnControls.cpd;
    if (!control) return;
    const percentEnabled = statsOptions.showPercent;
    const allow = percentEnabled;
    control.setDisabled(!allow);
    if (!allow) {
      statsOptions.columns.cpd = false;
      control.setChecked(false);
    }
  };

  const updateFrequencyLocks = () => {
    const unavailable = !frequencyDataAvailable;
    const disableFrequencies = unavailable || statsOptions.rOutput;
    frequencyControls.rOutput?.setDisabled(unavailable);
    frequencyControls.labels?.setDisabled(unavailable);
    frequencyControls.showMissing?.setDisabled(disableFrequencies);
    frequencyControls.showBar?.setDisabled(disableFrequencies);
    frequencyControls.valid?.setDisabled(disableFrequencies);
    frequencyControls.percent?.setDisabled(disableFrequencies);
    if (disableFrequencies) {
      columnControls.cpd?.setDisabled(true);
    } else {
      applyCumulativeGuard();
    }
  };

  frequencyControls.rOutput = createOptionCheckbox(i18n.t('page.stats.frequency.rOutput'), statsOptions.rOutput, (next) => {
    statsOptions.rOutput = next;
    updateFrequencyLocks();
    rerenderStatsAreaContent();
  });

  frequencyControls.labels = createOptionCheckbox(i18n.t('page.stats.frequency.labels'), statsOptions.showLabels, (next) => {
    statsOptions.showLabels = next;
    rerenderStatsAreaContent();
  });

  frequencyControls.showMissing = createOptionCheckbox(i18n.t('page.stats.frequency.showMissing'), statsOptions.showMissing, (next) => {
    statsOptions.showMissing = next;
    rerenderStatsAreaContent();
  });

  frequencyControls.showBar = createOptionCheckbox(i18n.t('page.stats.frequency.barChart'), statsOptions.showBarChart, (next) => {
    statsOptions.showBarChart = next;
    rerenderStatsAreaContent();
  });

  frequencyControls.valid = createOptionCheckbox(i18n.t('page.stats.frequency.valid'), statsOptions.validMode, (next) => {
    statsOptions.validMode = next;
    rerenderStatsAreaContent();
  });

  frequencyControls.percent = createOptionCheckbox(i18n.t('page.stats.frequency.percent'), statsOptions.showPercent, (next) => {
    statsOptions.showPercent = next;
    applyCumulativeGuard();
    rerenderStatsAreaContent();
  });

  statsColumnDefs.forEach((def) => {
    columnControls[def.key] = createOptionCheckbox(def.label, statsOptions.columns[def.key], (next) => {
      statsOptions.columns[def.key] = next;
      rerenderStatsAreaContent();
    });
  });
  applyCumulativeGuard();
  updateFrequencyLocks();

  const resolveSummary = (): VariableSummaryDetails | null => {
    const preferred = statsOptions.weighted ? statsData.weightedSummary : statsData.unweightedSummary;
    if (preferred) return preferred;
    return statsOptions.weighted ? statsData.unweightedSummary : statsData.weightedSummary;
  };

  const resolveTable = (): VariableTableDetails | null => {
    const preferred = statsOptions.weighted ? statsData.weightedTable : statsData.unweightedTable;
    if (preferred) return preferred;
    return statsOptions.weighted ? statsData.unweightedTable : statsData.weightedTable;
  };

  const summarySection = document.createElement('div');
  summarySection.className = 'ds-stats-section';

  const summaryData = resolveSummary();
  const activeFields = summaryFieldDefs.filter((def) => statsOptions.summary[def.key]);
  if (!summaryData || !activeFields.length) {
    const msg = !activeFields.length
      ? i18n.t('page.stats.summary.noMetricsSelected')
      : i18n.t('page.stats.summary.notAvailable');
    summarySection.appendChild(makeMessage(msg));
  } else {
    const summaryMap = new Map<string, string | null>();
    const normalizedSummaryMap = new Map<string, string | null>();
    const normalizeSummaryName = (name: string): string => (
      name.replace(/[\s.]+/g, ' ').trim().toLowerCase()
    );
    summaryData.names.forEach((name, idx) => {
      const key = name ?? '';
      if (!key) return;
      const value = summaryData.values[idx] ?? null;
      summaryMap.set(key, value);
      normalizedSummaryMap.set(normalizeSummaryName(key), value);
    });
    const resolveSummaryValue = (field: SummaryFieldDef): string | null | undefined => {
      for (const candidate of field.dataKeys) {
        if (!candidate) continue;
        const direct = summaryMap.get(candidate);
        if (direct !== undefined) return direct;
        const normalized = normalizedSummaryMap.get(normalizeSummaryName(candidate));
        if (normalized !== undefined) return normalized;
      }
      return undefined;
    };
    const summaryGrid = document.createElement('div');
    summaryGrid.className = 'ds-stats-summary';
    activeFields.forEach((field) => {
      const value = resolveSummaryValue(field);
      if (value === undefined) return;
      const item = document.createElement('div');
      item.className = 'ds-stats-summary__item';
      const label = document.createElement('span');
      label.className = 'ds-stats-summary__label';
      if (field.cardLabelClass) label.classList.add(field.cardLabelClass);
      label.textContent = field.cardLabel;
      const val = document.createElement('span');
      val.className = 'ds-stats-summary__value';
      val.textContent = formatStatDisplay(value ?? null, true);
      item.appendChild(label);
      item.appendChild(val);
      summaryGrid.appendChild(item);
    });
    if (!summaryGrid.children.length) summarySection.appendChild(makeMessage('Selected summary metrics are unavailable.'));
    else summarySection.appendChild(summaryGrid);
  }
  contentCol.appendChild(summarySection);

  const tableSection = document.createElement('div');
  tableSection.className = 'ds-stats-section ds-stats-section--frequencies';

  const tableData = resolveTable();
  frequencyDataAvailable = !!tableData;
  updateFrequencyLocks();
  if (!tableData) {
    tableSection.appendChild(makeMessage(i18n.t('page.stats.table.unavailable')));
    contentCol.appendChild(tableSection);
    return;
  }

  if (statsOptions.rOutput) {
    const outputText = statsOptions.showLabels ? (tableData.output ?? '') : (tableData.outputNoLabels ?? tableData.output ?? '');
    if (outputText) {
      const pre = document.createElement('pre');
      pre.className = 'ds-stats-output';
      pre.textContent = outputText;
      tableSection.appendChild(pre);
    } else {
      tableSection.appendChild(makeMessage('R output not available for this variable.'));
    }
    contentCol.appendChild(tableSection);
    return;
  }

  const showLabelColumn = !!statsOptions.showLabels;

  const values = tableData.values;
  const labels = tableData.names;
  const rowCount = Math.max(
    values.length,
    labels.length,
    tableData.fre.length,
    tableData.rel.length,
    tableData.per.length,
    tableData.cpd.length,
  );
  if (!rowCount) {
    tableSection.appendChild(makeMessage('No frequency information available.'));
    contentCol.appendChild(tableSection);
    return;
  }

  const valueBoundary = values.length;
  const tableEl = document.createElement('table');
  tableEl.className = 'ds-stats-table';
  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  const headerLabels: string[] = [i18n.t('page.metadata.value')];
  if (showLabelColumn) headerLabels.push(i18n.t('page.metadata.label'));
  headerLabels.push(i18n.t('page.stats.table.cases'));
  headerLabels.forEach((labelText, idx) => {
    const th = document.createElement('th');
    if (idx === 0) th.className = 'ds-stats-table__value';
    if (showLabelColumn && idx === 1) th.className = 'ds-stats-table__label';
    const casesIndex = showLabelColumn ? 2 : 1;
    if (idx === casesIndex) th.className = 'ds-stats-table__cases';
    th.textContent = labelText;
    headRow.appendChild(th);
  });
  thead.appendChild(headRow);
  tableEl.appendChild(thead);
  const tbody = document.createElement('tbody');
  const detectMissingRow = (idx: number): boolean => {
    const beyondValues = valueBoundary > 0 && idx >= valueBoundary;
    const vldArray = tableData.vld;
    const hasVldData = Array.isArray(vldArray) && vldArray.length > idx;
    const vldEntry = hasVldData ? vldArray[idx] : undefined;
    const vldMissing = hasVldData && (vldEntry === null || vldEntry === undefined);
    return beyondValues || vldMissing;
  };

  const validPercentTotal = (() => {
    let total = 0;
    for (let idx = 0; idx < rowCount; idx += 1) {
      if (detectMissingRow(idx)) continue;
      const raw = tableData.fre[idx];
      if (raw === undefined || raw === null) continue;
      const numeric = utils.asNumeric(raw);
      if (!Number.isNaN(numeric)) total += numeric;
    }
    return total;
  })();

  const computePercentValue = (idx: number, isMissing: boolean): number | null => {
    if (isMissing && statsOptions.validMode) return null;
    if (statsOptions.columns.cpd) {
      const raw = tableData.cpd[idx];
      if (raw === undefined || raw === null) return null;
      const numeric = utils.asNumeric(raw);
      if (Number.isNaN(numeric)) return null;
      return numeric;
    }
    if (statsOptions.validMode) {
      const countRaw = tableData.fre[idx];
      if (countRaw === undefined || countRaw === null) return null;
      const countValue = utils.asNumeric(countRaw);
      if (Number.isNaN(countValue) || validPercentTotal <= 0) return null;
      return (countValue / validPercentTotal) * 100;
    }
    const raw = tableData.rel[idx];
    if (raw === undefined || raw === null) return null;
    const numeric = utils.asNumeric(raw);
    if (Number.isNaN(numeric)) return null;
    return numeric * 100;
  };

  const formatPercentLabel = (value: number | null): string => {
    if (value === null || Number.isNaN(value)) return '';
    const formatted = formatNumberValue(value, {
      useGrouping: false,
      minimumFractionDigits: value > 0 && value < 1 ? 1 : 0,
      maximumFractionDigits: 1,
    });
    return `${formatted}%`;
  };

  type RowRenderInfo = {
    idx: number;
    valueText: string;
    labelText: string;
    isMissing: boolean;
    percentValue: number | null;
  };
  const rowsToRender: RowRenderInfo[] = [];
  for (let idx = 0; idx < rowCount; idx += 1) {
    const isMissing = detectMissingRow(idx);
    if (!statsOptions.showMissing && isMissing) continue;
    const valueText = values[idx] ?? (isMissing ? '—' : '');
    const resolvedLabel = labels[idx] ?? '';
    const labelText = resolvedLabel || valueText || (isMissing ? 'Missing' : '');
    const percentValue = computePercentValue(idx, isMissing);
    rowsToRender.push({ idx, valueText, labelText, isMissing, percentValue });
  }
  const maxPercent = rowsToRender.reduce((max, row) => {
    if (row.percentValue === null || Number.isNaN(row.percentValue)) return max;
    return Math.max(max, row.percentValue);
  }, 0);

  let previousRowMissing = false;
  rowsToRender.forEach((rowInfo) => {
    const { idx, valueText, labelText, isMissing, percentValue } = rowInfo;
    const row = document.createElement('tr');
    row.classList.add('ds-stats-table__row');
    if (isMissing) {
      row.classList.add('ds-stats-row--missing');
      if (!previousRowMissing) row.classList.add('ds-stats-row--missing-start');
    }
    const valueCell = document.createElement('td');
    valueCell.className = 'ds-stats-table__value';
    valueCell.textContent = valueText;
    row.appendChild(valueCell);
    if (showLabelColumn) {
      const labelCell = document.createElement('td');
      labelCell.className = 'ds-stats-table__label';
      labelCell.textContent = labelText;
      row.appendChild(labelCell);
    }
    const caseCell = document.createElement('td');
    caseCell.className = 'ds-stats-table__cases';
    const wrapper = document.createElement('div');
    wrapper.className = 'ds-stats-table__cases-wrapper';
    const caseValue = document.createElement('span');
    caseValue.className = 'ds-stats-table__cases-value';
    caseValue.textContent = formatStatDisplay(tableData.fre[idx] ?? null, false);
    wrapper.appendChild(caseValue);
    const barArea = document.createElement('div');
    barArea.className = 'ds-stats-bar-area';
    if (statsOptions.showBarChart && percentValue !== null && maxPercent > 0) {
      const relativePercent = Math.max(0, Math.min(100, (percentValue / maxPercent) * 100));
      const bar = document.createElement('div');
      bar.className = 'ds-stats-bar';
      const fill = document.createElement('div');
      fill.className = 'ds-stats-bar__fill';
      fill.style.width = `${relativePercent}%`;
      bar.appendChild(fill);
      barArea.appendChild(bar);
    }
    const percentText = statsOptions.showPercent ? formatPercentLabel(percentValue) : '';
    if (statsOptions.showPercent && percentText) {
      const pctLabel = document.createElement('span');
      pctLabel.className = 'ds-stats-bar__percent';
      pctLabel.textContent = percentText;
      barArea.appendChild(pctLabel);
    }
    wrapper.appendChild(barArea);
    caseCell.appendChild(wrapper);
    row.appendChild(caseCell);
    tbody.appendChild(row);
    previousRowMissing = isMissing;
  });

  if (!tbody.children.length) {
    tableSection.appendChild(makeMessage('No rows to display with the current selections.'));
  } else {
    tableEl.appendChild(tbody);
    tableSection.appendChild(tableEl);
  }
    contentCol.appendChild(tableSection);
  } catch (err) {
    appendFallbackError(err);
  }
};

const loadVariableDetails = async (varName: string, opts?: { statsOnly?: boolean }) => {
  variableDetailsNonce += 1;
  const nonce = variableDetailsNonce;
  const statsOnly = opts?.statsOnly === true;
  if (!statsOnly) {
    renderLabelsArea(varName, undefined, { loading: true });
    renderStatsArea(varName, null, { loading: true });
  }
  try {
    // console.log('[Dataset] Requesting categories for variable:', varName);
    const payload: unknown = await ipcRenderer.invoke('describe-variable', varName, weightVariableName);
    // console.log('[Dataset] Received categories payload:', varName, payload);
    if (nonce !== variableDetailsNonce) return;
    let categories: VariableCategories | null = null;
    let statsDetails: VariableStatsDetails | null = null;
    let possibleWeightRaw = false;
    if (payload && typeof payload === 'object') {
      const payloadObj = payload as Record<string, unknown>;
      const parsePossibleFlag = (value: unknown): boolean => {
        if (typeof value === 'boolean') return value;
        if (Array.isArray(value)) {
          return value.some((entry) => typeof entry === 'boolean' ? entry : Boolean(entry));
        }
        return Boolean(value);
      };
      possibleWeightRaw = parsePossibleFlag(
        (payloadObj as any).possible_weight ?? (payloadObj as any).possible_numeric
      );
      const rawCategories = payloadObj.categories && typeof payloadObj.categories === 'object'
        ? payloadObj.categories as Record<string, unknown>
        : null;
      if (rawCategories) {
        const typeInfo = payloadObj.type ?? (rawCategories as { type?: unknown }).type;
        categories = {
          values: rawCategories.values,
          labels: rawCategories.labels,
          na_values: payloadObj.na_values ?? rawCategories.na_values,
          na_range: payloadObj.na_range ?? rawCategories.na_range,
          type: typeInfo,
          possibleWeight: parsePossibleFlag(
            (rawCategories as any).possible_weight ?? possibleWeightRaw
          ),
        };
      }
      const statsCandidate: VariableStatsDetails = {
        unweightedTable: normalizeTableDetails(payloadObj['unweighted_table']),
        weightedTable: normalizeTableDetails(payloadObj['weighted_table']),
        unweightedSummary: normalizeSummaryDetails(payloadObj['unweighted_summary']),
        weightedSummary: normalizeSummaryDetails(payloadObj['weighted_summary']),
      };
      if (statsCandidate.unweightedTable || statsCandidate.weightedTable || statsCandidate.unweightedSummary || statsCandidate.weightedSummary) {
        statsDetails = statsCandidate;
      }
    }
    if (!statsOnly) {
      renderLabelsArea(
        varName,
        categories || { possibleWeight: possibleWeightRaw } as VariableCategories,
        { statsAvailable: !!statsDetails }
      );
    }
    renderStatsArea(varName, statsDetails);
  } catch (error) {
    // console.error('[Dataset] Failed to load categories for variable:', varName, error);
    if (nonce !== variableDetailsNonce) return;
    if (!statsOnly) renderLabelsArea(varName, undefined, { error: true });
    renderStatsArea(varName, null, { error: true });
  }
};

function applyDatasetToolbarState() {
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
}

type ContentView = 'metadata' | 'dataset' | 'data-editor';

function setContentView(mode: ContentView) {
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
}

function showDatasetView() {
  setContentView('dataset');
}

function showDataEditorView() {
  setContentView('data-editor');
}

function hideDatasetView() {
  setContentView('metadata');
}

// --- ARIA Tree renderer (minimal) ---
type JsonPrimitive = string | number | boolean | null;
type JsonValue = JsonPrimitive | JsonValue[] | { [k: string]: JsonValue };

type TreeNode = {
  id: string;
  label: string;
  pathIdx: number[];
  name?: string;
  repeatable?: boolean;
  children?: TreeNode[];
};

type NormNode = {
  name: string;
  value?: string | null;
  attributes?: Record<string, string> | null;
  children?: NormNode[];
};

type ElementsIndex = { [k: string]: string } | undefined;
type LabelMode = 'name' | 'title' | 'both';
type RawElements = { [k: string]: any } | undefined;

function normalizeName(name: string): string {
  const noNs = name.includes(':') ? (name.split(':').pop() || name) : name;
  return noNs.replace(/\.\d+$/u, '');
}

function normToTree(
  node: NormNode,
  elements: ElementsIndex,
  mode: LabelMode,
  idPrefix = 'root',
  pathIdx: number[] = [],
): TreeNode {
  const name = node.name || 'node';
  const title = elements?.[normalizeName(name)];
  const label = mode === 'name' ? name : mode === 'title' ? (title || name) : (title ? `${name}: ${title}` : name);
  const kids = Array.isArray(node.children) ? node.children : [];
  const repeatable = isRepeatable(normalizeName(name));
  if (!kids.length) return { id: idPrefix, label, pathIdx, name, repeatable };
  const children = kids.map((child, idx) => normToTree(child, elements, mode, `${idPrefix}.${idx}`, pathIdx.concat([idx])));
  return { id: idPrefix, label, pathIdx, name, repeatable, children };
}

function initTree() {
  const container = document.querySelector('.tree-wrapper') as HTMLElement | null;
  if (!container) return;
  metaArea = document.querySelector('.metadata-area') as HTMLElement | null;
  const contentArea = document.querySelector('.content') as HTMLElement | null;
  metaContent = document.querySelector('.meta-content') as HTMLElement | null;
  let lastTreeData: TreeNode | null = null;
  setDatasetLoading = (visible: boolean) => {
    if (visible) cover.addCover(i18n.t('page.metadata.reading'));
    else cover.removeCover();
  };
  labelsArea = document.getElementById('labelsArea') as HTMLElement | null;
  statsArea = document.getElementById('statsArea') as HTMLElement | null;
  docArea = document.getElementById('docArea') as HTMLElement | null;
  const statsAreaEl = statsArea;
  const docAreaEl = docArea;
  if (statsAreaEl && docAreaEl) {
    renderDocPlaceholder = () => {
      if (docLayoutInitialized) return;
      docAreaEl.innerHTML = '';
      const msg = document.createElement('p');
      msg.className = 'labels-area__message';
      msg.textContent = i18n.t('page.doc.selectVariable');
      docAreaEl.appendChild(msg);
    };
    ensureDocLayout = () => {
      if (docLayoutInitialized) return;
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
    // Default: Statistics view active in bottom pane
    statsAreaEl.classList.add('is-active');
    docAreaEl.classList.remove('is-active');
    const statsBtnInit = document.getElementById('btnBottomStats') as HTMLButtonElement | null;
    const docBtnInit = document.getElementById('btnBottomDoc') as HTMLButtonElement | null;
    if (statsBtnInit) statsBtnInit.classList.add('is-active');
    if (docBtnInit) docBtnInit.classList.remove('is-active');
  }
  const dropTarget = document.getElementById('dropArea') as HTMLElement | null;
  const topToolbar = document.getElementById('toolbar') as HTMLElement | null;
  // Slot inside top toolbar to host context controls
  let controlsSlot: HTMLElement | null = null;
  const getToolbarButtons = () => {
    const toolbar = document.getElementById('toolbar') as HTMLElement | null;
    const slot = toolbar?.querySelector('.tree-controls') as HTMLElement | null;
    const addElement = toolbar?.querySelector('#btnAddElement') as HTMLButtonElement | null;
    const addChild = toolbar?.querySelector('#btnAddChild') as HTMLButtonElement | null;
    const addSibling = toolbar?.querySelector('#btnAddSibling') as HTMLButtonElement | null;
    const ctrlButtons = slot ? Array.from(slot.querySelectorAll('button')) as HTMLButtonElement[] : [];
    const deleteNode = slot?.querySelector('#btnDeleteNode') as HTMLButtonElement | null;
    return { toolbar, slot, addElement, addChild, addSibling, deleteNode, ctrlButtons };
  };

  const updateToolbarButtons = (codebookLoaded: boolean) => {
    const { addElement, addChild, addSibling, deleteNode, ctrlButtons } = getToolbarButtons();
    const canInteract = codebookLoaded && !!state.selectedId;
    const disableAll = () => {
      ctrlButtons.forEach((b) => { b.disabled = true; });
      [addElement, addChild, addSibling].forEach((b) => { if (b) b.disabled = true; });
    };
    if (!codebookLoaded || !canInteract) {
      disableAll();
      return;
    }
    ctrlButtons.forEach((b) => { b.disabled = false; });
    [addElement, addChild, addSibling].forEach((b) => { if (b) b.disabled = false; });
    const selectedIsRoot = (state.selectedId === 'root');
    let selectedRepeatable = true;
    let hasAllowedChildren = true;
    try {
      if (state.treeRoot && state.selectedPath) {
        const resolved = resolveNormPath(state.treeRoot, state.selectedPath.length ? state.selectedPath : []);
        if (resolved?.node?.name) {
          const baseName = String(resolved.node.name);
          selectedRepeatable = isRepeatable(normalizeName(baseName));
          const allowedKids = allowedChildrenFor(baseName);
          hasAllowedChildren = Array.isArray(allowedKids) && allowedKids.length > 0;
        }
      }
    } catch {}
    if (addChild) addChild.disabled = addChild.disabled || !hasAllowedChildren;
    if (addSibling) addSibling.disabled = addSibling.disabled || selectedIsRoot || !selectedRepeatable;
    if (deleteNode) deleteNode.disabled = deleteNode.disabled || selectedIsRoot;
  };

  const clampFontScale = (val: number): number => Math.min(FONT_SCALE_MAX, Math.max(FONT_SCALE_MIN, val));
  let fontScale = FONT_SCALE_DEFAULT;
  let fontScaleLabel: HTMLSpanElement | null = null;

  const applyFontScale = (val: number, opts?: { persist?: boolean }) => {
    fontScale = clampFontScale(val);
    document.documentElement.style.setProperty('--font-scale', String(fontScale));
    if (fontScaleLabel) fontScaleLabel.textContent = `${Math.round(fontScale * 100)}%`;
    const shouldPersist = opts?.persist ?? true;
    if (shouldPersist) {
      try { localStorage.setItem(FONT_SCALE_KEY, fontScale.toFixed(2)); } catch {}
      try { ipcRenderer.invoke('set-font-scale', fontScale); } catch {}
    }
  };

  const loadFontScale = () => {
    let stored = FONT_SCALE_DEFAULT;
    try {
      const raw = localStorage.getItem(FONT_SCALE_KEY);
      const parsed = raw ? parseFloat(raw) : NaN;
      if (!Number.isNaN(parsed)) stored = parsed;
    } catch {}
    ipcRenderer.invoke('get-font-scale').then((val) => {
      const n = typeof val === 'number' ? val : stored;
      applyFontScale(n, { persist: false });
    }).catch(() => applyFontScale(stored, { persist: false }));
  };

  loadFontScale();
  ipcRenderer.on('fontScaleChanged', (_e, scale: unknown) => {
    const n = typeof scale === 'number' ? scale : Number(scale);
    if (!Number.isFinite(n)) return;
    applyFontScale(n, { persist: false });
  });
  if (topToolbar) {
    controlsSlot = topToolbar.querySelector('.tree-controls') as HTMLElement | null;
    if (!controlsSlot) {
      controlsSlot = document.createElement('div');
      controlsSlot.className = 'tree-controls';
      topToolbar.appendChild(controlsSlot);
    }

    // Add group with label "Add:" and four buttons
    let addGroup = topToolbar.querySelector('.toolbar-add-group') as HTMLDivElement | null;
    if (!addGroup) {
      addGroup = document.createElement('div');
      addGroup.className = 'toolbar-add-group';
      const addLabel = document.createElement('span');
      addLabel.className = 'toolbar-add-label';
      addLabel.setAttribute('data-i18n', 'toolbar.addLabel');
      addLabel.textContent = i18n.t('toolbar.addLabel');
      addGroup.appendChild(addLabel);
      topToolbar.appendChild(addGroup);
    }

    let addBtn = topToolbar.querySelector('#btnAddElement') as HTMLButtonElement | null;
    if (!addBtn) {
      addBtn = document.createElement('button');
      addBtn.id = 'btnAddElement';
      addBtn.type = 'button';
      addBtn.className = 'toolbar-btn-wide';
      addGroup.appendChild(addBtn);
    }
    addBtn.textContent = i18n.t('toolbar.addElement');
    addBtn.title = i18n.t('toolbar.addElement');
    addBtn.setAttribute('data-i18n', 'toolbar.addElement');
    addBtn.disabled = true;
    addBtn.addEventListener('click', () => {
      const inVariables = datasetSelectionKindGlobal === 'variable' && !!datasetSelectedVariableGlobal;
      if (inVariables && isDocTabActive()) {
        const names = allowedSubtreeFor('var');
        coms.sendTo('main', 'openPicker', {
          mode: 'docChildren',
          root: 'var',
          children: names,
        });
        return;
      }
      coms.sendTo('main', 'openPicker');
    });
    // Mode buttons (placeholders)
    const modeButtons: Array<{ id: string; label: string; title: string; i18nKey: string }> = [
      { id: 'btnAddChild', label: 'Child', title: 'Add child', i18nKey: 'toolbar.addChild' },
      { id: 'btnAddSibling', label: 'Sibling', title: 'Add sibling', i18nKey: 'toolbar.addSibling' },
    ];
    modeButtons.forEach((def) => {
      let btn = topToolbar.querySelector(`#${def.id}`) as HTMLButtonElement | null;
      const label = i18n.t(def.i18nKey as any);
      if (!btn) {
        btn = document.createElement('button');
        btn.id = def.id;
        btn.type = 'button';
        btn.className = 'toolbar-btn-wide';
        btn.disabled = true;
        addGroup.appendChild(btn);
      }
      btn.textContent = label;
      btn.title = label;
      btn.setAttribute('data-i18n', def.i18nKey);
    });

    // Bottom pane mode toggle (Statistics / Documentation)
    let bottomGroup = topToolbar.querySelector('.toolbar-bottom-group') as HTMLDivElement | null;
    if (!bottomGroup) {
      bottomGroup = document.createElement('div');
      bottomGroup.className = 'toolbar-bottom-group';
      topToolbar.appendChild(bottomGroup);
    }
    let bottomToggle = bottomGroup.querySelector('.toolbar-bottom-toggle') as HTMLDivElement | null;
    if (!bottomToggle) {
      bottomToggle = document.createElement('div');
      bottomToggle.className = 'toolbar-bottom-toggle';
      bottomGroup.appendChild(bottomToggle);
    }
    const statsBtnExisting = topToolbar.querySelector('#btnBottomStats') as HTMLButtonElement | null;
    let statsBtn = statsBtnExisting;
    if (!statsBtn) {
      statsBtn = document.createElement('button');
      statsBtn.id = 'btnBottomStats';
      statsBtn.type = 'button';
      statsBtn.className = 'toolbar-bottom-segment is-active';
      statsBtn.disabled = true;
      bottomToggle.appendChild(statsBtn);
    }
    statsBtn.setAttribute('data-i18n', 'page.bottom.tabs.stats');
    statsBtn.textContent = i18n.t('page.bottom.tabs.stats');
    statsBtn.title = statsBtn.textContent;
    const docBtnExisting = topToolbar.querySelector('#btnBottomDoc') as HTMLButtonElement | null;
    let docBtn = docBtnExisting;
    if (!docBtn) {
      docBtn = document.createElement('button');
      docBtn.id = 'btnBottomDoc';
      docBtn.type = 'button';
      docBtn.className = 'toolbar-bottom-segment';
      docBtn.disabled = true;
      bottomToggle.appendChild(docBtn);
    }
    docBtn.setAttribute('data-i18n', 'page.bottom.tabs.doc');
    docBtn.textContent = i18n.t('page.bottom.tabs.doc');
    docBtn.title = docBtn.textContent;

    // Ensure both halves reserve space for the longer label
    try {
      const statsWidth = statsBtn.getBoundingClientRect().width || statsBtn.offsetWidth || 0;
      const docWidth = docBtn.getBoundingClientRect().width || docBtn.offsetWidth || 0;
      const maxWidth = Math.max(statsWidth, docWidth);
      if (maxWidth > 0) {
        statsBtn.style.minWidth = `${maxWidth}px`;
        docBtn.style.minWidth = `${maxWidth}px`;
      }
    } catch {}

    // Wire segmented button behavior once
    if (statsBtn && !statsBtn.dataset.wired) {
      statsBtn.dataset.wired = 'true';
      statsBtn.addEventListener('click', () => {
        if (statsBtn?.disabled) return;
        const statsAreaEl = document.getElementById('statsArea') as HTMLElement | null;
        const docAreaEl = document.getElementById('docArea') as HTMLElement | null;
        if (!statsAreaEl || !docAreaEl) return;
        statsAreaEl.classList.add('is-active');
        docAreaEl.classList.remove('is-active');
        statsBtn.classList.add('is-active');
        docBtn?.classList.remove('is-active');
        // Leaving Documentation view – disable Element/Child/Sibling in toolbar
        updateDocAddButtons();
      });
    }
    if (docBtn && !docBtn.dataset.wired) {
      docBtn.dataset.wired = 'true';
      docBtn.addEventListener('click', () => {
        if (docBtn?.disabled) return;
        const statsAreaEl = document.getElementById('statsArea') as HTMLElement | null;
        const docAreaEl = document.getElementById('docArea') as HTMLElement | null;
        if (!statsAreaEl || !docAreaEl) return;
        statsAreaEl.classList.remove('is-active');
        docAreaEl.classList.add('is-active');
        docBtn.classList.add('is-active');
        statsBtn?.classList.remove('is-active');
        if (statsState.currentVar && ensureDocLayout) {
          ensureDocLayout();
        } else if (renderDocPlaceholder) {
          renderDocPlaceholder();
        }
        if (datasetSelectionKindGlobal === 'variable' && datasetSelectedVariableGlobal) {
          try { coms.send('docVarChanged'); } catch {}
        }
        updateDocAddButtons();
      });
    }

    const fontControls = document.createElement('div');
    const makeFontButton = (text: string, title: string, delta: number) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toolbar-btn-square';
      btn.textContent = text;
      btn.title = title;
      btn.addEventListener('click', () => applyFontScale(fontScale + delta, { persist: true }));
      return btn;
    };
    fontControls.appendChild(makeFontButton('A-', 'Decrease font size', -FONT_SCALE_STEP));

    fontControls.className = 'font-zoom';
    fontScaleLabel = document.createElement('span');
    fontScaleLabel.className = 'font-zoom__label';
    fontControls.appendChild(fontScaleLabel);

    fontControls.appendChild(makeFontButton('A+', 'Increase font size', FONT_SCALE_STEP));
    topToolbar.appendChild(fontControls);
    applyFontScale(fontScale, { persist: false });

    // Ensure core tree control buttons exist (+, -, up, down)
    const ensureCtrlButton = (id: string, label: string, title: string, onClick: () => void) => {
      let btn = controlsSlot?.querySelector(`#${id}`) as HTMLButtonElement | null;
      if (!btn) {
        btn = document.createElement('button');
        btn.id = id;
        btn.type = 'button';
        btn.textContent = label;
        btn.title = title;
        btn.disabled = true;
        btn.addEventListener('click', onClick);
        controlsSlot?.appendChild(btn);
      }
    };

    // Helpers for expand/collapse/select navigation
    const flattenIds = (node: TreeNode | null): string[] => {
      if (!node) return [];
      const out: string[] = [];
      const visit = (n: TreeNode) => {
        out.push(n.id);
        if (n.children) n.children.forEach(visit);
      };
      visit(node);
      return out;
    };

    const refreshTreeUi = () => {
      if (!container || !lastTreeData) return;
      mountAriaTree(container, lastTreeData, handleTreeSelect, state.selectedId || undefined, treeMountOptions());
    };

    ensureCtrlButton('btnCollapseAll', '−', 'Collapse all', () => {
      if (!container || !lastTreeData) return;
      const prev = treeUiState.get(container);
      treeUiState.set(container, {
        expanded: new Set(['root']),
        focusedId: prev?.focusedId ?? 'root',
        selectedId: prev?.selectedId ?? 'root',
        dataset: prev?.dataset,
      });
      state.selectedId = 'root';
      state.selectedPath = [];
      refreshTreeUi();
      renderMetadata();
    });

    ensureCtrlButton('btnSelectUp', '↑', 'Select previous', () => {
      if (!container || !lastTreeData) return;
      const ids = flattenIds(lastTreeData);
      const idx = ids.indexOf(state.selectedId || 'root');
      const prevId = idx > 0 ? ids[idx - 1] : ids[0];
      if (!prevId) return;
      state.selectedId = prevId;
      state.selectedPath = idToPath(prevId);
      const snap = treeUiState.get(container);
      treeUiState.set(container, {
        expanded: snap?.expanded ?? new Set(['root']),
        focusedId: prevId,
        selectedId: prevId,
        dataset: snap?.dataset,
      });
      refreshTreeUi();
      renderMetadata();
    });

    ensureCtrlButton('btnSelectDown', '↓', 'Select next', () => {
      if (!container || !lastTreeData) return;
      const ids = flattenIds(lastTreeData);
      const idx = ids.indexOf(state.selectedId || 'root');
      const nextId = idx >= 0 && idx < ids.length - 1 ? ids[idx + 1] : ids[ids.length - 1];
      if (!nextId) return;
      state.selectedId = nextId;
      state.selectedPath = idToPath(nextId);
      const snap = treeUiState.get(container);
      treeUiState.set(container, {
        expanded: snap?.expanded ?? new Set(['root']),
        focusedId: nextId,
        selectedId: nextId,
        dataset: snap?.dataset,
      });
      refreshTreeUi();
      renderMetadata();
    });

    const addChildBtn = topToolbar.querySelector('#btnAddChild') as HTMLButtonElement | null;
    if (addChildBtn && !addChildBtn.dataset.wired) {
      addChildBtn.dataset.wired = 'true';
      addChildBtn.addEventListener('click', () => {
        const inVariables = datasetSelectionKindGlobal === 'variable' && !!datasetSelectedVariableGlobal;
        if (inVariables && isDocTabActive()) {
          // Documentation mode: show only valid children of the selected docTree element
          const parentName = docSelectedElementName || 'var';
          const childrenNames = allowedChildrenFor(parentName);
          coms.sendTo('main', 'openPicker', {
            mode: 'docChildren',
            root: 'var',
            children: childrenNames,
          });
          return;
        }
        flushActiveInput();
        const node = getSelectedNode();
        const children = allowedChildrenFor(node?.name);
        let parentPath: string[] | null = null;
        try {
          if (state.treeRoot && state.selectedPath) {
            const resolved = resolveNormPath(state.treeRoot, state.selectedPath.length ? state.selectedPath : []);
            parentPath = Array.isArray(resolved?.namePath) ? resolved!.namePath as string[] : null;
          }
        } catch {}
        coms.sendTo('main', 'openPicker', {
          mode: 'children',
          parent: node?.name ?? null,
          parentPath,
          children,
          allowExisting: false,
        });
      });
    }
    // Wire Add sibling button to duplicate selected node as sibling (handled in main)
    const addSiblingBtn = topToolbar.querySelector('#btnAddSibling') as HTMLButtonElement | null;
    if (addSiblingBtn) {
      addSiblingBtn.addEventListener('click', async () => {
        const inVariables = datasetSelectionKindGlobal === 'variable' && !!datasetSelectedVariableGlobal;
        if (inVariables && isDocTabActive()) {
          if (!docSelectedElementName || !docSelectedPath || !docSelectedPath.length) return;
          const rootNode = getCurrentDocTreeRoot();
          addSiblingInDocTree(rootNode, docSelectedPath, docSelectedElementName);
          const docTreeArea = document.getElementById('docTreeArea') as HTMLElement | null;
          if (docTreeArea) renderDocTree(docTreeArea);
          if (docSelectedElementName) {
            renderDocMeta(docSelectedElementName);
            updateDocAddButtons();
          }
          return;
        }
        const path = idToPath(state.selectedId);
        if (!path || path.length === 0) return;
        try {
          await ipcRenderer.invoke('add-sibling-node', path);
        } catch {}
      });
    }
  }
  applyDatasetToolbarState();
  renderLabelsArea(null, undefined);
  renderStatsArea(null, undefined);


  function resolveNormPath(root: NormNode, path: number[]): { parent: NormNode | null; index: number; node: NormNode; namePath: string[] } | null {
    let parent: NormNode | null = null;
    let cur: NormNode = root;
    const names: string[] = [cur.name || 'root'];
    if (!path.length) return { parent: null, index: -1, node: cur, namePath: names };
    for (let i = 0; i < path.length; i++) {
      parent = cur;
      const arr = Array.isArray(parent.children) ? parent.children : [];
      const idx = path[i];
      if (idx < 0 || idx >= arr.length) return null;
      cur = arr[idx];
      names.push(cur.name || `#${idx}`);
    }
    return { parent, index: path[path.length - 1], node: cur, namePath: names };
  }

  const idToPath = (id: string | null): number[] => {
    if (!id) return [];
    const parts = id.split('.').slice(1);
    const out: number[] = [];
    for (const p of parts) {
      const n = parseInt(p, 10);
      if (!Number.isNaN(n)) out.push(n);
    }
    return out;
  };

  const buildIdFromPath = (path: number[]): string => (path.length ? `root.${path.join('.')}` : 'root');

  function siblingOrder(parent: any, base: string): number[] {
    if (!parent || !Array.isArray(parent.children)) return [];
    const out: number[] = [];
    for (let i = 0; i < parent.children.length; i++) {
      if (normalizeName(String(parent.children[i]?.name)) === normalizeName(base)) out.push(i);
    }
    return out;
  }

  function swapChildren(parent: any, a: number, b: number) {
    if (!parent || !parent.children) return;
    const tmp = parent.children[a]; parent.children[a] = parent.children[b]; parent.children[b] = tmp;
  }

  function createNormElement(base: string): any {
    const elMeta = (state.rawElements as any)?.[base] ?? (state.rawElements as any)?.[normalizeName(base)];
    const hasChildren = (() => {
      if (!elMeta || typeof elMeta !== 'object') return false;
      const c = (elMeta as any).children ?? (elMeta as any).subelements ?? (elMeta as any).elements;
      if (!c) return false;
      if (Array.isArray(c)) return c.length > 0;
      if (typeof c === 'object') return Object.keys(c).length > 0;
      return Boolean(c);
    })();
    return hasChildren ? { name: base, children: [] } : { name: base, value: '' };
  }

  const state = {
    mode: 'both' as LabelMode,
    elements: undefined as ElementsIndex,
    rawElements: undefined as RawElements,
    monolang: false,
    globalAttributes: undefined as Record<string, any> | undefined,
    lastPayload: null as JsonValue | null,
    treeRoot: null as NormNode | null,
    selectedId: 'root' as string | null,
    selectedPath: [] as number[],
    datasetMissing: false,
    datasetSelectionKind: null as 'editor' | 'variable' | null,
    datasetSelectedVariable: null as string | null,
  };

  const clearTreeState = () => {
    state.selectedId = null;
    state.selectedPath = [];
    updateToolbarButtons(true);
  };

  const treeMountOptions = () => ({
    datasetMissing: state.datasetMissing,
    onTreeSelectionCleared: clearTreeState,
  });

  const extractTitleFromMeta = (meta: any): string | undefined => {
    if (!meta) return undefined;
    if (typeof meta === 'string') return meta;
    if (typeof meta === 'object') {
      const candidate = meta.title ?? meta.Title ?? meta.label ?? meta.Label;
      if (typeof candidate === 'string') return String(candidate);
    }
    return undefined;
  };

  const localizedCodebookTitle = (elementName: string, fallback?: string): string | undefined => {
    const normalized = normalizeName(elementName);
    const key = `codebook.${normalized}`;
    try {
      const localized = i18n.t(key, undefined, I18N_BASE);
      if (localized && localized !== key) return localized;
    } catch {}
    return fallback;
  };

  const rebuildElementTitles = () => {
    if (!state.rawElements) {
      state.elements = undefined;
      return;
    }
    const titles: { [k: string]: string } = {};
    const flat = state.rawElements as Record<string, any>;
    for (const [key, meta] of Object.entries(flat)) {
      const fallback = extractTitleFromMeta(meta);
      const translated = localizedCodebookTitle(key, fallback);
      if (translated) titles[normalizeName(key)] = translated;
    }
    state.elements = titles;
  };

  const formatElementLabel = (name: string): string => {
    const title = state.elements?.[normalizeName(name)];
    const mode = state.mode;
    if (mode === 'name') return name;
    if (mode === 'title') return title || name;
    return title ? `${name}: ${title}` : name;
  };

  function renderDocMeta(elementName: string) {
    const topEl = document.getElementById('docMetaTop') as HTMLElement | null;
    const descEl = document.getElementById('docMetaDesc') as HTMLElement | null;
    const rightEl = document.getElementById('docMetaBottomRight') as HTMLElement | null;
    if (!topEl || !descEl || !rightEl) return;

    topEl.innerHTML = '';
    descEl.innerHTML = '';
    rightEl.innerHTML = '';

    const elementMeta = getElementMeta(elementName);
    const varKey = (datasetSelectionKindGlobal === 'variable' && datasetSelectedVariableGlobal)
      ? String(datasetSelectedVariableGlobal)
      : '__default__';
    const varBucket = (docMetaStateByVariable[varKey] ||= {});
    const pathKey = (docSelectedPath && docSelectedPath.length)
      ? docSelectedPath.join('/')
      : '';
    const metaKey = `${elementName}|${pathKey}`;
    const docState: DocMetaState = varBucket[metaKey] || {
      hasContent: false,
      content: '',
      attrs: {},
    };

    const controls = document.createElement('div');
    controls.style.margin = '0 12px 12px 12px';
    topEl.appendChild(controls);

    // Container for value editor
    const valueHost = document.createElement('div');
    controls.appendChild(valueHost);
    // Container for attribute editors
    const attrHost = document.createElement('div');
    controls.appendChild(attrHost);

    let hasContent = docState.hasContent;
    const renderTopContent = () => {
      valueHost.innerHTML = '';
      if (!hasContent) return;

      const label = document.createElement('div');
      label.className = 'form-label';
      label.setAttribute('data-i18n', 'page.metadata.content');
      label.textContent = i18n.t('page.metadata.content');
      valueHost.appendChild(label);

      const input = document.createElement('textarea');
      input.rows = 1;
      input.className = 'form-control';
      input.style.marginBottom = '10px';
      input.value = docState.content || '';
      if (docState.contentHeight && docState.contentHeight > 0) {
        input.style.height = `${docState.contentHeight}px`;
      }
      const persistContent = () => {
        docState.content = input.value;
        varBucket[metaKey] = docState;
      };
      const persistHeight = () => {
        const h = input.offsetHeight;
        if (h && Number.isFinite(h)) {
          docState.contentHeight = h;
          varBucket[metaKey] = docState;
        }
      };
      input.addEventListener('change', () => {
        persistContent();
        persistHeight();
      });
      input.addEventListener('blur', () => {
        persistContent();
        persistHeight();
      });
      input.addEventListener('mouseup', () => {
        // user may have resized the textarea
        persistHeight();
      });
      valueHost.appendChild(input);
    };

    // Bottom-left: description (like meta-leaf-bottom-left)
    const descBody = document.createElement('div');
    descBody.className = 'meta-leaf-description';
    const descText = elementMeta && typeof (elementMeta as any).description === 'string'
      ? String((elementMeta as any).description)
      : '';
    descBody.textContent = descText || i18n.t('picker.noDescription', undefined, I18N_BASE);
    descEl.appendChild(descBody);

    // Bottom-right: attributes/specs (like meta-leaf-bottom-right)
    const perElementSpecs = allowedAttributesFor(elementName);
    // For documentation metadata, use doc-specific global attributes so
    // xml:lang is always available when desired.
    let globalSpecs = (!elementName || normalizeName(elementName).toLowerCase() === 'codebook')
      ? []
      : getDocGlobalAttributeSpecs();

    if (globalSpecs.length && perElementSpecs.length) {
      const perElementNames = new Set(
        perElementSpecs.map((s) => normalizeAttrName(s.name)),
      );
      globalSpecs = globalSpecs.filter(
        (g) => !perElementNames.has(normalizeAttrName(g.name)),
      );
    }

    const attrSpecMap = new Map<string, AttributeSpec>();
    const addSpecsToMap = (specs: AttributeSpec[]) => {
      specs.forEach((spec) => {
        const key = normalizeAttrName(spec.name);
        if (!attrSpecMap.has(key)) attrSpecMap.set(key, spec);
      });
    };
    addSpecsToMap(perElementSpecs);
    addSpecsToMap(globalSpecs);

    const attrFields = new Map<string, { label: HTMLElement; input: HTMLElement }>();

    const setAttrFieldVisible = (attrName: string, visible: boolean) => {
      const existing = attrFields.get(attrName);
      if (!visible) {
        if (existing) {
          existing.label.remove();
          existing.input.remove();
          attrFields.delete(attrName);
          delete docState.attrs[attrName];
          varBucket[metaKey] = docState;
        }
        return;
      }
      if (existing) return;
      const label = document.createElement('div');
      label.className = 'form-label';
      label.textContent = attrName;
      const saved = docState.attrs[attrName];
      const spec = attrSpecMap.get(normalizeAttrName(attrName));
      const values = spec?.values ? Array.from(new Set(spec.values.map((val) => String(val).trim()).filter(Boolean))) : [];
      if (values.length) {
        let currentValue = saved?.value ?? '';
        if (!currentValue) {
          const fallback = resolveAttributeDefault(spec);
          currentValue = fallback || values[0] || '';
          if (currentValue) {
            docState.attrs[attrName] = { enabled: true, value: currentValue };
            varBucket[metaKey] = docState;
          }
        }
        if (currentValue && !values.includes(currentValue)) values.unshift(currentValue);
        const select = document.createElement('select');
        select.className = 'form-control';
        select.style.marginBottom = '10px';
        values.forEach((val) => {
          const option = document.createElement('option');
          option.value = val;
          option.textContent = val;
          if (val === currentValue) option.selected = true;
          select.appendChild(option);
        });
        select.addEventListener('change', () => {
          docState.attrs[attrName] = {
            enabled: true,
            value: select.value,
          };
          varBucket[metaKey] = docState;
        });
        attrHost.appendChild(label);
        attrHost.appendChild(select);
        attrFields.set(attrName, { label, input: select });
        return;
      }
      const input = document.createElement('textarea') as HTMLTextAreaElement;
      input.rows = 1;
      input.className = 'form-control';
      input.style.marginBottom = '10px';
      if (saved && saved.value) input.value = saved.value;
      input.addEventListener('change', () => {
        docState.attrs[attrName] = {
          enabled: true,
          value: input.value,
        };
        varBucket[metaKey] = docState;
      });
      attrHost.appendChild(label);
      attrHost.appendChild(input);
      attrFields.set(attrName, { label, input });
    };

    const renderSpecGroup = (group: AttributeSpec[], labelKey: string) => {
      if (!group.length) return;
      const groupTitle = document.createElement('div');
      groupTitle.className = 'meta-leaf-section-title';
      groupTitle.style.marginTop = '10px';
      groupTitle.textContent = i18n.t(labelKey);
      rightEl.appendChild(groupTitle);

      group.forEach((attr) => {
        const row = document.createElement('div');
        row.className = 'meta-leaf-attr-row';

        const label = document.createElement('label');
        label.className = 'picker__checkbox picker__checkbox--inline';
        const saved = docState.attrs[attr.name];
        const initiallyOn = !!saved?.enabled;
        const cb = renderutils.makeCheckbox(initiallyOn);
        cb.classList.add('meta-leaf-attr-check');
        cb.setAttribute('aria-checked', initiallyOn ? 'true' : 'false');
        const nameEl = document.createElement('span');
        nameEl.className = 'meta-leaf-attr-name';
        nameEl.textContent = attr.name;
        label.appendChild(cb);
        label.appendChild(nameEl);
        const descElRow = document.createElement('div');
        descElRow.className = 'meta-leaf-attr-desc';
        descElRow.textContent = attr.description || '';

        const toggleAttr = () => {
          const isOn = cb.getAttribute('aria-checked') === 'true';
          const next = !isOn;
          cb.setAttribute('aria-checked', next ? 'true' : 'false');
          if (next) {
            const saved = docState.attrs[attr.name];
            const defaultValue = resolveAttributeDefault(attr);
            if (!saved) {
              docState.attrs[attr.name] = { enabled: true, value: defaultValue };
            } else {
              docState.attrs[attr.name].enabled = true;
              if (!docState.attrs[attr.name].value && defaultValue) {
                docState.attrs[attr.name].value = defaultValue;
              }
            }
            setAttrFieldVisible(attr.name, true);
          } else {
            setAttrFieldVisible(attr.name, false);
          }
          varBucket[metaKey] = docState;
        };
        cb.addEventListener('click', (ev) => {
          ev.stopPropagation();
          toggleAttr();
        });
        label.addEventListener('click', (ev) => {
          ev.preventDefault();
          toggleAttr();
        });

        row.appendChild(label);
        row.appendChild(descElRow);
        rightEl.appendChild(row);

        // Ensure attribute editor is visible on initial render if previously enabled
        if (initiallyOn) {
          setAttrFieldVisible(attr.name, true);
        }
      });
    };

    // Content toggle (like meta-leaf-bottom-right – drives top editor)
    const contentRow = document.createElement('label');
    contentRow.className = 'picker__checkbox picker__checkbox--inline';
    const contentCb = renderutils.makeCheckbox(hasContent);
    contentCb.setAttribute('aria-checked', hasContent ? 'true' : 'false');
    contentRow.appendChild(contentCb);
    const contentLabel = document.createElement('span');
    contentLabel.className = 'picker__checkbox-label';
    contentLabel.textContent = i18n.t('picker.contentToggleLabel', undefined, I18N_BASE);
    contentRow.appendChild(contentLabel);
    rightEl.appendChild(contentRow);

    const toggleContent = () => {
      const isOn = contentCb.getAttribute('aria-checked') === 'true';
      const next = !isOn;
      contentCb.setAttribute('aria-checked', next ? 'true' : 'false');
      hasContent = next;
      docState.hasContent = next;
      varBucket[metaKey] = docState;
      renderTopContent();
    };
    contentCb.addEventListener('click', (ev) => {
      ev.stopPropagation();
      toggleContent();
    });
    contentLabel.addEventListener('click', (ev) => {
      ev.preventDefault();
      toggleContent();
    });

    renderSpecGroup(perElementSpecs, 'page.metadata.elementAttributes');
    if (globalSpecs.length) {
      renderSpecGroup(globalSpecs, 'page.metadata.globalAttributes');
    }

    // Examples (mirror meta-leaf-bottom-right)
    const examplesTitle = document.createElement('div');
    examplesTitle.className = 'meta-leaf-section-title';
    examplesTitle.style.marginTop = '10px';
    examplesTitle.textContent = i18n.t('picker.scope.examples', undefined, I18N_BASE);
    rightEl.appendChild(examplesTitle);
    const examples = elementMeta && Array.isArray((elementMeta as any).examples)
      ? (elementMeta as any).examples as string[]
      : [];
    if (!examples.length) {
      const none = document.createElement('div');
      none.className = 'meta-leaf-description';
      none.textContent = i18n.t('picker.noExamples', undefined, I18N_BASE);
      rightEl.appendChild(none);
    } else {
      examples.forEach((ex) => {
        const pre = document.createElement('pre');
        pre.className = 'meta-leaf-spec-example';
        pre.textContent = prettyXmlExample(ex);
        rightEl.appendChild(pre);
      });
    }

    // Initial render (no content editor until toggled on)
    renderTopContent();
  }
  renderDocMetaFn = renderDocMeta;

  const renderDocTree = (root: HTMLElement) => {
    root.innerHTML = '';
    const tree = document.createElement('ul');
    tree.className = 'tree';

    let selectedItem: HTMLLIElement | null = null;
    const resetDocScroll = () => {
      try {
        document.getElementById('docMetaTop')?.scrollTo({ top: 0, behavior: 'auto' });
        document.getElementById('docMetaBottomRight')?.scrollTo({ top: 0, behavior: 'auto' });
        document.getElementById('docMetaDesc')?.scrollTo({ top: 0, behavior: 'auto' });
      } catch {}
    };

    const selectItem = (li: HTMLLIElement, name: string, path: number[]) => {
      if (selectedItem) selectedItem.classList.remove('is-selected');
      selectedItem = li;
      selectedItem.classList.add('is-selected');
      docSelectedElementName = name;
      docSelectedPath = [...path];
      updateDocAddButtons();
      renderDocMeta(name);
      resetDocScroll();
    };

    const renderNode = (node: DocTreeNode, path: number[]): HTMLLIElement => {
      const hasChildren = Array.isArray(node.children) && node.children.length > 0;
      const li = document.createElement('li');
      li.className = 'tree__item';
      if (hasChildren) li.setAttribute('aria-expanded', 'true');

      const row = document.createElement('div');
      row.className = 'tree__row';
      const disclosure = document.createElement('span');
      disclosure.className = 'tree__disclosure' + (hasChildren ? '' : ' is-leaf');
      const text = document.createElement('span');
      text.className = 'tree__label';
      const textInner = document.createElement('span');
      textInner.className = 'tree__label-text';
      textInner.textContent = formatElementLabel(node.name);
      text.appendChild(textInner);
      if (isRepeatable(normalizeName(node.name))) {
        text.dataset.repeatable = 'true';
      }
      row.appendChild(disclosure);
      row.appendChild(text);
      row.addEventListener('click', () => selectItem(li, node.name, path));
      li.appendChild(row);

      if (hasChildren) {
        const group = document.createElement('ul');
        group.className = 'tree__group';
        node.children!.forEach((child, idx) => {
          group.appendChild(renderNode(child, path.concat(idx)));
        });
        li.appendChild(group);
        disclosure.addEventListener('click', (e) => {
          e.stopPropagation();
          const expanded = li.getAttribute('aria-expanded') !== 'true';
          li.setAttribute('aria-expanded', expanded ? 'true' : 'false');
          group.style.display = expanded ? '' : 'none';
        });
      }
      // Auto-select node if it matches current docSelectedPath/docSelectedElementName
      if (
        docSelectedElementName
        && docSelectedPath
        && docSelectedPath.length === path.length
        && docSelectedPath.every((v, i) => v === path[i])
        && normalizeName(node.name).toLowerCase() === normalizeName(docSelectedElementName).toLowerCase()
        && !selectedItem
      ) {
        selectItem(li, node.name, path);
      }
      return li;
    };

    const rootNode = getCurrentDocTreeRoot();
    tree.appendChild(renderNode(rootNode, []));
    root.appendChild(tree);
  };

  const rerenderTreeWithElements = (preserveTreeState = true) => {
    if (!state.treeRoot) return;
    const treeData = normToTree(state.treeRoot, state.elements, state.mode, 'root', []);
    if (!preserveTreeState) treeUiState.delete(container);
    mountAriaTree(container, treeData, handleTreeSelect, state.selectedId || undefined, treeMountOptions());
    renderMetadata();
  };

  const getSelectedNode = (): NormNode | null => {
    if (!state.treeRoot || !state.selectedId) return null;
    const keyPath = state.selectedPath.length ? [...state.selectedPath] : idToPath(state.selectedId);
    const resolved = resolveNormPath(state.treeRoot, keyPath);
    return resolved?.node ?? null;
  };

  const allowedChildrenFor = (name?: string | null): string[] => {
    if (!name || !state.rawElements) return [];
    const norm = normalizeName(name);
    const meta = (state.rawElements as any)[norm] ?? (state.rawElements as any)[name];
    if (!meta || typeof meta !== 'object') return [];
    const rawChildren = (meta as any).children ?? (meta as any).subelements ?? (meta as any).elements;
    if (!rawChildren) return [];
    if (Array.isArray(rawChildren)) {
      return rawChildren.map((c) => String((c as any)?.name ?? c)).filter(Boolean);
    }
    if (typeof rawChildren === 'object') {
      const names: string[] = [];
      Object.values(rawChildren).forEach((group: any) => {
        if (Array.isArray(group)) {
          group.forEach((c) => {
            const nm = (c && typeof c === 'object' && 'name' in c) ? (c as any).name : c;
            if (typeof nm === 'string' && nm) names.push(nm);
          });
        } else if (group && typeof group === 'object' && 'name' in group && typeof (group as any).name === 'string') {
          names.push((group as any).name as string);
        } else if (typeof group === 'string' && group) {
          names.push(group);
        }
      });
      return names;
    }
    return [];
  };

  const allowedSubtreeFor = (rootName: string): string[] => {
    if (!rootName || !state.rawElements) return [];
    const seen = new Set<string>();
    const queue: string[] = [rootName];
    while (queue.length) {
      const current = queue.shift() as string;
      const norm = normalizeName(current);
      if (seen.has(norm)) continue;
      seen.add(norm);
      const children = allowedChildrenFor(current);
      children.forEach((child) => {
        const childNorm = normalizeName(child);
        if (!seen.has(childNorm)) queue.push(child);
      });
    }
    seen.delete(normalizeName(rootName));
    return Array.from(seen);
  };

  const getElementMeta = (name?: string | null): any | null => {
    if (!name || !state.rawElements) return null;
    const norm = normalizeName(name);
    return (state.rawElements as any)[norm] ?? (state.rawElements as any)[name] ?? null;
  };

  const getGlobalAttributeSpecsBase = (): AttributeSpec[] => {
    const meta = state.globalAttributes;
    if (!meta || typeof meta !== 'object') return [];
    const out: AttributeSpec[] = [];
    for (const [k, v] of Object.entries(meta as Record<string, unknown>)) {
      const spec = buildAttributeSpec(k, v);
      if (spec) out.push(spec);
    }
    return out;
  };

  const getGlobalAttributeSpecs = (): AttributeSpec[] => {
    const out = getGlobalAttributeSpecsBase();
    // In monolingual mode, suppress global xml:lang – only root codeBook owns it
    if (state.monolang) {
      return out.filter((attr) => normalizeAttrName(attr.name) !== normalizeAttrName('xml:lang'));
    }
    return out;
  };

  const getDocGlobalAttributeSpecs = (): AttributeSpec[] => {
    // Use the same monolingual-aware logic as the main tree,
    // so xml:lang is only available when the document is truly
    // multi-language (root codeBook has no xml:lang).
    return getGlobalAttributeSpecs();
  };

  const getElementLabel = (name?: string | null): string => {
    if (!name) return '';
    const norm = normalizeName(name);
    return state.elements?.[norm] || name;
  };

  const flushActiveInput = () => {
    const active = document.activeElement as HTMLElement | null;
    if (active) {
      try { active.dispatchEvent(new Event('change', { bubbles: true })); } catch {}
      try { active.blur(); } catch {}
    }
  };

  const normalizeAttrName = (name: string): string => {
    const lower = name.toLowerCase();
    if (lower === 'xmlang' || lower === 'xml:lang') return 'xml:lang';
    if (lower === 'xsi:schemalocation' || lower === 'schemalocation') return 'schemalocation';
    return lower.replace(/[^a-z0-9]+/gi, '');
  };

  type AttributeSpec = {
    name: string;
    description: string;
    values?: string[];
    default?: string;
  };

  const flattenAttributeText = (value: unknown): string => {
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) return value.map(flattenAttributeText).join(' ');
    if (value === null || value === undefined) return '';
    return String(value);
  };

  const normalizeAttributeValues = (value: unknown): string[] | undefined => {
    if (Array.isArray(value)) {
      const out = value.map((entry) => String(entry).trim()).filter(Boolean);
      return out.length ? out : undefined;
    }
    if (value === null || value === undefined) return undefined;
    const text = String(value).trim();
    return text ? [text] : undefined;
  };

  const normalizeAttributeDefault = (value: unknown): string | undefined => {
    if (value === null || value === undefined) return undefined;
    const text = String(value).trim();
    return text ? text : undefined;
  };

  const buildAttributeSpec = (name: string, raw: unknown): AttributeSpec | null => {
    const trimmed = String(name || '').trim();
    if (!trimmed) return null;
    const def = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const description = flattenAttributeText((def as any).description ?? (def as any).label ?? '');
    const values = normalizeAttributeValues((def as any).values);
    const defaultValue = normalizeAttributeDefault((def as any).default);
    return {
      name: trimmed,
      description,
      values,
      default: defaultValue,
    };
  };

  const resolveAttributeDefault = (spec?: AttributeSpec | null): string => {
    if (!spec) return '';
    if (spec.default) return spec.default;
    if (spec.values && spec.values.length) return spec.values[0];
    return '';
  };

  const docHasXmlLangAttr = (): boolean => {
    const isXmlLang = (k: string) => normalizeAttrName(k) === normalizeAttrName('xml:lang');
    return Object.values(docMetaStateByVariable).some((bucket) =>
      Object.values(bucket).some((state) =>
        Object.entries(state.attrs || {}).some(
          ([name, val]) => isXmlLang(name) && val?.enabled && !!val?.value?.trim()
        )
      )
    );
  };

  const clearDocXmlLangAttrs = () => {
    const isXmlLang = (k: string) => normalizeAttrName(k) === normalizeAttrName('xml:lang');
    Object.values(docMetaStateByVariable).forEach((bucket) => {
      Object.values(bucket).forEach((state) => {
        Object.keys(state.attrs || {}).forEach((name) => {
          if (isXmlLang(name)) {
            delete state.attrs[name];
          }
        });
      });
    });
  };

  const findExistingAttrKey = (attrs: Record<string, unknown>, specName: string): string | null => {
    const targetNorm = normalizeAttrName(specName);
    let exact: string | null = null;
    let normalizedMatch: string | null = null;
    for (const key of Object.keys(attrs)) {
      if (key === specName) {
        exact = key;
        break;
      }
      if (!normalizedMatch && normalizeAttrName(key) === targetNorm) {
        normalizedMatch = key;
      }
    }
    return exact ?? normalizedMatch;
  };

  const allowedAttributesFor = (name?: string | null): AttributeSpec[] => {
    const meta = getElementMeta(name);
    if (!meta || typeof meta !== 'object') return [];
    const attrs = (meta as any).attributes;
    if (!attrs) return [];
    if (Array.isArray(attrs)) {
      return attrs.map((a) => {
        if (typeof a === 'string') return buildAttributeSpec(a, {});
        const rawName = String((a as any)?.name ?? (a as any)?.Name ?? '').trim();
        const specName = rawName || (typeof a === 'string' ? a : '');
        return specName ? buildAttributeSpec(specName, a) : null;
      }).filter(Boolean) as AttributeSpec[];
    }
    if (typeof attrs === 'object') {
      return Object.entries(attrs)
        .map(([k, v]) => buildAttributeSpec(k, v))
        .filter(Boolean) as AttributeSpec[];
    }
    return [];
  };

  const isDataDscrName = (name?: string | null): boolean => {
    if (!name) return false;
    return normalizeName(String(name)).toLowerCase() === 'datadscr';
  };

  const handleTreeSelect = (nodeId: string, pathIdx?: number[]) => {
    const targetPath = pathIdx && pathIdx.length ? [...pathIdx] : idToPath(nodeId);
    // Update selection state
    const prevSelected = state.selectedId;
    state.selectedId = nodeId;
    state.selectedPath = targetPath;
    updateToolbarButtons(true);
    // When browsing the Codebook tree, bottom Stats/Doc toggle is not applicable
    const statsBtn = document.getElementById('btnBottomStats') as HTMLButtonElement | null;
    const docBtn = document.getElementById('btnBottomDoc') as HTMLButtonElement | null;
    if (statsBtn) statsBtn.disabled = true;
    if (docBtn) docBtn.disabled = true;
    // When a tree node is selected, ensure dataset view is hidden
    const contentArea = document.querySelector('.content') as HTMLElement | null;
    const wasDataset = !!contentArea?.classList.contains('dataset-view');
    hideDatasetView();
    // If we were just leaving dataset view and selection didn't change,
    // avoid re-rendering metadata to prevent visible delay.
    if (wasDataset && prevSelected === nodeId) return;
    renderMetadata();
  };

  let metadataRenderFrame: number | null = null;
  let metadataCoverActive = false;

  const cancelPendingMetadataRender = () => {
    if (metadataRenderFrame !== null) {
      window.cancelAnimationFrame(metadataRenderFrame);
      metadataRenderFrame = null;
    }
  };

  const ensureMetadataCover = () => {
    if (!metadataCoverActive) {
      metadataCoverActive = true;
      cover.addCover(i18n.t('page.main.rendering'));
    }
  };

  const releaseMetadataCover = () => {
    if (metadataCoverActive) {
      metadataCoverActive = false;
      cover.removeCover();
    }
  };

  const parseUriList = (raw: string | undefined): string | null => {
    if (!raw) return null;
    const lines = raw.split(/[\r\n]+/).map((line) => line.trim()).filter(Boolean);
    const first = lines.find((line) => /^file:\/\//i.test(line));
    if (!first) return null;
    try {
      const uri = new URL(first);
      if (process.platform === 'win32') {
        const pathname = uri.pathname?.replace(/^\//, '') ?? '';
        return decodeURI(pathname.replace(/\//g, path.sep));
      }
      return decodeURI(uri.pathname);
    } catch {
      return null;
    }
  };

  const sendFileToMain = async (file: File) => {
    try {
      const buffer = Buffer.from(await file.arrayBuffer());
      await ipcRenderer.invoke('load-dropped-file', file.name, buffer);
    } catch (error) {
      console.error('[Drop] failed to send file to main', error);
    }
  };

  const dispatchFileLoad = async (files: FileList | null | undefined, event?: DragEvent) => {
    // If metadata is already present, ignore drops (drop-area is hidden)
    if (metaArea && metaArea.classList.contains('has-metadata')) return;
    // console.log('[Drop] dispatchFileLoad called', files);

    // 1) Prefer a file:// URI from the drag payload (works even when File.path is missing)
    const uriList = event?.dataTransfer?.getData('text/uri-list') || event?.dataTransfer?.getData('text/plain');
    const uriPath = parseUriList(uriList);
    // console.log('[Drop] uri-list payload', uriList, 'parsed path', uriPath);
    if (uriPath) {
      coms.sendTo('main', 'loadFile', uriPath);
      return;
    }

    // 2) Fall back to the File object's path if present
    if (!files || files.length === 0) {
      return; // nothing else usable
    }
    const file = files[0];
    const filePath = (file as File & { path?: string }).path;
    if (typeof filePath === 'string' && filePath) {
      coms.sendTo('main', 'loadFile', filePath);
      return;
    }

    // 3) Final fallback: send the bytes to main to be written to a temp file
    await sendFileToMain(file);
  };

  let dragDepth = 0;
  const setDragHighlight = (active: boolean) => {
    if (!dropTarget) return;
    if (active && !dropTarget.classList.contains('is-dragover')) {
      dropTarget.classList.add('is-dragover');
    } else if (!active && dropTarget.classList.contains('is-dragover')) {
      dropTarget.classList.remove('is-dragover');
    }
  };

  if (dropTarget) {
    const pulse = dropTarget.querySelector('.pulse-icon') as HTMLElement | null;
    if (pulse) {
      pulse.tabIndex = 0;
      const triggerLoadDialog = () => { coms.sendTo('main', 'openLoadDialog'); };
      pulse.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); triggerLoadDialog(); });
      pulse.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); triggerLoadDialog(); }
      });
    }

      dropTarget.addEventListener('dragover', (event) => {
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      });

      dropTarget.addEventListener('dragenter', (event) => {
        dragDepth += 1;
        setDragHighlight(true);
        event.preventDefault();
      });

      dropTarget.addEventListener('dragleave', (event) => {
        dragDepth = Math.max(0, dragDepth - 1);
        if (dragDepth === 0) setDragHighlight(false);
        event.preventDefault();
      });
      dropTarget.addEventListener('drop', (event) => {
        event.preventDefault();
        event.stopPropagation();
        dragDepth = 0;
        setDragHighlight(false);
        void dispatchFileLoad(event.dataTransfer?.files ?? null, event);
      });
  }

  window.addEventListener('dragover', (event) => {
    event.preventDefault();
  });

  window.addEventListener('drop', (event) => {
    event.preventDefault();
    dragDepth = 0;
    setDragHighlight(false);
    console.log('[Drop] window drop', event.target, event.dataTransfer);
    console.log('[Drop] drop types', event.dataTransfer?.types);
    void dispatchFileLoad(event.dataTransfer?.files ?? null, event);
  });

  const render = (rootJson: unknown) => {
    if (!rootJson) return;
    let expandNamePath: string[] | null = null;
    let expandIdxPath: number[] | null = null;
    state.lastPayload = rootJson as JsonValue;
    let treeRoot: NormNode | null = null;
    let incrementalUpdate = false;
    // Payload may be wrapped { book, expandPath }
    if (state.lastPayload && typeof state.lastPayload === 'object') {
      const obj = state.lastPayload as any;
      if (obj.book) {
        incrementalUpdate = true;
        treeRoot = (obj.book.codeBook || obj.book.Codebook || obj.book) as NormNode;
        if (Array.isArray(obj.expandPath)) {
          expandNamePath = obj.expandPath.filter((n: any) => typeof n === 'string') as string[];
        }
        if (Array.isArray(obj.expandIdx)) {
          expandIdxPath = obj.expandIdx.filter((n: any) => Number.isInteger(n)) as number[];
        }
      } else {
        treeRoot = (obj.codeBook || obj.Codebook || obj) as NormNode;
      }
    }
    if (DEBUG_LABELS) {
      try {
        console.log('[Labels] render() payload keys:', typeof state.lastPayload === 'object' && state.lastPayload ? Object.keys(state.lastPayload as any) : '(not object)');
      } catch {}
    }
    if (!treeRoot) {
      if (metaArea) metaArea.classList.remove('has-metadata');
      return;
    }
    if (metaArea) { metaArea.classList.add('has-metadata'); }
    // Inspect root flag to determine if dataset is missing
    try {
      const flag = (treeRoot as any)?.dataset_missing;
      state.datasetMissing = flag === true;
    } catch { state.datasetMissing = false; }
    // For full loads (initial or new codebook), reset dataset/variable state.
    // For incremental codebook updates (e.g., inserting elements), preserve it.
    if (!incrementalUpdate) {
      resetVariableCache();
      hideDatasetView();
    }
    const prevSnap = container ? treeUiState.get(container) : null;
    state.treeRoot = treeRoot;
    // Preserve previous selection; if we have an expand path, select the leaf
    let initialSelectedId: string | null = prevSnap?.selectedId ?? state.selectedId ?? 'root';
    let expandIds: string[] = [];
    if (expandIdxPath && expandIdxPath.length) {
      const id = 'root' + expandIdxPath.map((i) => `.${i}`).join('');
      const parts = id.split('.');
      const agg: string[] = [];
      for (let i = 1; i <= parts.length; i++) {
        agg.push(parts.slice(0, i).join('.'));
      }
      expandIds = agg;
      initialSelectedId = id;
    } else if (expandNamePath && expandNamePath.length) {
      const namePathToId = (root: NormNode, names: string[]): string | null => {
        let cur = root;
        const idxs: number[] = [];
        for (const nm of names) {
          const kids = Array.isArray(cur.children) ? cur.children : [];
          const idx = kids.findIndex((k) => k && k.name === nm);
          if (idx < 0) return null;
          idxs.push(idx);
          cur = kids[idx];
        }
        return 'root' + idxs.map((i) => `.${i}`).join('');
      };
      const id = namePathToId(treeRoot, expandNamePath);
      if (id) {
        const parts = id.split('.');
        const agg: string[] = [];
        for (let i = 1; i <= parts.length; i++) {
          agg.push(parts.slice(0, i).join('.'));
        }
        expandIds = agg;
        initialSelectedId = id;
      }
    }
    state.selectedId = initialSelectedId || 'root';
    state.selectedPath = idToPath(state.selectedId);
    if (DEBUG_LABELS) {
      try {
        console.log('[Labels] render() mode=', state.mode, 'titles.size=', state.elements ? Object.keys(state.elements).length : 0, 'root=', treeRoot?.name);
      } catch {}
    }
    const treeData = normToTree(treeRoot, state.elements, state.mode, 'root', []);
    lastTreeData = treeData;
    if (container) {
      const prevExpanded = prevSnap?.expanded ? new Set(prevSnap.expanded) : new Set<string>(['root']);
      expandIds.forEach((id) => prevExpanded.add(id));
      treeUiState.set(container, {
        expanded: prevExpanded,
        focusedId: prevSnap?.focusedId ?? state.selectedId ?? 'root',
        selectedId: state.selectedId ?? 'root',
        dataset: incrementalUpdate ? prevSnap?.dataset : undefined,
      });
    }
    mountAriaTree(container, treeData, handleTreeSelect, state.selectedId || undefined, treeMountOptions());
    updateToolbarButtons(true);
    renderMetadata();
  };

  // 1) Try immediate fetch
  // Fetch initial label mode from main
  ipcRenderer.invoke('get-tree-label-mode').then((mode) => {
    if (mode === 'name' || mode === 'title' || mode === 'both') state.mode = mode;
  }).catch(() => {});

  // 1) Try immediate fetch of the last loaded codebook
  ipcRenderer.invoke('get-xmlcodebook').then((book) => { if (book) { if (DEBUG_LABELS) console.log('[Labels] got xmlcodebook'); render(book); } else { if (DEBUG_LABELS) console.log('[Labels] no xmlcodebook'); } }).catch((e) => { if (DEBUG_LABELS) console.log('[Labels] get-xmlcodebook error', e); });

  // Fetch DDI elements map used for labeling
  const applyElements = (elements: unknown) => {
    if (DEBUG_LABELS) console.log('[Labels] elements type=', typeof elements);
    if (!elements || typeof elements !== 'object') return;
    const rawFlat: { [k: string]: any } = {};

    const getChildren = (obj: any): any[] => {
      const c = obj?.children ?? obj?.Children ?? obj?.subelements ?? obj?.Subelements ?? obj?.subElements ?? obj?.elements ?? obj?.Elements;
      if (!c) return [];
      if (Array.isArray(c)) return c;
      if (typeof c === 'object') return Object.entries(c).map(([k, v]) => ({ __name: k, ...((typeof v === 'object') ? v as any : { title: String(v) }) }));
      return [];
    };

    const visitEntry = (name: string, meta: any) => {
      const key = normalizeName(name);
      if (meta && typeof meta === 'object') {
        rawFlat[key] = meta;
        const kids = getChildren(meta);
        for (const child of kids) {
          const childName = (child && typeof child === 'object' && '__name' in child) ? (child as any).__name : (child?.name || child?.Name || '');
          if (childName) visitEntry(String(childName), child);
        }
      } else if (typeof meta === 'string') {
        if (!rawFlat[key]) rawFlat[key] = { title: meta };
      }
    };

    for (const [k, v] of Object.entries(elements as Record<string, unknown>)) visitEntry(String(k), v);

    state.rawElements = rawFlat as RawElements;
    rawElementsForRepeatable = rawFlat;
    rebuildElementTitles();
    if (DEBUG_LABELS && state.elements) {
      const sampleKeys = Object.keys(state.elements).slice(0, 12);
      console.log('[Labels] titles count=', Object.keys(state.elements).length, 'sample=', sampleKeys.map(k => `${k}=${state.elements?.[k]}`));
    }
    rerenderTreeWithElements();
  };
  if (DEBUG_LABELS) console.log('[Labels] fetching DDI elements...');
  ipcRenderer.invoke('get-ddi-elements').then((elements) => applyElements(elements)).catch(() => {});
  // Fetch global attribute specs (shared across elements, excluding root codeBook)
  ipcRenderer.invoke('get-ddi-global-attributes').then((globals) => {
    if (globals && typeof globals === 'object') {
      state.globalAttributes = globals as Record<string, any>;
      try {
        if (docLayoutInitialized && isDocTabActive()) {
          ensureDocLayout?.();
          renderDocMeta(docSelectedElementName || 'var');
        }
      } catch {}
    }
  }).catch(() => {});
  // Fetch monolingual flag (xml:lang on root codeBook)
  ipcRenderer.invoke('get-monolang').then((flag) => {
    state.monolang = flag === true;
    rerenderTreeWithElements();
  }).catch(() => {});
  // Also react to a broadcast once main finishes boot and computes elements
  coms.on('ddi-elements', (elements: unknown) => applyElements(elements));
  // React to broadcast of global attribute specs
  coms.on('ddi-global-attributes', (globals: unknown) => {
    if (globals && typeof globals === 'object') {
      state.globalAttributes = globals as Record<string, any>;
      rerenderTreeWithElements();
      try {
        if (docLayoutInitialized && isDocTabActive()) {
          ensureDocLayout?.();
          renderDocMeta(docSelectedElementName || 'var');
        }
      } catch {}
    }
  });

  // React to monolang flag changes from main (root xml:lang toggled)
  ipcRenderer.on('monolangChanged', (_e, flag: unknown) => {
    state.monolang = flag === true;
    rerenderTreeWithElements();
    // Also refresh variable-level documentation metadata so global attributes
    // (including xml:lang) appear/disappear consistently with the main tree.
    try {
      if (ensureDocLayout && isDocTabActive()) {
        ensureDocLayout();
        if (docSelectedElementName) {
          renderDocMeta(docSelectedElementName);
        }
      }
    } catch {}
  });

  // 2) Also listen for a later broadcast
  coms.on('xmlcodebook', (book: unknown) => render(book));

  // Reset to a new, empty document: hide metadata, show drop overlay, clear tree
  coms.on('newDocument', () => {
    try {
      state.lastPayload = null;
      state.treeRoot = null;
      state.selectedId = 'root';
      state.selectedPath = [];
      state.datasetMissing = false;
      if (metaContent) metaContent.innerHTML = '';
      const variableAreaEl = document.getElementById('variableArea') as HTMLElement | null;
      if (variableAreaEl) variableAreaEl.innerHTML = '';
      const statsAreaEl = document.getElementById('statsArea') as HTMLElement | null;
      if (statsAreaEl) statsAreaEl.innerHTML = '';
      if (metaArea) { metaArea.classList.remove('has-metadata'); }
      const contentArea = document.querySelector('.content') as HTMLElement | null;
      hideDatasetView();
      renderLabelsArea(null, undefined);
      renderStatsArea(null, undefined);
      // Reset doc layout so we don't show stale documentation from previous file
      docLayoutInitialized = false;
      docSelectedElementName = null;
      docSelectedPath = null;
      if (docArea) {
        docArea.innerHTML = '';
        docArea.classList.remove('is-active');
        try { renderDocPlaceholder && renderDocPlaceholder(); } catch {}
      }
      if (statsArea) statsArea.classList.add('is-active');
      // Clear tree UI entirely (tree list + dataset indicator)
      const tw = document.querySelector('.tree-wrapper') as HTMLElement | null;
      if (tw) tw.innerHTML = '';
      // Drop any preserved tree UI state so the next codebook starts clean
      if (container) treeUiState.delete(container);
      updateToolbarButtons(false);
      const statsBtn = document.getElementById('btnBottomStats') as HTMLButtonElement | null;
      const docBtn = document.getElementById('btnBottomDoc') as HTMLButtonElement | null;
      if (statsBtn) { statsBtn.disabled = true; statsBtn.classList.add('is-active'); }
      if (docBtn) { docBtn.disabled = true; docBtn.classList.remove('is-active'); }
      Object.keys(docMetaStateByVariable).forEach((k) => { delete docMetaStateByVariable[k]; });
      Object.keys(metaUiStateByPath).forEach((k) => { delete metaUiStateByPath[k]; });
    } catch {}
  });

  // React to Tree Label Mode changes from Settings menu
  coms.on('treeLabelModeChanged', (mode: unknown) => {
    const m = String(mode);
    if (m === 'name' || m === 'title' || m === 'both') {
      if (DEBUG_LABELS) console.log('[Labels] treeLabelModeChanged ->', m);
      state.mode = m;
      rerenderTreeWithElements(); // preserve expansion when switching label mode
      if (docLayoutInitialized) {
        const docTreeRoot = document.getElementById('docTreeArea') as HTMLElement | null;
        if (docTreeRoot) renderDocTree(docTreeRoot);
      }
    }
  });

  coms.on('docInsertVarElement', (payload: unknown) => {
    try {
      if (!payload || typeof payload !== 'object') return;
      const obj = payload as any;
      const name = typeof obj.name === 'string' ? obj.name : '';
      if (!name) return;
      if (datasetSelectionKindGlobal !== 'variable' || !datasetSelectedVariableGlobal) return;
      const rootNode = getCurrentDocTreeRoot();
      const path = Array.isArray(obj.path)
        ? (obj.path as unknown[]).filter((s) => typeof s === 'string') as string[]
        : null;
      let insertedPath: number[] | null = null;
      if (path && path.length >= 1) {
        // Use the explicit lineage from the picker (e.g. ['var','qstn','backward'])
        const lineage = [...path];
        let node = rootNode;
        const idxPath: number[] = [];
        // Skip first segment (local root, e.g. "var")
        for (let i = 1; i < lineage.length; i += 1) {
          const seg = lineage[i];
          const isLeaf = i === lineage.length - 1;
          const normSeg = normalizeName(seg);
          if (!node.children) node.children = [];
          const kids = node.children;
          const existingIdx = kids.findIndex((c) => normalizeName(c.name).toLowerCase() === normSeg.toLowerCase());
          if (existingIdx >= 0 && !isLeaf) {
            node = kids[existingIdx];
            idxPath.push(existingIdx);
            continue;
          }
          // Determine insertion index based on allowed DDI child order
          const allowed = allowedChildrenFor(node.name);
          let insertAt = kids.length;
          if (Array.isArray(allowed) && allowed.length) {
            const normAllowed = allowed.map((n) => normalizeName(n).toLowerCase());
            const targetIdx = normAllowed.indexOf(normSeg.toLowerCase());
            if (targetIdx >= 0) {
              for (let j = 0; j < kids.length; j += 1) {
                const existingName = kids[j].name;
                const existingIdx = normAllowed.indexOf(normalizeName(existingName).toLowerCase());
                if (existingIdx >= 0 && existingIdx > targetIdx) {
                  insertAt = j;
                  break;
                }
              }
            }
          }
          const repeatable = isRepeatable(normSeg);
          if (existingIdx >= 0 && !repeatable) {
            node = kids[existingIdx];
            idxPath.push(existingIdx);
          } else {
            const newNode: DocTreeNode = isLeaf ? { name: seg } : { name: seg, children: [] };
            kids.splice(isLeaf || existingIdx === -1 ? insertAt : existingIdx + 1, 0, newNode);
            const idx = isLeaf || existingIdx === -1 ? insertAt : existingIdx + 1;
            node = newNode;
            idxPath.push(idx);
          }
        }
        insertedPath = idxPath;
      } else {
        // Fallback: attach under the currently selected doc element or root "var"
        const normName = normalizeName(name);
        const repeatable = isRepeatable(normName);
        if (docSelectedPath && docSelectedPath.length) {
          const loc = getDocLocationByPath(rootNode, docSelectedPath);
          if (loc && loc.parent.children) {
            const parent = loc.parent;
            const kids = parent.children as DocTreeNode[];
            const normChild = normName.toLowerCase();
            const allowed = allowedChildrenFor(parent.name);
            const normAllowed = Array.isArray(allowed) ? allowed.map((n) => normalizeName(n).toLowerCase()) : [];
            let insertAt = kids.length;
            if (normAllowed.length) {
              const targetIdx = normAllowed.indexOf(normChild);
              if (targetIdx >= 0) {
                for (let j = 0; j < kids.length; j += 1) {
                  const existingName = kids[j].name;
                  const existingIdx = normAllowed.indexOf(normalizeName(existingName).toLowerCase());
                  if (existingIdx >= 0 && existingIdx > targetIdx) {
                    insertAt = j;
                    break;
                  }
                }
              }
            }
            const existingIdx = kids.findIndex((c) => normalizeName(c.name).toLowerCase() === normChild);
            if (existingIdx >= 0 && !repeatable) {
              insertedPath = [...docSelectedPath, existingIdx];
            } else {
              const newNode: DocTreeNode = { name };
              kids.splice(insertAt, 0, newNode);
              insertedPath = [...docSelectedPath, insertAt];
            }
          }
        }
        if (!insertedPath) {
          const parent = rootNode;
          if (!parent.children) parent.children = [];
          const kids = parent.children as DocTreeNode[];
          const normChild = normName.toLowerCase();
          const allowed = allowedChildrenFor(parent.name);
          const normAllowed = Array.isArray(allowed) ? allowed.map((n) => normalizeName(n).toLowerCase()) : [];
          let insertAt = kids.length;
          if (normAllowed.length) {
            const targetIdx = normAllowed.indexOf(normChild);
            if (targetIdx >= 0) {
              for (let j = 0; j < kids.length; j += 1) {
                const existingName = kids[j].name;
                const existingIdx = normAllowed.indexOf(normalizeName(existingName).toLowerCase());
                if (existingIdx >= 0 && existingIdx > targetIdx) {
                  insertAt = j;
                  break;
                }
              }
            }
          }
          const existingIdx = kids.findIndex((c) => normalizeName(c.name).toLowerCase() === normChild);
          if (existingIdx >= 0 && !repeatable) {
            insertedPath = [existingIdx];
          } else {
            const newNode: DocTreeNode = { name };
            kids.splice(insertAt, 0, newNode);
            insertedPath = [insertAt];
          }
        }
      }
      if (insertedPath) {
        docSelectedElementName = name;
        docSelectedPath = insertedPath;
      }
      const docTreeRoot = document.getElementById('docTreeArea') as HTMLElement | null;
      if (docTreeRoot) renderDocTree(docTreeRoot);
    } catch {}
  });

  coms.on('docVarChanged', () => {
    try {
      if (!docLayoutInitialized) return;
      // When switching to a different variable, default selection
      // in the documentation tree to the local root "var".
      docSelectedElementName = 'var';
      docSelectedPath = [];
      const docTreeRoot = document.getElementById('docTreeArea') as HTMLElement | null;
      if (docTreeRoot) renderDocTree(docTreeRoot);
      renderDocMeta('var');
      updateDocAddButtons();
    } catch {}
  });

  function renderMetadataImpl() {
    if (!metaArea || !metaContent || !controlsSlot) return;
    if (!state.treeRoot || !state.selectedId) return;

    const keyPath = state.selectedPath.length ? [...state.selectedPath] : idToPath(state.selectedId);
    const normRoot = state.treeRoot;
    if (!normRoot) return;
    const resolved = resolveNormPath(normRoot, keyPath);
    if (!resolved) return;
    const { parent, index, node, namePath } = resolved;
    if (!node) return;
    if (AVOID_DATA_DSCR && isDataDscrName(node.name)) return;

    const prevScroll = metaContent ? metaContent.scrollTop : 0;
    metaContent.innerHTML = '';
    controlsSlot.innerHTML = '';

    const pathKey = namePath.join('/');
    const uiState: MetaUiState = metaUiStateByPath[pathKey] || { contentHeight: undefined, attrs: {} };
    metaUiStateByPath[pathKey] = uiState;

    const syncCodebook = () => {
      try { coms.sendTo('main', 'updateCodebook', state.treeRoot); } catch {}
    };

    if (normRoot) {
      // Helper: build display label based on current mode (name/title/both)
      const makeLabel = (n: string): string => {
        const title = state.elements?.[normalizeName(n)];
        if (state.mode === 'name') return n;
        if (state.mode === 'title') return title || n;
        return title ? `${n}: ${title}` : n;
      };

      // Helper: display-friendly attribute name mapping
      const displayAttr = (k: string) => {
        const norm = normalizeAttrName(k);
        if (norm === normalizeAttrName('xml:lang')) {
          return 'xml:lang';
        }
        if (norm === normalizeAttrName('xsi:schemaLocation')) {
          return 'xsi:schemaLocation';
        }
        return k;
      };

      const renderTopValueEditor = (target: NormNode, container: HTMLElement) => {
        Array.from(container.querySelectorAll('.meta-leaf-value-grid, .meta-leaf-no-value')).forEach((el) => el.remove());
        const hasValueNow = target.value !== undefined && target.value !== null;
        const anchor = container.querySelector('.meta-leaf-attrs-title, .meta-leaf-attrs-grid') as HTMLElement | null;
        if (hasValueNow) {
          const grid = document.createElement('div');
          grid.className = 'form-grid meta-leaf-value-grid';

          const label = document.createElement('div');
          label.className = 'form-label';
          label.setAttribute('data-i18n', 'page.metadata.content');
          label.textContent = i18n.t('page.metadata.content');
          grid.appendChild(label);

          const rawValue = target.value === null || target.value === undefined ? '' : String(target.value);
          const currentStr = rawValue.replace(/^\s+/, '').replace(/\s+$/, '');
          const input = document.createElement('textarea');
          input.rows = 1;
          (input as HTMLTextAreaElement).className = 'form-control';
          (input as HTMLTextAreaElement).value = currentStr;
          if (uiState.contentHeight && uiState.contentHeight > 0) {
            input.style.height = `${uiState.contentHeight}px`;
          }
          const apply = () => {
            const newVal = (input as HTMLTextAreaElement).value;
            target.value = newVal.replace(/^\s+/, '').replace(/\s+$/, '');
            syncCodebook();
          };
          const persistHeight = () => {
            const h = input.offsetHeight;
            if (h && Number.isFinite(h)) {
              uiState.contentHeight = h;
              metaUiStateByPath[pathKey] = uiState;
            }
          };
          input.addEventListener('change', () => { apply(); persistHeight(); });
          input.addEventListener('blur', () => { apply(); persistHeight(); });
          input.addEventListener('mouseup', () => { persistHeight(); });
          grid.appendChild(input);
          if (anchor && anchor.parentElement === container) {
            container.insertBefore(grid, anchor);
          } else {
            container.appendChild(grid);
          }
        } else {
          const info = document.createElement('div');
          info.className = 'meta-leaf-no-value';
          // info.textContent = i18n.t('page.metadata.noTextValue');
          // info.style.fontSize = '0.85rem';
          if (anchor && anchor.parentElement === container) {
            container.insertBefore(info, anchor);
          } else {
            container.appendChild(info);
          }
        }
      };

      const renderTopAttributesGrid = (target: NormNode, container: HTMLElement) => {
        // Clear any previous attributes title/grid
        Array.from(container.querySelectorAll('.meta-leaf-attrs-title, .meta-leaf-attrs-grid')).forEach((el) => el.remove());
        if (!target.attributes || typeof target.attributes !== 'object') return;
        const attrs = target.attributes as Record<string, unknown>;
        const keys = Object.keys(attrs);
        if (!keys.length) return;

        const isRootCodeBook = typeof target.name === 'string'
          && normalizeName(target.name).toLowerCase() === 'codebook';
        const perElementSpecs = allowedAttributesFor(target.name);
        let globalSpecs = isRootCodeBook ? [] : getGlobalAttributeSpecs();

        if (globalSpecs.length && perElementSpecs.length) {
          const perElementNames = new Set(
            perElementSpecs.map((s) => normalizeAttrName(s.name)),
          );
          globalSpecs = globalSpecs.filter(
            (g) => !perElementNames.has(normalizeAttrName(g.name)),
          );
        }

        const attrSpecMap = new Map<string, AttributeSpec>();
        const addSpecsToMap = (specs: AttributeSpec[]) => {
          specs.forEach((spec) => {
            const key = normalizeAttrName(spec.name);
            if (!attrSpecMap.has(key)) attrSpecMap.set(key, spec);
          });
        };
        addSpecsToMap(perElementSpecs);
        addSpecsToMap(globalSpecs);

        const pushOrderedKeys = (specs: AttributeSpec[], bucket: string[]) => {
          specs.forEach((a) => {
            const matchKey = findExistingAttrKey(attrs, a.name);
            if (matchKey && !bucket.includes(matchKey)) bucket.push(matchKey);
          });
        };

        const elementKeysOrdered: string[] = [];
        const globalKeysOrdered: string[] = [];

        pushOrderedKeys(perElementSpecs, elementKeysOrdered);
        pushOrderedKeys(globalSpecs, globalKeysOrdered);

        // Any remaining attributes that weren't covered by specs
        keys.forEach((ak) => {
          if (!elementKeysOrdered.includes(ak) && !globalKeysOrdered.includes(ak)) {
            // If this key matches a known global spec, treat it as global; otherwise element-scoped
            const normKey = normalizeAttrName(ak);
            const isGlobal = globalSpecs.some((g) => normalizeAttrName(g.name) === normKey);
            (isGlobal ? globalKeysOrdered : elementKeysOrdered).push(ak);
          }
        });

        const renderGroup = (groupKeys: string[], labelText: string) => {
          if (!groupKeys.length) return;
          const attrsTitle = document.createElement('div');
          attrsTitle.className = 'meta-subtitle meta-leaf-attrs-title';
          attrsTitle.textContent = labelText;
          container.appendChild(attrsTitle);

          const table = document.createElement('div');
          table.className = 'form-grid meta-leaf-attrs-grid';

          groupKeys.forEach((ak) => {
            const av = attrs[ak];
            const lab = document.createElement('div');
            lab.textContent = displayAttr(String(ak));
            lab.className = 'form-label';
            const spec = attrSpecMap.get(normalizeAttrName(String(ak)));
            const values = spec?.values ? Array.from(new Set(spec.values.map((val) => String(val).trim()).filter(Boolean))) : [];
            if (values.length) {
              const currentValue = av === null || av === undefined ? '' : String(av);
              let selectedValue = currentValue || resolveAttributeDefault(spec);
              if (!selectedValue) selectedValue = values[0] || '';
              if (selectedValue && !values.includes(selectedValue)) values.unshift(selectedValue);
              if (selectedValue && selectedValue !== currentValue) {
                (target.attributes as any)[ak] = selectedValue;
                syncCodebook();
              }
              const select = document.createElement('select');
              select.className = 'form-control';
              values.forEach((val) => {
                const option = document.createElement('option');
                option.value = val;
                option.textContent = val;
                if (val === selectedValue) option.selected = true;
                select.appendChild(option);
              });
              select.addEventListener('change', () => {
                (target.attributes as any)[ak] = select.value;
                syncCodebook();
              });
              table.appendChild(lab);
              table.appendChild(select);
              return;
            }
            const inp = document.createElement('textarea') as HTMLTextAreaElement;
            inp.rows = 1;
            inp.className = 'form-control';
            inp.value = av === null || av === undefined ? '' : String(av);
            const fieldKey = String(ak);
            const fieldState = uiState.attrs[fieldKey] || {};
            if (fieldState.height && fieldState.height > 0) {
              inp.style.height = `${fieldState.height}px`;
            }
            inp.addEventListener('change', () => {
              (target.attributes as any)[ak] = inp.value;
              syncCodebook();
              const h = inp.offsetHeight;
              if (h && Number.isFinite(h)) {
                uiState.attrs[fieldKey] = { height: h };
                metaUiStateByPath[pathKey] = uiState;
              }
            });
            inp.addEventListener('mouseup', () => {
              const h = inp.offsetHeight;
              if (h && Number.isFinite(h)) {
                uiState.attrs[fieldKey] = { height: h };
                metaUiStateByPath[pathKey] = uiState;
              }
            });
            table.appendChild(lab);
            table.appendChild(inp);
          });

          container.appendChild(table);
        };

        // Render per-element attributes first
        renderGroup(
          elementKeysOrdered,
          i18n.t('page.metadata.elementAttributes'),
        );
        // Then render global attributes separately (for non-root elements)
        if (!isRootCodeBook && globalKeysOrdered.length) {
          renderGroup(
            globalKeysOrdered,
            i18n.t('page.metadata.globalAttributes'),
          );
        }
      };

      // Title
      const title = document.createElement('h3');
      const displayPath = namePath.length > 1 ? namePath.slice(1) : namePath;
      const own = displayPath[displayPath.length - 1] || '';
      title.textContent = FULL_PATH_RENDERING
        ? displayPath.map(makeLabel).join(' / ')
        : makeLabel(own);
      title.style.margin = '12px';
      // Title will be appended into the top pane so that value editor and attributes share the same scrollable area.

      const isLeaf = !node.children || node.children.length === 0;
      const hasValue = node.value !== undefined && node.value !== null;

      // Layout containers for element metadata (used for all nodes)
      let leafTop: HTMLElement | null = null;
      let leafBottomLeft: HTMLElement | null = null;
      let leafBottomRight: HTMLElement | null = null;
      const leaf = document.createElement('div');
      leaf.className = 'meta-leaf';
      const topPane = document.createElement('div');
      topPane.className = 'meta-leaf-top';
      const splitter = document.createElement('div');
      splitter.className = 'meta-leaf-splitter';
      const bottom = document.createElement('div');
      bottom.className = 'meta-leaf-bottom';
      const bottomLeft = document.createElement('div');
      bottomLeft.className = 'meta-leaf-bottom-left';
      const bottomSplit = document.createElement('div');
      bottomSplit.className = 'meta-leaf-bottom-splitter';
      const bottomRight = document.createElement('div');
      bottomRight.className = 'meta-leaf-bottom-right';
      bottom.appendChild(bottomLeft);
      bottom.appendChild(bottomSplit);
      bottom.appendChild(bottomRight);
      leaf.appendChild(topPane);
      leaf.appendChild(splitter);
      leaf.appendChild(bottom);
      metaContent.appendChild(leaf);
      // Now that topPane exists, place the title at the top of it
      topPane.appendChild(title);
      leafTop = topPane;
      leafBottomLeft = bottomLeft;
      leafBottomRight = bottomRight;
      const leafKey = 'global';
      initLeafSplitter(leaf, splitter, leafKey);
      initLeafBottomSplitter(bottom, bottomSplit, leafKey);

      const controls = document.createElement('div');
      controls.style.margin = '0 12px 12px 12px';

      // Value editor (if this element has a text value)
      renderTopValueEditor(node, controls);

      // Attributes editor for the selected node
      if (node.attributes && typeof node.attributes === 'object') {
        renderTopAttributesGrid(node, controls);
      }

      // Enrich with DDI description, attributes, and examples (like picker)
      const elementMeta = getElementMeta(node.name);
      if (leafBottomLeft && leafBottomRight) {
        // Description (left)
        const descBody = document.createElement('div');
        descBody.className = 'meta-leaf-description';
        const descText = elementMeta && typeof (elementMeta as any).description === 'string'
          ? String((elementMeta as any).description)
          : '';
        descBody.textContent = descText || i18n.t('picker.noDescription', undefined, I18N_BASE);
        leafBottomLeft.appendChild(descBody);

        // Spec-style controls (right)
        // Content toggle
        const contentRow = document.createElement('label');
        contentRow.className = 'picker__checkbox picker__checkbox--inline';
        const contentCb = renderutils.makeCheckbox(hasValue);
        contentCb.setAttribute('aria-checked', hasValue ? 'true' : 'false');
        contentRow.appendChild(contentCb);
        const contentLabel = document.createElement('span');
        contentLabel.className = 'picker__checkbox-label';
        contentLabel.textContent = i18n.t('picker.contentToggleLabel', undefined, I18N_BASE);
        contentRow.appendChild(contentLabel);
        leafBottomRight.appendChild(contentRow);

        const applyContentToggle = () => {
          try {
            const pane = document.querySelector('.meta-leaf-bottom-right') as HTMLElement | null;
            if (pane) pendingMetaLeafScroll = pane.scrollTop;
          } catch {}
          const on = contentCb.getAttribute('aria-checked') === 'true';
          if (on) {
            if (node.value === undefined || node.value === null) node.value = '';
          } else if ('value' in node) {
            delete (node as any).value;
          }
          renderTopValueEditor(node, controls);
          syncCodebook();
        };
        contentCb.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const isOn = contentCb.getAttribute('aria-checked') === 'true';
          contentCb.setAttribute('aria-checked', isOn ? 'false' : 'true');
          applyContentToggle();
        });
        contentLabel.addEventListener('click', (e) => {
          e.preventDefault();
          contentCb.click();
        });

        const attrsSpecWrap = document.createElement('div');
        const allowedAttrs = allowedAttributesFor(node.name);
        let globalSpecs = (!node.name || normalizeName(node.name).toLowerCase() === 'codebook')
          ? []
          : getGlobalAttributeSpecs();
        if (globalSpecs.length && allowedAttrs.length) {
          const perElementNames = new Set(
            allowedAttrs.map((a) => normalizeAttrName(a.name)),
          );
          globalSpecs = globalSpecs.filter(
            (g) => !perElementNames.has(normalizeAttrName(g.name)),
          );
        }
        const existingAttrs = (node.attributes && typeof node.attributes === 'object')
          ? (node.attributes as Record<string, unknown>)
          : {};
        const renderAttrSpecGroup = (group: AttributeSpec[], groupLabelKey: string) => {
          if (!group.length) return;
          const groupTitle = document.createElement('div');
          groupTitle.className = 'meta-leaf-section-title';
          groupTitle.style.marginTop = '10px';
          groupTitle.textContent = i18n.t(groupLabelKey);
          attrsSpecWrap.appendChild(groupTitle);

          group.forEach((attr) => {
            const row = document.createElement('div');
            row.className = 'meta-leaf-attr-row';

            const label = document.createElement('label');
            label.className = 'picker__checkbox picker__checkbox--inline';
            const existingKey = findExistingAttrKey(existingAttrs, attr.name);
            const hasAttr = !!existingKey;
            const cb = renderutils.makeCheckbox(hasAttr);
            cb.setAttribute('aria-checked', hasAttr ? 'true' : 'false');
            label.appendChild(cb);
            const nameSpan = document.createElement('span');
            nameSpan.className = 'picker__checkbox-label meta-leaf-attr-name';
            nameSpan.textContent = displayAttr(attr.name);
            label.appendChild(nameSpan);
            row.appendChild(label);

            const applyAttrToggle = () => {
              try {
                const pane = document.querySelector('.meta-leaf-bottom-right') as HTMLElement | null;
                if (pane) pendingMetaLeafScroll = pane.scrollTop;
              } catch {}
              const on = cb.getAttribute('aria-checked') === 'true';
              const enablingRootXmlLang =
                on &&
                normalizeName(String(node.name || '')).toLowerCase() === 'codebook' &&
                normalizeAttrName(attr.name) === normalizeAttrName('xml:lang');
              if (enablingRootXmlLang && docHasXmlLangAttr()) {
                const msg = i18n.t('messages.monolang.switch') || 'This attribute will change the document to mono language. All elements will lose their language attribute.';
                const proceed = window.confirm(msg);
                if (!proceed) {
                  cb.setAttribute('aria-checked', 'false');
                  return;
                }
                clearDocXmlLangAttrs();
                try {
                  if (docLayoutInitialized && isDocTabActive()) {
                    ensureDocLayout?.();
                    renderDocMetaFn?.(docSelectedElementName || 'var');
                  }
                } catch {}
              }
              if (!node.attributes || typeof node.attributes !== 'object') node.attributes = {};
              const targetAttrs = node.attributes as Record<string, unknown>;
              if (on) {
                // When turning on, normalize to the spec name so future lookups are consistent
                const key = findExistingAttrKey(targetAttrs, attr.name) ?? attr.name;
                const defaultValue = resolveAttributeDefault(attr);
                if (!(key in targetAttrs)) {
                  targetAttrs[key] = defaultValue;
                } else if (!String(targetAttrs[key] ?? '').trim() && defaultValue) {
                  targetAttrs[key] = defaultValue;
                }
              } else {
                const key = findExistingAttrKey(targetAttrs, attr.name);
                if (key && key in targetAttrs) delete targetAttrs[key];
              }
              renderTopAttributesGrid(node, controls);
              syncCodebook();
            };
            cb.addEventListener('click', (ev) => {
              ev.stopPropagation();
              const isOn = cb.getAttribute('aria-checked') === 'true';
              cb.setAttribute('aria-checked', isOn ? 'false' : 'true');
              applyAttrToggle();
            });
            label.addEventListener('click', (e) => {
              e.preventDefault();
              cb.click();
            });

            if (attr.description) {
              const desc = document.createElement('div');
              desc.className = 'meta-leaf-attr-desc';
              desc.textContent = attr.description;
              row.appendChild(desc);
            }
            attrsSpecWrap.appendChild(row);
          });
        };

        // Element attributes first, then global attributes (for non-root elements)
        renderAttrSpecGroup(allowedAttrs, 'page.metadata.elementAttributes');
        if (globalSpecs.length) {
          renderAttrSpecGroup(globalSpecs, 'page.metadata.globalAttributes');
        }
        leafBottomRight.appendChild(attrsSpecWrap);

        // Examples
        const examplesTitle = document.createElement('div');
        examplesTitle.className = 'meta-leaf-section-title';
        examplesTitle.style.marginTop = '10px';
        examplesTitle.textContent = i18n.t('picker.scope.examples', undefined, I18N_BASE);
        leafBottomRight.appendChild(examplesTitle);
        const examples = elementMeta && Array.isArray((elementMeta as any).examples)
          ? (elementMeta as any).examples as string[]
          : [];
        if (!examples.length) {
          const none = document.createElement('div');
          none.className = 'meta-leaf-description';
          none.textContent = i18n.t('picker.noExamples', undefined, I18N_BASE);
          leafBottomRight.appendChild(none);
        } else {
          examples.forEach((ex) => {
            const pre = document.createElement('pre');
            pre.className = 'meta-leaf-spec-example';
            pre.textContent = prettyXmlExample(ex);
            leafBottomRight.appendChild(pre);
          });
        }
      }

      const baseName = normalizeName(String(node.name || ''));
      const repeatable = isRepeatable(baseName);

      const delBtn = document.createElement('button');
      delBtn.id = 'btnDeleteNode';
      const deleteSiblingLabel = i18n.t('toolbar.deleteSibling');
      delBtn.title = deleteSiblingLabel;
      delBtn.setAttribute('aria-label', deleteSiblingLabel);
      delBtn.textContent = '−';
      const isRootSelected = state.selectedId === 'root' || (state.selectedPath.length === 0);
      if (isRootSelected) delBtn.disabled = true;
      delBtn.addEventListener('click', () => {
        const inVariables = datasetSelectionKindGlobal === 'variable' && !!datasetSelectedVariableGlobal;
        if (inVariables && isDocTabActive()) {
          if (!docSelectedElementName) return;
          const normName = normalizeName(docSelectedElementName).toLowerCase();
          if (normName === 'var') return;
          const rootNode = getCurrentDocTreeRoot();
          deleteFromDocTreeByPath(rootNode, docSelectedPath);
          const docTreeArea = document.getElementById('docTreeArea') as HTMLElement | null;
          if (docTreeArea) renderDocTree(docTreeArea);
          docSelectedElementName = null;
          docSelectedPath = null;
          updateDocAddButtons();
          const topEl = document.getElementById('docMetaTop') as HTMLElement | null;
          const descEl = document.getElementById('docMetaDesc') as HTMLElement | null;
          const rightEl = document.getElementById('docMetaBottomRight') as HTMLElement | null;
          if (topEl) topEl.innerHTML = '';
          if (descEl) descEl.innerHTML = '';
          if (rightEl) rightEl.innerHTML = '';
          return;
        }
        if (isRootSelected) return;
        if (!parent || typeof index !== 'number') return;
        const snapshot = container ? treeUiState.get(container) : null;
        parent.children?.splice(index, 1);
        if (snapshot?.expanded) {
          const nextExpanded = new Set(snapshot.expanded);
          adjustExpandedAfterDeletion(nextExpanded, keyPath);
          treeUiState.set(container!, { ...snapshot, expanded: nextExpanded });
        }
        const treeData = normToTree(state.treeRoot as NormNode, state.elements, state.mode, 'root', []);
        const childCount = parent.children?.length ?? 0;
        let nextPath: number[];
        if (childCount === 0) {
          nextPath = keyPath.slice(0, -1);
        } else {
          const nextIdx = Math.min(index, childCount - 1);
          nextPath = keyPath.slice(0, -1).concat([nextIdx]);
        }
        state.selectedPath = nextPath;
        state.selectedId = buildIdFromPath(nextPath);
        mountAriaTree(container!, treeData, handleTreeSelect, state.selectedId || undefined, treeMountOptions());
        renderMetadata();
        // Sync updated tree to main
        try { coms.sendTo('main', 'updateCodebook', state.treeRoot); } catch {}
      });
      controlsSlot.appendChild(delBtn);

      const upBtn = document.createElement('button');
      upBtn.id = 'btnMoveUp';
      const moveUpLabel = i18n.t('toolbar.moveUp');
      upBtn.title = moveUpLabel;
      upBtn.setAttribute('aria-label', moveUpLabel);
      upBtn.textContent = '↑';
      const dnBtn = document.createElement('button');
      dnBtn.id = 'btnMoveDown';
      const moveDownLabel = i18n.t('toolbar.moveDown');
      dnBtn.title = moveDownLabel;
      dnBtn.setAttribute('aria-label', moveDownLabel);
      dnBtn.textContent = '↓';
      const order = siblingOrder(parent, baseName);
      const idxNow = order.indexOf(typeof index === 'number' ? index : -1);
      upBtn.disabled = !repeatable || idxNow <= 0;
      dnBtn.disabled = !repeatable || idxNow === -1 || idxNow >= order.length - 1;
      upBtn.addEventListener('click', () => {
        const inVariables = datasetSelectionKindGlobal === 'variable' && !!datasetSelectedVariableGlobal;
        if (inVariables && isDocTabActive()) {
          if (!docSelectedElementName) return;
          if (!docSelectedPath || !docSelectedPath.length) return;
          const base = normalizeName(docSelectedElementName);
          if (base.toLowerCase() === 'var') return;
          if (!isRepeatable(base)) return;
          const rootNode = getCurrentDocTreeRoot();
          const loc = getDocLocationByPath(rootNode, docSelectedPath);
          if (!loc || !loc.parent.children) return;
          const siblings = loc.parent.children;
          const normBase = base.toLowerCase();
          const positions: number[] = [];
          for (let i = 0; i < siblings.length; i += 1) {
            const nm = typeof siblings[i].name === 'string' ? siblings[i].name : '';
            if (nm && normalizeName(nm).toLowerCase() === normBase) positions.push(i);
          }
          const posIdx = positions.indexOf(loc.index);
          if (posIdx > 0) {
            const a = positions[posIdx - 1];
            const b = positions[posIdx];
            swapChildren(loc.parent as any, a, b);
            docSelectedPath = [...docSelectedPath.slice(0, -1), a];
            const docTreeArea = document.getElementById('docTreeArea') as HTMLElement | null;
            if (docTreeArea) renderDocTree(docTreeArea);
            updateDocAddButtons();
          }
          return;
        }
        const order = siblingOrder(parent, baseName); const i = order.indexOf(index);
        if (i > 0) { const a = order[i - 1], b = order[i]; swapChildren(parent, a, b);
          const treeData = normToTree(state.treeRoot as NormNode, state.elements, state.mode, 'root', []);
          const p = keyPath.slice(0, -1).concat([a]); state.selectedPath = p; state.selectedId = buildIdFromPath(p);
          mountAriaTree(container!, treeData, handleTreeSelect, state.selectedId || undefined, treeMountOptions()); renderMetadata(); }
      });
      dnBtn.addEventListener('click', () => {
        const inVariables = datasetSelectionKindGlobal === 'variable' && !!datasetSelectedVariableGlobal;
        if (inVariables && isDocTabActive()) {
          if (!docSelectedElementName) return;
          if (!docSelectedPath || !docSelectedPath.length) return;
          const base = normalizeName(docSelectedElementName);
          if (base.toLowerCase() === 'var') return;
          if (!isRepeatable(base)) return;
          const rootNode = getCurrentDocTreeRoot();
          const loc = getDocLocationByPath(rootNode, docSelectedPath);
          if (!loc || !loc.parent.children) return;
          const siblings = loc.parent.children;
          const normBase = base.toLowerCase();
          const positions: number[] = [];
          for (let i = 0; i < siblings.length; i += 1) {
            const nm = typeof siblings[i].name === 'string' ? siblings[i].name : '';
            if (nm && normalizeName(nm).toLowerCase() === normBase) positions.push(i);
          }
          const posIdx = positions.indexOf(loc.index);
          if (posIdx !== -1 && posIdx < positions.length - 1) {
            const a = positions[posIdx];
            const b = positions[posIdx + 1];
            swapChildren(loc.parent as any, a, b);
            docSelectedPath = [...docSelectedPath.slice(0, -1), b];
            const docTreeArea = document.getElementById('docTreeArea') as HTMLElement | null;
            if (docTreeArea) renderDocTree(docTreeArea);
            updateDocAddButtons();
          }
          return;
        }
        const order = siblingOrder(parent, baseName); const i = order.indexOf(index);
        if (i !== -1 && i < order.length - 1) { const a = order[i], b = order[i + 1]; swapChildren(parent, a, b);
          const treeData = normToTree(state.treeRoot as NormNode, state.elements, state.mode, 'root', []);
          const p = keyPath.slice(0, -1).concat([b]); state.selectedPath = p; state.selectedId = buildIdFromPath(p);
          mountAriaTree(container!, treeData, handleTreeSelect, state.selectedId || undefined, treeMountOptions()); renderMetadata(); }
      });
      controlsSlot.appendChild(upBtn); controlsSlot.appendChild(dnBtn);

      if (leafTop) {
        leafTop.appendChild(controls);
      } else {
        metaContent.appendChild(controls);
      }

      if (pendingMetaLeafScroll !== null) {
        window.requestAnimationFrame(() => {
          try {
            const pane = document.querySelector('.meta-leaf-bottom-right') as HTMLElement | null;
            if (pane) pane.scrollTop = pendingMetaLeafScroll!;
          } catch {}
        });
        pendingMetaLeafScroll = null;
      } else if (prevScroll && metaContent) {
        // Preserve general metadata scroll when possible
        window.requestAnimationFrame(() => {
          try { metaContent!.scrollTop = prevScroll; } catch {}
        });
      }

      return; // handled normalized path
    }
    // Legacy path fallback removed; normalized path handled above
  }

  function renderMetadata() {
    if (!metaArea || !metaContent || !controlsSlot) {
      cancelPendingMetadataRender();
      releaseMetadataCover();
      return;
    }
    if (!state.treeRoot || !state.selectedId) {
      cancelPendingMetadataRender();
      releaseMetadataCover();
      return;
    }

    cancelPendingMetadataRender();
    ensureMetadataCover();
    metadataRenderFrame = window.requestAnimationFrame(() => {
      metadataRenderFrame = null;
      try {
        renderMetadataImpl();
      } finally {
        releaseMetadataCover();
      }
    });
  }

  // Legacy key-path resolver removed; normalized model uses resolveNormPath

  // Legacy sibling helpers removed; normalized model uses siblingOrder/swapChildren + createNormElement

  // Legacy sibling helpers removed; normalized model uses siblingOrder/swapChildren
  refreshTreeLabelsForLocale = () => {
    try {
      rebuildElementTitles();
      rerenderTreeWithElements();
      if (docLayoutInitialized) {
        const docTreeRoot = document.getElementById('docTreeArea') as HTMLElement | null;
        if (docTreeRoot) renderDocTree(docTreeRoot);
      }
    } catch {}
  };
}

// Preserve expand/selection state across remounts
type DatasetTreeUiState = {
  indicatorExpanded: boolean;
  varsExpanded: boolean;
  selectedKind: 'editor' | 'variable' | null;
  selectedVariable: string | null;
  variableNames: string[] | null;
  variableMetadata: VariableMeta[] | null;
  bottomTab?: 'stats' | 'doc';
};

type VariableMeta = {
  name: string;
  label?: string;
  type?: string;
  width?: number | string | null;
  decimals?: number | string | null;
  measure?: string;
  possible_weight?: boolean;
};

// Persist variable metadata across tree remounts so we don't re-fetch
let cachedVariableNamesGlobal: string[] | null = null;
let cachedVariableMetadataGlobal: VariableMeta[] | null = null;
let datasetSelectionKindGlobal: 'editor' | 'variable' | null = null;
let datasetSelectedVariableGlobal: string | null = null;
let lastDatasetSelectedVariableGlobal: string | null = null;
let varsLoading = false;
let varsPrefetchPromise: Promise<void> | null = null;
let pendingMetaLeafScroll: number | null = null;
const metaLeafSplitState: { [id: string]: number } = {};
const metaLeafBottomSplitState: { [id: string]: number } = {};
let metaSplitSettingsLoaded = false;

const updateDocAddButtons = () => {
  const addElementBtn = document.getElementById('btnAddElement') as HTMLButtonElement | null;
  const addChildBtn = document.getElementById('btnAddChild') as HTMLButtonElement | null;
  const addSiblingBtn = document.getElementById('btnAddSibling') as HTMLButtonElement | null;
  const deleteBtn = document.getElementById('btnDeleteNode') as HTMLButtonElement | null;
  const moveUpBtn = document.getElementById('btnMoveUp') as HTMLButtonElement | null;
  const moveDownBtn = document.getElementById('btnMoveDown') as HTMLButtonElement | null;
  if (!addElementBtn || !addChildBtn || !addSiblingBtn) return;
  // Enable Documentation add buttons only when:
  // - the user is in the Variables view
  // - a specific variable is selected (i.e. user clicked a variable row)
  const hasVariableSelection = datasetSelectionKindGlobal === 'variable' && !!datasetSelectedVariableGlobal;
  const inVariables = hasVariableSelection;
  const docActive = isDocTabActive();
  if (!inVariables || !docActive) {
    addElementBtn.disabled = true;
    addChildBtn.disabled = true;
    addSiblingBtn.disabled = true;
    if (deleteBtn) deleteBtn.disabled = true;
    if (moveUpBtn) moveUpBtn.disabled = true;
    if (moveDownBtn) moveDownBtn.disabled = true;
    return;
  }
  // Documentation for variables – allow Element and Child
  addElementBtn.disabled = false;
  const hasSelection = !!docSelectedElementName;
  let base: string | null = null;
  let repeatable = false;
  let hasAllowedChildren = false;
  if (hasSelection) {
    base = normalizeName(docSelectedElementName as string);
    hasAllowedChildren = hasDocAllowedChildren(docSelectedElementName);
    // Sibling makes sense only for repeatable elements other than the local root "var"
    if (base.toLowerCase() !== 'var') {
      repeatable = isRepeatable(base);
    } else {
      repeatable = false;
    }
  } else {
    hasAllowedChildren = hasDocAllowedChildren('var');
  }
  addChildBtn.disabled = !hasAllowedChildren;
  addSiblingBtn.disabled = !repeatable;
  if (deleteBtn) {
    const isRootVar = !hasSelection || (!!base && base.toLowerCase() === 'var');
    deleteBtn.disabled = isRootVar;
  }
  if (moveUpBtn || moveDownBtn) {
    let canMoveUp = false;
    let canMoveDown = false;
    if (hasSelection && base && base.toLowerCase() !== 'var' && repeatable && docSelectedPath && docSelectedPath.length) {
      const rootNode = getCurrentDocTreeRoot();
      const loc = getDocLocationByPath(rootNode, docSelectedPath);
      if (loc && loc.parent.children) {
        const siblings = loc.parent.children;
        const normBase = base.toLowerCase();
        const positions: number[] = [];
        for (let i = 0; i < siblings.length; i += 1) {
          const nm = typeof siblings[i].name === 'string' ? siblings[i].name : '';
          if (nm && normalizeName(nm).toLowerCase() === normBase) positions.push(i);
        }
        const posIdx = positions.indexOf(loc.index);
        if (posIdx > 0) canMoveUp = true;
        if (posIdx !== -1 && posIdx < positions.length - 1) canMoveDown = true;
      }
    }
    if (moveUpBtn) moveUpBtn.disabled = !canMoveUp;
    if (moveDownBtn) moveDownBtn.disabled = !canMoveDown;
  }
};

const resetVariableCache = () => {
  cachedVariableNamesGlobal = null;
  cachedVariableMetadataGlobal = null;
  datasetSelectionKindGlobal = null;
  datasetSelectedVariableGlobal = null;
  lastDatasetSelectedVariableGlobal = null;
  varsLoading = false;
  varsPrefetchPromise = null;
};

type TreeUiSnapshot = {
  expanded: Set<string>;
  focusedId: string | null;
  selectedId: string | null;
  dataset?: DatasetTreeUiState;
};

const treeUiState = new WeakMap<HTMLElement, TreeUiSnapshot>();

// When a node is deleted, collapse its subtree and shift expanded ids of following siblings
const adjustExpandedAfterDeletion = (expanded: Set<string>, deletedPath: number[]) => {
  if (!expanded || !deletedPath.length) return;
  const toRemove: string[] = [];
  const toAdd: string[] = [];
  expanded.forEach((id) => {
    if (!id.startsWith('root')) return;
    const parts = id.split('.').slice(1).map((p) => Number(p));
    if (parts.some((n) => !Number.isInteger(n))) return;

    // Check if the path shares the same parent as the deleted node
    let sameParent = true;
    for (let i = 0; i < deletedPath.length - 1; i++) {
      if (parts[i] !== deletedPath[i]) { sameParent = false; break; }
    }
    if (!sameParent) return;

    const delIdx = deletedPath[deletedPath.length - 1];

    // If this id is inside the deleted subtree, drop it
    if (parts.length >= deletedPath.length && parts[deletedPath.length - 1] === delIdx) {
      toRemove.push(id);
      return;
    }

    // If this id is a sibling that was after the deleted node, shift its index
    if (parts.length >= deletedPath.length && parts[deletedPath.length - 1] > delIdx) {
      const newParts = [...parts];
      newParts[deletedPath.length - 1] -= 1;
      const newId = 'root' + newParts.map((n) => `.${n}`).join('');
      toRemove.push(id);
      toAdd.push(newId);
    }
  });

  toRemove.forEach((id) => expanded.delete(id));
  toAdd.forEach((id) => expanded.add(id));
};

function mountAriaTree(
  container: HTMLElement,
  data: TreeNode,
  onSelect?: (id: string, path: number[]) => void,
  initialSelectedId?: string,
  opts?: { datasetMissing?: boolean; onTreeSelectionCleared?: () => void }
) {
  container.innerHTML = '';
  const prev = treeUiState.get(container);
  const expanded = prev?.expanded ? new Set(prev.expanded) : new Set<string>([data.id]);
  let focusedId: string | null = initialSelectedId ?? prev?.focusedId ?? data.id;
  let selectedId: string | null = initialSelectedId ?? prev?.selectedId ?? null;
  const prevDataset = prev?.dataset;
  let dsChildrenExpanded = prevDataset?.indicatorExpanded ?? false;
  let varsExpanded = prevDataset?.varsExpanded ?? false;
  let datasetSelectionKind: 'editor' | 'variable' | null = prevDataset?.selectedKind ?? datasetSelectionKindGlobal ?? null;
  let datasetSelectedVariable: string | null = prevDataset?.selectedVariable ?? datasetSelectedVariableGlobal ?? null;
  let cachedVariableNames: string[] | null = prevDataset?.variableNames
    ? [...prevDataset.variableNames]
    : (cachedVariableNamesGlobal ? [...cachedVariableNamesGlobal] : null);
  let cachedVariableMetadata: VariableMeta[] | null = prevDataset?.variableMetadata
    ? [...prevDataset.variableMetadata]
    : (cachedVariableMetadataGlobal ? [...cachedVariableMetadataGlobal] : null);
  let bottomTab: 'stats' | 'doc' = prevDataset?.bottomTab ?? 'stats';

  const snapshotDatasetState = (): DatasetTreeUiState => ({
    indicatorExpanded: dsChildrenExpanded,
    varsExpanded,
    selectedKind: datasetSelectionKind,
    selectedVariable: datasetSelectedVariable,
    variableNames: cachedVariableNames,
    variableMetadata: cachedVariableMetadata,
    bottomTab,
  });

  const persistTreeState = () => {
    treeUiState.set(container, {
      expanded,
      focusedId,
      selectedId,
      dataset: snapshotDatasetState(),
    });
    datasetSelectionKindGlobal = datasetSelectionKind;
    datasetSelectedVariableGlobal = datasetSelectedVariable;
  };

  let firstRender = true;
  let clearDatasetSelectionDom: (() => void) | null = null;
  let clearTreeSelectionDom: (() => void) | null = null;

  const variableAreaEl = document.getElementById('variableArea') as HTMLElement | null;
  const variableColumns = [
    { key: 'rownum', label: '#', min: 25, default: 25 },
    { key: 'name', label: i18n.t('page.variables.name'), min: 90, default: 160 },
    { key: 'label', label: i18n.t('page.variables.label'), min: 120, default: 200 },
    { key: 'type', label: i18n.t('page.variables.type'), min: 70, default: 100 },
    { key: 'width', label: i18n.t('page.variables.width'), min: 60, default: 60 },
    { key: 'decimals', label: i18n.t('page.variables.decimals'), min: 60, default: 90 },
    { key: 'measure', label: i18n.t('page.variables.measure'), min: 90, default: 120 },
    { key: 'weight', label: i18n.t('page.variables.weight'), min: 60, default: 60 },
  ] as const;

  const columnWidthStorageKey = 'variableTableWidths';
  const loadColumnWidths = (): number[] => {
    try {
      const raw = localStorage.getItem(columnWidthStorageKey);
      if (!raw) throw new Error('no widths');
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) throw new Error('invalid widths');
      const numeric = parsed.map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : null));
      if (numeric.some((n) => n === null)) throw new Error('invalid width entry');
      if (numeric.length !== variableColumns.length) throw new Error('width length mismatch');
      return numeric as number[];
    } catch {
      return variableColumns.map((col) => col.default);
    }
  };
  let variableColumnWidths = loadColumnWidths();
  const persistColumnWidths = () => {
    try {
      localStorage.setItem(columnWidthStorageKey, JSON.stringify(variableColumnWidths));
    } catch {}
  };

  const normalizeVariableMetadata = (payload: unknown): VariableMeta[] => {
    const asBool = (val: unknown): boolean | undefined => {
      if (typeof val === 'boolean') return val;
      if (typeof val === 'number') return !Number.isNaN(val) && val !== 0;
      if (typeof val === 'string') {
        const t = val.trim().toLowerCase();
        if (t === 'true' || t === '1' || t === 'yes') return true;
        if (t === 'false' || t === '0' || t === 'no') return false;
      }
      return undefined;
    };

    if (Array.isArray(payload)) {
      return payload
        .map((entry) => {
          if (!entry || typeof entry !== 'object') return null;

          const obj = entry as Record<string, unknown>;
          const name = obj.name ?? (obj.Name as unknown);
          if (typeof name !== 'string') return null;

          const possibleWeight = asBool(obj.possible_weight ?? (obj as any).Possible_weight ?? (obj as any).possible_weight);
          return {
            name,
            label: typeof obj.label === 'string' ? obj.label : (typeof obj.Label === 'string' ? obj.Label : ''),
            type: typeof obj.type === 'string' ? obj.type : (typeof obj.Type === 'string' ? obj.Type : ''),
            width: obj.width ?? (obj.Width as unknown ?? null),
            decimals: obj.decimals ?? (obj.Decimals as unknown ?? null),
            measure: typeof obj.measure === 'string' ? obj.measure : (typeof obj.Measure === 'string' ? obj.Measure : ''),
            possible_weight: possibleWeight ?? true,
          } as VariableMeta;
        })
        .filter((v): v is VariableMeta => !!v && !!v.name);
    }
    if (payload && typeof payload === 'object') {
      const obj = payload as Record<string, unknown>;
      const names = Array.isArray(obj.name) ? obj.name : (Array.isArray((obj as any).Name) ? (obj as any).Name : []);
      if (Array.isArray(names) && names.length) {
        const getField = (key: string) => (Array.isArray((obj as any)[key]) ? (obj as any)[key] : []);
        const labels = getField('label').length ? getField('label') : getField('Label');
        const types = getField('type').length ? getField('type') : getField('Type');
        const widths = getField('width').length ? getField('width') : getField('Width');
        const decimals = getField('decimals').length ? getField('decimals') : getField('Decimals');
        const measures = getField('measure').length ? getField('measure') : getField('Measure');
        const possibleWeights = getField('possible_weight').length ? getField('possible_weight') : getField('Possible_weight');
        const len = names.length;
        const rows: VariableMeta[] = [];
        for (let i = 0; i < len; i += 1) {
          rows.push({
            name: String(names[i] ?? ''),
            label: labels[i] !== undefined ? String(labels[i]) : '',
            type: types[i] !== undefined ? String(types[i]) : '',
            width: widths[i] !== undefined ? widths[i] : null,
            decimals: decimals[i] !== undefined ? decimals[i] : null,
            measure: measures[i] !== undefined ? String(measures[i]) : '',
            possible_weight: possibleWeights[i] !== undefined ? (asBool(possibleWeights[i]) ?? true) : true,
          });
        }
        return rows.filter((r) => !!r.name);
      }
    }
    return [];
  };

  const updateVariableCache = (variables: VariableMeta[]) => {
    cachedVariableMetadata = variables;
    cachedVariableNames = variables.map((v) => v.name);
    cachedVariableMetadataGlobal = [...variables];
    cachedVariableNamesGlobal = [...cachedVariableNames];
  };

  const renderVariableTable = (vars: VariableMeta[]) => {
    if (!variableAreaEl) return;
    let varsOrder: VariableMeta[] = [...vars];
    variableAreaEl.innerHTML = '';
    variableAreaEl.classList.add('variables-table-area');
    const table = document.createElement('div');
    table.className = 'vars-table';
    table.style.setProperty('--vars-grid-template', variableColumnWidths.map((w) => `${w}px`).join(' '));

    const header = document.createElement('div');
    header.className = 'vars-table__header';
    variableColumns.forEach((col, idx) => {
      const cell = document.createElement('div');
      cell.className = 'vars-table__cell vars-table__cell--head';
      cell.dataset.column = col.key;
      cell.textContent = col.label;
      const resizer = document.createElement('span');
      resizer.className = 'vars-table__resizer';
      let startX = 0;
      let startWidth = 0;
      const onMouseMove = (event: MouseEvent) => {
        const delta = event.clientX - startX;
        const next = Math.max(col.min, Math.round(startWidth + delta));
        variableColumnWidths[idx] = next;
        table.style.setProperty('--vars-grid-template', variableColumnWidths.map((w) => `${w}px`).join(' '));
      };
      const onMouseUp = () => {
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
        persistColumnWidths();
      };
      resizer.addEventListener('mousedown', (event) => {
        event.preventDefault();
        startX = event.clientX;
        startWidth = variableColumnWidths[idx];
        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mouseup', onMouseUp);
      });
      cell.appendChild(resizer);
      header.appendChild(cell);
    });
    table.appendChild(header);

    const body = document.createElement('div');
    body.className = 'vars-table__body';

    if (!vars.length) {
      const empty = document.createElement('p');
      empty.className = 'vars-table__empty';
      empty.textContent = i18n.t('page.variables.none') || 'No variables available.';
      body.appendChild(empty);
    } else {
      let varsOrder = [...vars];
      const typeOptions: Array<{ value: string; label: string }> = [
        { value: 'string', label: i18n.t('page.variables.type.string') },
        { value: 'numeric', label: i18n.t('page.variables.type.numeric') },
        { value: 'date', label: i18n.t('page.variables.type.date') },
      ];
      const measureOptions: Array<{ value: string; label: string }> = [
        { value: 'nominal', label: i18n.t('page.variables.measure.nominal') },
        { value: 'ordinal', label: i18n.t('page.variables.measure.ordinal') },
        { value: 'interval', label: i18n.t('page.variables.measure.interval') },
        { value: 'ratio', label: i18n.t('page.variables.measure.ratio') },
      ];

      vars.forEach((v) => {
        const row = document.createElement('div');
        row.className = 'vars-table__row';
        row.setAttribute('role', 'row');
        row.tabIndex = 0;
        row.dataset.varName = v.name;
        if (datasetSelectionKind === 'variable' && datasetSelectedVariable === v.name) {
          row.classList.add('is-selected');
        }

        const makeInputCell = (key: string, value: string) => {
          const cell = document.createElement('div');
          cell.className = 'vars-table__cell vars-table__cell--input';
          cell.dataset.column = key;
          const input = document.createElement('input');
          input.type = 'text';
          input.value = value;
          input.className = 'vars-table__input';
          if (key === 'label') {
            input.title = value || '';
            input.addEventListener('input', () => {
              input.title = input.value || '';
            });
          }
          cell.appendChild(input);
          return cell;
        };

        const makeNumberCell = (key: string, value: string) => {
          const cell = document.createElement('div');
          cell.className = 'vars-table__cell vars-table__cell--input';
          cell.dataset.column = key;
          const input = document.createElement('input');
          input.type = 'number';
          input.type = 'text';
          input.value = value;
          input.className = 'vars-table__input vars-table__input--number';
          renderutils.setIntegers([input]);
          cell.appendChild(input);
          return cell;
        };

        const makeSelectCell = (
          key: string,
          value: string,
          options: Array<{ value: string; label: string }>
        ) => {
          const cell = document.createElement('div');
          cell.className = 'vars-table__cell vars-table__cell--input';
          cell.dataset.column = key;
          const select = document.createElement('select') as HTMLSelectElement;
          select.className = 'custom-select';
          select.classList.add('vars-table__select');
          if (key === 'measure') {
            const placeholder = document.createElement('option');
            placeholder.value = '';
            placeholder.textContent = '---';
            placeholder.selected = !value;
            select.appendChild(placeholder);
          }
          options.forEach((opt) => {
            const option = document.createElement('option');
            option.value = opt.value;
            option.textContent = opt.label;
            if (opt.value.toLowerCase() === (value || '').toLowerCase()) option.selected = true;
            select.appendChild(option);
          });
          cell.appendChild(select);
          const arrow = document.createElement('span');
          arrow.className = 'vars-select-arrow';
          arrow.textContent = '\u25BC';
          cell.appendChild(arrow);
          return cell;
        };

        const rowNumCell = document.createElement('div');
        rowNumCell.className = 'vars-table__cell vars-table__cell--rownum';
        rowNumCell.dataset.column = 'rownum';
        row.appendChild(rowNumCell);

        row.appendChild(makeInputCell('name', v.name ?? ''));
        row.appendChild(makeInputCell('label', v.label ?? ''));
        const typeCell = makeSelectCell('type', v.type ?? '', typeOptions);
        row.appendChild(typeCell);
        const widthCell = makeNumberCell('width', v.width !== undefined && v.width !== null ? String(v.width) : '');
        row.appendChild(widthCell);
        const decimalsCell = makeNumberCell('decimals', v.decimals !== undefined && v.decimals !== null ? String(v.decimals) : '');
        row.appendChild(decimalsCell);
        row.appendChild(makeSelectCell('measure', v.measure ?? '', measureOptions));

        const typeSelect = typeCell.querySelector('select') as HTMLSelectElement | null;
        const decimalsInput = decimalsCell.querySelector('input') as HTMLInputElement | null;
        const syncDecimalsDisabled = () => {
          if (!typeSelect || !decimalsInput) return;
          const t = (typeSelect.value || '').toLowerCase();
          const isString = t === 'string';
          decimalsInput.readOnly = isString;
          decimalsInput.classList.toggle('vars-table__input--readonly', isString);
        };
        syncDecimalsDisabled();
        if (typeSelect) {
          typeSelect.addEventListener('change', syncDecimalsDisabled);
        }

        const weightCell = document.createElement('div');
        weightCell.className = 'vars-table__cell vars-table__cell--weight';
        const weightCheckbox = renderutils.makeCheckbox(weightVariableName === v.name);
        const weightAllowed = v.possible_weight === true;
        if (!weightAllowed) {
          weightCell.classList.add('vars-table__cell--readonly');
        }
        weightCheckbox.classList.toggle('custom-checkbox--disabled', !weightAllowed);
        weightCheckbox.setAttribute('aria-disabled', weightAllowed ? 'false' : 'true');
        weightCheckbox.tabIndex = weightAllowed ? 0 : -1;
        const toggleWeight = () => {
          if (!weightAllowed) return;
          const next = weightCheckbox.getAttribute('aria-checked') === 'true';
          const newState = !next;
          weightCheckbox.setAttribute('aria-checked', newState ? 'true' : 'false');
          weightVariableName = newState ? v.name : (weightVariableName === v.name ? null : weightVariableName);
          if (statsState.currentVar) {
            void loadVariableDetails(statsState.currentVar, { statsOnly: true });
          }
        };
        weightCheckbox.addEventListener('click', (event) => {
          if (!weightAllowed) {
            // Let the row click handler treat this as a normal variable selection.
            return;
          }
          event.stopPropagation();
          toggleWeight();
        });
        weightCheckbox.addEventListener('keydown', (event) => {
          if (event.key === ' ' || event.key === 'Enter') {
            event.preventDefault();
            event.stopPropagation();
            toggleWeight();
          }
        });
        weightCell.appendChild(weightCheckbox);
        row.appendChild(weightCell);

        const selectRow = () => {
          if (datasetSelectionKind === 'variable' && datasetSelectedVariable === v.name) return;
          const allRows = body.querySelectorAll('.vars-table__row');
          allRows.forEach((r) => r.classList.remove('is-selected'));
          row.classList.add('is-selected');
          datasetSelectionKind = 'variable';
          datasetSelectedVariable = v.name;
          datasetSelectionKindGlobal = datasetSelectionKind;
          datasetSelectedVariableGlobal = datasetSelectedVariable;
          lastDatasetSelectedVariableGlobal = datasetSelectedVariable;
          persistTreeState();
          showDatasetView();
          void loadVariableDetails(v.name);
          if (ensureDocLayout && isDocTabActive()) {
            ensureDocLayout();
            coms.send('docVarChanged');
          }
          updateDocAddButtons();
        };

        // No special click handler needed for the Dec. cell:
        // clicks on a readonly input still bubble to the row and trigger selectRow().

        row.addEventListener('click', (event) => {
          const target = event.target as HTMLElement | null;
          if (weightAllowed && target && target.closest('.vars-table__cell--weight')) return;
          selectRow();
        });
        row.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            selectRow();
          }
        });

        body.appendChild(row);
      });
    }

    table.appendChild(body);
    variableAreaEl.appendChild(table);

    const updateRowNumbers = () => {
      const rows = Array.from(body.querySelectorAll<HTMLElement>('.vars-table__row'));
      rows.forEach((r, idx) => {
        const numCell = r.querySelector<HTMLElement>('.vars-table__cell--rownum');
        if (numCell) numCell.textContent = String(idx + 1);
      });
    };

    const syncOrderFromDom = () => {
      const orderedNames = Array.from(body.querySelectorAll<HTMLElement>('.vars-table__row'))
        .map((r) => r.dataset.varName)
        .filter((n): n is string => !!n);
      const metaByName = new Map<string, VariableMeta>(varsOrder.map((item: VariableMeta) => [item.name, item]));
      const reordered = orderedNames
        .map((name) => metaByName.get(name))
        .filter((meta): meta is VariableMeta => !!meta);
      if (reordered.length === varsOrder.length) {
        varsOrder = reordered;
        updateVariableCache(reordered);
        persistTreeState();
      }
      updateRowNumbers();
    };

    Sortable.create(body, {
      handle: '.vars-table__cell--rownum',
      draggable: '.vars-table__row',
      animation: 120,
      ghostClass: 'vars-table__row--ghost',
      chosenClass: 'vars-table__row--dragging',
      onEnd: () => syncOrderFromDom(),
    });
    updateRowNumbers();
  };

  const root = document.createElement('ul');
  root.className = 'tree';
  root.setAttribute('role', 'tree');
  container.appendChild(root);
  clearTreeSelectionDom = () => {
    selectedId = null;
    if (opts?.onTreeSelectionCleared) opts.onTreeSelectionCleared();
    try { container.querySelectorAll('.tree__item.is-selected').forEach((el) => el.classList.remove('is-selected')); } catch {}
    };
  let indicator: HTMLDivElement | null = null;
  const datasetMissing = !!opts?.datasetMissing;
  if (!datasetMissing) {
    indicator = document.createElement('div');
    indicator.className = 'tree-indicator';
    indicator.setAttribute('aria-label', 'Dataset indicator');
    const icon = document.createElement('img');
    icon.className = 'tree-indicator__icon';
    icon.src = '../assets/database.svg';
    icon.alt = '';
    icon.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.className = 'tree-indicator__label tree__label';
    label.setAttribute('data-i18n', 'page.main.dataset');
    label.textContent = i18n.t('page.main.dataset');
    indicator.appendChild(icon);
    indicator.appendChild(label);
    container.appendChild(indicator);
  }
  i18n.translateDocument(document, I18N_BASE);

  // Add extra bottom spacing so the tree and inline variables
  // don't feel cramped against the scroll edge
  try {
    const spacer = document.createElement('div');
    spacer.className = 'tree-bottom-spacer';
    container.appendChild(spacer);
  } catch {}

  // Allow switching to dataset view when indicator is clicked or activated via keyboard
  if (indicator) try {
    indicator.classList.add('is-clickable');
    indicator.tabIndex = 0;
    // Insert a disclosure arrow before the label for collapsible behavior
    const arrow = document.createElement('span');
    arrow.className = 'tree__disclosure';
    indicator.insertBefore(arrow, indicator.querySelector('.tree-indicator__label'));
    const childrenHost = document.createElement('ul');
    childrenHost.className = 'tree__group tree-ds-children';
    childrenHost.setAttribute('role', 'group');
    childrenHost.style.display = 'none';
    indicator.setAttribute('aria-expanded', 'false');
    indicator.insertAdjacentElement('afterend', childrenHost);

    const clearDatasetSelection = () => {
      datasetSelectionKind = null;
      datasetSelectedVariable = null;
      datasetSelectionKindGlobal = null;
      datasetSelectedVariableGlobal = null;
      try { childrenHost.querySelectorAll('.tree__item.is-selected').forEach((el) => el.classList.remove('is-selected')); } catch {}
      updateDocAddButtons();
    };
    clearDatasetSelectionDom = clearDatasetSelection;

    const applyChildrenExpandedState = () => {
      indicator?.classList.toggle('is-open', dsChildrenExpanded);
      indicator?.setAttribute('aria-expanded', dsChildrenExpanded ? 'true' : 'false');
      childrenHost.style.display = dsChildrenExpanded ? 'block' : 'none';
    };

    const setChildrenExpanded = (next: boolean, skipPersist = false) => {
      dsChildrenExpanded = next;
      applyChildrenExpandedState();
      if (!skipPersist) persistTreeState();
    };

    const toggleChildren = () => {
      setChildrenExpanded(!dsChildrenExpanded);
    };

    const editorItem = document.createElement('li');
    editorItem.className = 'tree__item';
    editorItem.setAttribute('role', 'treeitem');
    const editorRow = document.createElement('div'); editorRow.className = 'tree__row';
    const editorDisc = document.createElement('span'); editorDisc.className = 'tree__disclosure is-leaf';
    const editorLabel = document.createElement('span');
    editorLabel.className = 'tree__label';
    editorLabel.setAttribute('data-i18n', 'page.main.dataEditor');
    const editorLabelText = document.createElement('span');
    editorLabelText.className = 'tree__label-text';
    editorLabelText.textContent = i18n.t('page.main.dataEditor');
    editorLabel.appendChild(editorLabelText);
    editorRow.appendChild(editorDisc); editorRow.appendChild(editorLabel);
    editorItem.appendChild(editorRow);
    editorRow.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      clearDatasetSelection();
      if (clearTreeSelectionDom) clearTreeSelectionDom();
      datasetSelectionKind = 'editor';
      datasetSelectedVariable = null;
      datasetSelectionKindGlobal = datasetSelectionKind;
      datasetSelectedVariableGlobal = datasetSelectedVariable;
      editorItem.classList.add('is-selected');
      showDataEditorView();
      persistTreeState();
    });
    if (datasetSelectionKind === 'editor') editorItem.classList.add('is-selected');
    childrenHost.appendChild(editorItem);

    const varsItem = document.createElement('li');
    varsItem.className = 'tree__item';
    varsItem.setAttribute('role', 'treeitem');
    const varsRow = document.createElement('div'); varsRow.className = 'tree__row';
    const varsDisc = document.createElement('span'); varsDisc.className = 'tree__disclosure is-leaf';
    varsDisc.style.visibility = 'hidden';
    const varsLabel = document.createElement('span');
    varsLabel.className = 'tree__label';
    varsLabel.setAttribute('data-i18n', 'page.main.variables');
    const varsLabelText = document.createElement('span');
    varsLabelText.className = 'tree__label-text';
    varsLabelText.textContent = i18n.t('page.main.variables');
    varsLabel.appendChild(varsLabelText);
    varsRow.appendChild(varsDisc); varsRow.appendChild(varsLabel);
    varsItem.appendChild(varsRow);
    varsItem.setAttribute('aria-expanded', 'false');
    const varsHost = document.createElement('ul');
    varsHost.className = 'tree__group tree-ds-vars';
    varsHost.setAttribute('role', 'group');
    varsHost.style.display = 'none';
    varsItem.appendChild(varsHost);
    childrenHost.appendChild(varsItem);

    let varsLoaded = Array.isArray(cachedVariableMetadata);

    const applyVarsExpandedState = () => {
      varsItem.setAttribute('aria-expanded', varsExpanded ? 'true' : 'false');
      varsHost.style.display = varsExpanded ? 'block' : 'none';
    };

    const populateVarsHost = (variables: VariableMeta[]) => {
      varsHost.innerHTML = '';
      updateVariableCache(variables);
      renderVariableTable(variables);
    };
    if (cachedVariableMetadata) populateVarsHost(cachedVariableMetadata);

    const loadVariables = async (withCover: boolean): Promise<void> => {
      if (varsLoaded) return;
      if (varsPrefetchPromise) {
        if (withCover) {
          setDatasetLoading(true);
          try { await varsPrefetchPromise; } finally { setDatasetLoading(false); }
        } else {
          await varsPrefetchPromise;
        }
        return;
      }
      varsLoading = true;
      const runner = (async () => {
        if (withCover) setDatasetLoading(true);
        try {
          const metaPayload: unknown = await ipcRenderer.invoke('get-variable-metadata');
          let variables = normalizeVariableMetadata(metaPayload);
          if (!variables.length) {
            const names: unknown = await ipcRenderer.invoke('get-variable-names');
            const arr = Array.isArray(names) ? (names as string[]) : [];
            variables = arr.map((name) => ({ name: String(name) }));
          }
          varsLoaded = true;
          populateVarsHost(variables);
          persistTreeState();
        } catch {
          varsHost.textContent = '';
          renderLabelsArea(null, undefined, { error: true });
        } finally {
          if (withCover) setDatasetLoading(false);
          varsLoading = false;
          varsPrefetchPromise = null;
        }
      })();
      varsPrefetchPromise = runner;
      await runner;
    };

    const ensureVarsLoaded = async (): Promise<void> => {
      await loadVariables(true);
    };

    const setVarsExpanded = async (nextState: boolean, skipPersist = false) => {
      if (nextState) await ensureVarsLoaded();
      varsExpanded = nextState;
      applyVarsExpandedState();
      if (!skipPersist) persistTreeState();
    };

    const toggleVars = async () => {
      await setVarsExpanded(!varsExpanded);
    };

    indicator.addEventListener('click', (e) => {
      e.preventDefault();
      showDatasetView();
    });
    indicator.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        showDatasetView();
      }
    });

    arrow.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); toggleChildren(); });
    arrow.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); toggleChildren(); }
      if (e.key === 'ArrowRight' && !dsChildrenExpanded) { e.preventDefault(); e.stopPropagation(); toggleChildren(); }
      if (e.key === 'ArrowLeft' && dsChildrenExpanded) { e.preventDefault(); e.stopPropagation(); toggleChildren(); }
    });

    varsRow.addEventListener('click', async (e) => {
      e.preventDefault(); e.stopPropagation();
      clearDatasetSelection();
      if (clearTreeSelectionDom) clearTreeSelectionDom();
      datasetSelectionKind = 'variable';
      if (lastDatasetSelectedVariableGlobal) {
        datasetSelectedVariable = lastDatasetSelectedVariableGlobal;
        datasetSelectedVariableGlobal = lastDatasetSelectedVariableGlobal;
      } else {
        datasetSelectedVariable = null;
        datasetSelectedVariableGlobal = null;
      }
      datasetSelectionKindGlobal = datasetSelectionKind;
      varsItem.classList.add('is-selected');
      showDatasetView();
      await setVarsExpanded(true);
      if (datasetSelectionKind === 'variable' && datasetSelectedVariable) {
        const bodyEl = document.querySelector('.vars-table__body') as HTMLElement | null;
        if (bodyEl) {
          const rows = Array.from(bodyEl.querySelectorAll<HTMLElement>('.vars-table__row'));
          rows.forEach((r) => r.classList.remove('is-selected'));
          const rowMatch = rows.find((r) => r.dataset.varName === datasetSelectedVariable);
          if (rowMatch) rowMatch.classList.add('is-selected');
        }
      }
      persistTreeState();
      // Enable bottom segmented button once Variables is selected
      const statsBtn = document.getElementById('btnBottomStats') as HTMLButtonElement | null;
      const docBtn = document.getElementById('btnBottomDoc') as HTMLButtonElement | null;
      if (statsBtn) statsBtn.disabled = false;
      if (docBtn) docBtn.disabled = false;
      updateDocAddButtons();
      // Refresh documentation UI for the currently selected doc node so global attributes (e.g., xml:lang) reflect current state
      if (isDocTabActive() && ensureDocLayout) {
        ensureDocLayout();
        if (renderDocMetaFn) renderDocMetaFn(docSelectedElementName || 'var');
      }
    });

    // No disclosure arrow handling for Variables; expansion managed via row click.
    applyChildrenExpandedState();
    applyVarsExpandedState();
    if (varsExpanded) void setVarsExpanded(true, true);
    if (datasetSelectionKind === 'variable') {
      varsItem.classList.add('is-selected');
      const statsBtn = document.getElementById('btnBottomStats') as HTMLButtonElement | null;
      const docBtn = document.getElementById('btnBottomDoc') as HTMLButtonElement | null;
      if (statsBtn) statsBtn.disabled = false;
      if (docBtn) docBtn.disabled = false;
    }
    // Kick off background variable metadata load to avoid later cover flashes
    if (!varsLoaded && !varsPrefetchPromise) {
      void loadVariables(false);
    }
  } catch {}

  const renderNode = (node: TreeNode): HTMLElement => {
    const li = document.createElement('li');
    li.className = 'tree__item';
    li.setAttribute('role', 'treeitem');
    li.id = `tree-${node.id}`;
    const hasChildren = !!(node.children && node.children.length);
    if (hasChildren) {
      li.setAttribute('aria-expanded', expanded.has(node.id) ? 'true' : 'false');
    }

    // Roving tabindex
    li.tabIndex = (focusedId === node.id) ? 0 : -1;
    if (selectedId === node.id) li.classList.add('is-selected');

    const row = document.createElement('div');
    row.className = 'tree__row';
    const disclosure = document.createElement('span');
    disclosure.className = 'tree__disclosure' + (hasChildren ? '' : ' is-leaf');
    const label = document.createElement('span');
    label.className = 'tree__label';
    const labelText = document.createElement('span');
    labelText.className = 'tree__label-text';
    labelText.textContent = node.label;
    label.appendChild(labelText);
    if (node.repeatable) label.dataset.repeatable = 'true';
    row.appendChild(disclosure);
    row.appendChild(label);
    li.appendChild(row);

    // Mouse interactions
    // 1) Clicking the disclosure arrow only expands/collapses, no metadata change
    disclosure.addEventListener('click', (e) => {
      e.stopPropagation();
      if (hasChildren) { toggle(node.id); rerender(); }
    });

    // 2) Clicking the label selects the node and updates metadata, without toggling
    label.addEventListener('click', (e) => {
      e.stopPropagation();
      if (clearDatasetSelectionDom) clearDatasetSelectionDom();
      focusedId = node.id;
      selectedId = node.id;
      rerender();
      try { onSelect && onSelect(node.id, node.pathIdx); } catch {}
    });

    // Keyboard interactions
    li.addEventListener('keydown', (e) => {
      const visible = visibleNodes();
      const idx = visible.findIndex(n => n.id === node.id);
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        const next = visible[idx + 1];
        if (next) { focusedId = next.id; focusRow(next.id); }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const prev = visible[idx - 1];
        if (prev) { focusedId = prev.id; focusRow(prev.id); }
      } else if (e.key === 'ArrowRight') {
        if (hasChildren) {
          if (!expanded.has(node.id)) { toggle(node.id); rerender(); }
          else { // move to first child
            const first = node.children![0];
            focusedId = first.id; rerender();
          }
        }
      } else if (e.key === 'ArrowLeft') {
        if (hasChildren && expanded.has(node.id)) { toggle(node.id); rerender(); }
        else { // move to parent
          const parentId = parentOf(node.id);
          if (parentId) { focusedId = parentId; rerender(); }
        }
      } else if (e.key === 'Home') {
        e.preventDefault();
        const first = visible[0];
        if (first) { focusedId = first.id; rerender(); }
      } else if (e.key === 'End') {
        e.preventDefault();
        const last = visible[visible.length - 1];
        if (last) { focusedId = last.id; rerender(); }
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (clearDatasetSelectionDom) clearDatasetSelectionDom();
        selectedId = node.id;
        if (hasChildren) toggle(node.id);
        rerender();
        try { onSelect && onSelect(node.id, node.pathIdx); } catch {}
      }
    });

    if (hasChildren && expanded.has(node.id)) {
      const group = document.createElement('ul');
      group.className = 'tree__group';
      group.setAttribute('role', 'group');
      for (const child of node.children!) group.appendChild(renderNode(child));
      li.appendChild(group);
    }
    return li;
  };

  const parentOf = (id: string): string | null => {
    const idx = id.lastIndexOf('.');
    return idx > 0 ? id.slice(0, idx) : null;
  };

  const toggle = (id: string) => {
    if (expanded.has(id)) expanded.delete(id); else expanded.add(id);
  };

  const visibleNodes = (): TreeNode[] => {
    const out: TreeNode[] = [];
    const walk = (n: TreeNode) => {
      out.push(n);
      if (n.children && expanded.has(n.id)) n.children.forEach(walk);
    };
    walk(data);
    return out;
  };

  const focusRow = (id: string) => {
    const el = container.querySelector(`#tree-${CSS.escape(id)}`) as HTMLElement | null;
    if (!el) return;
    el.focus();
  };

  const rerender = () => {
    root.innerHTML = '';
    root.appendChild(renderNode(data));
    // Save UI state for this container so remounts can restore it
    persistTreeState();
    // Avoid initial focus ring, but keep focus on subsequent rerenders
    if (!firstRender) {
      // Restore focus to the newly rendered focused node
      setTimeout(() => focusRow(focusedId || data.id), 0);
    }
    firstRender = false;
  };

  rerender();

}
