import type * as DocMetaTypes from './docMeta.types';
import type * as DocTreeTypes from './docTree.types';
import type * as LabelsTypes from './labels.types';
import type * as StatsTypes from './stats.types';
import { FONT_SCALE_DEFAULT } from './constants';

export type MetaUiFieldState = { height?: number };
export type MetaUiState = { contentHeight?: number; attrs: Record<string, MetaUiFieldState> };

export const renderState = {
  docMetaContext: null as DocMetaTypes.DocMetaContext | null,
  docTreeContext: null as DocTreeTypes.DocTreeContext | null,
  docSelectedElementName: null as string | null,
  docSelectedPath: null as number[] | null,
  docRepeatableElements: undefined as Record<string, unknown> | undefined,
  metaLeafSplitState: {} as Record<string, number>,
  metaLeafBottomSplitState: {} as Record<string, number>,
  metaSplitSettingsLoaded: false,
  docTreesByVariable: {} as Record<string, DocTreeTypes.DocTreeNode>,
  fontScale: FONT_SCALE_DEFAULT,
  docLayoutInitialized: false,
  FULL_PATH_RENDERING: false,
  DEBUG_LABELS: false,
  AVOID_DATA_DSCR: true,
  labelsArea: null as HTMLElement | null,
  statsArea: null as HTMLElement | null,
  docArea: null as HTMLElement | null,
  metaArea: null as HTMLElement | null,
  metaContent: null as HTMLElement | null,
  setDatasetLoading: ((visible: boolean) => {}) as (visible: boolean) => void,
  refreshTreeLabelsForLocaleFn: null as (() => void) | null,
  weightVariableName: null as string | null,
  docMetaStateByVariable: {} as Record<string, Record<string, DocMetaTypes.DocMetaState>>,
  metaUiStateByPath: {} as Record<string, MetaUiState>,
  labelsState: {
    currentVar: null as string | null,
    categories: null as LabelsTypes.VariableCategories | null,
    lastOptions: undefined as { loading?: boolean; error?: boolean; statsAvailable?: boolean } | undefined,
  },
  statsOptions: {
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
  } as StatsTypes.StatsOptions,
  statsState: {
    currentVar: null,
    data: null,
    lastOpts: undefined,
  } as { currentVar: string | null; data: StatsTypes.VariableStatsDetails | null; lastOpts?: { loading?: boolean; error?: boolean } },
  variableDetailsNonce: 0,
  cachedVariableNamesGlobal: null as string[] | null,
  cachedVariableMetadataGlobal: null as any[] | null,
  datasetSelectionKindGlobal: null as 'editor' | 'variable' | null,
  datasetSelectedVariableGlobal: null as string | null,
  lastDatasetSelectedVariableGlobal: null as string | null,
  // True when the codebook has no embedded/connected dataset.
  // Used to relax "computed from dataset" read-only rules in Documentation.
  datasetMissingGlobal: false,
  varsLoading: false,
  varsPrefetchPromise: null as Promise<void> | null,
  pendingMetaLeafScroll: null as number | null,
  // When Documentation refreshes the current variable (e.g. after an edit),
  // preserve scroll positions across re-render so the UI doesn't jump to top.
  pendingDocScrollRestore: null as null | { top: number; desc: number; right: number; tree: number },
  enterCommitListenerInstalled: false,
  // When user presses Escape to cancel an edit, we blur without committing.
  // Handlers should skip commit while now < suppressCommitUntil.
  suppressCommitUntil: 0,
};
