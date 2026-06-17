import type * as DocMetaTypes from './docMeta.types';
import type * as DocTreeTypes from './docTree.types';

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
  docLayoutInitialized: false,
  FULL_PATH_RENDERING: false,
  AVOID_DATA_DSCR: true,
  docArea: null as HTMLElement | null,
  metaArea: null as HTMLElement | null,
  metaContent: null as HTMLElement | null,
  setDatasetLoading: ((visible: boolean) => {}) as (visible: boolean) => void,
  refreshTreeLabelsForLocaleFn: null as (() => void) | null,
  docMetaStateByVariable: {} as Record<string, Record<string, DocMetaTypes.DocMetaState>>,
  metaUiStateByPath: {} as Record<string, MetaUiState>,
  pendingMetaLeafScroll: null as number | null,
  // When Documentation refreshes the current variable (e.g. after an edit),
  // preserve scroll positions across re-render so the UI doesn't jump to top.
  pendingDocScrollRestore: null as null | { top: number; desc: number; right: number; tree: number },
};
