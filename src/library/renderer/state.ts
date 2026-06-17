import type * as DocMetaTypes from './docMeta.types';
import type * as DocTreeTypes from './docTree.types';

export const renderState = {
  docMetaContext: null as DocMetaTypes.DocMetaContext | null,
  docTreeContext: null as DocTreeTypes.DocTreeContext | null,
  docSelectedElementName: null as string | null,
  docSelectedPath: null as number[] | null,
  docRepeatableElements: undefined as Record<string, unknown> | undefined,
  docTreesByVariable: {} as Record<string, DocTreeTypes.DocTreeNode>,
  FULL_PATH_RENDERING: false,
  AVOID_DATA_DSCR: true,
};
