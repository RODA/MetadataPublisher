/** Decouples variable-list refresh requests from the tree implementation. */

export type RefreshVariableListHandler = (selectedName?: string) => Promise<void>;

let refreshVariableListHandler: RefreshVariableListHandler | null = null;

export const setRefreshVariableListHandler = (handler: RefreshVariableListHandler | null) => {
  refreshVariableListHandler = typeof handler === 'function' ? handler : null;
};

export const refreshVariableList = async (selectedName?: string) => {
  if (!refreshVariableListHandler) return false;
  await refreshVariableListHandler(selectedName);
  return true;
};
