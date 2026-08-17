/** Public barrel for the renderer library's stable entry points. */

export * from './constants';
export * from './controls/dmSelect';
export * from './dataset';
export * from './docLayout';
export * from './docMeta';
export * from './docTree';
export * from './labels';
export * from './shared';
export * from './splitters';
export * from './stats';
export * from './tree';

import { initDatasetSplitters, initSplitter } from './splitters';
import { initTree } from './tree';
import { refreshTreeLabelsForLocale } from './docLayout';
import { rerenderLabelsAreaContent } from './labels';
import { rerenderStatsAreaContent } from './stats';
import { initDataEditor } from './dataEditor';

export const renderer = {
  refreshTreeLabelsForLocale,
  rerenderStatsAreaContent,
  rerenderLabelsAreaContent,
  initSplitter,
  initTree,
  initDatasetSplitters,
  initDataEditor,
};
