/** Decouples variable-list refresh requests from the tree implementation. */

export type RefreshVariableListOptions = {
  languageOnly?: boolean;
  refreshSelectedDetails?: boolean;
};

export type RefreshVariableListHandler = (
  selectedName?: string,
  options?: RefreshVariableListOptions,
) => Promise<void>;

let refreshVariableListHandler: RefreshVariableListHandler | null = null;

export const setRefreshVariableListHandler = (handler: RefreshVariableListHandler | null) => {
  refreshVariableListHandler = typeof handler === 'function' ? handler : null;
};

export const refreshVariableList = async (
  selectedName?: string,
  options?: RefreshVariableListOptions,
) => {
  if (!refreshVariableListHandler) return false;
  await refreshVariableListHandler(selectedName, options);
  return true;
};
