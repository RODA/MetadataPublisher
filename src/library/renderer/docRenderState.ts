/** Preserves documentation navigation, scroll positions, and rerender epochs. */

export type DocScrollRestore = { top: number; desc: number; right: number; tree: number };

let pendingDocScrollRestore: DocScrollRestore | null = null;
let pendingMetaLeafScroll: number | null = null;
let lastDocVarKey: string | undefined;
let lastDocVarName: string | undefined;

export const getPendingDocScrollRestore = () => pendingDocScrollRestore;

export const setPendingDocScrollRestore = (value: DocScrollRestore | null) => {
  pendingDocScrollRestore = value;
};

export const captureDocScrollRestore = () => {
  try {
    const topEl = document.getElementById('docMetaTop') as HTMLElement | null;
    const descEl = document.getElementById('docMetaDesc') as HTMLElement | null;
    const rightEl = document.getElementById('docMetaBottomRight') as HTMLElement | null;
    const treeEl = document.getElementById('docTreeArea') as HTMLElement | null;
    pendingDocScrollRestore = {
      top: topEl?.scrollTop ?? 0,
      desc: descEl?.scrollTop ?? 0,
      right: rightEl?.scrollTop ?? 0,
      tree: treeEl?.scrollTop ?? 0,
    };
  } catch {
    pendingDocScrollRestore = null;
  }
};

export const clearPendingDocScrollRestore = () => {
  pendingDocScrollRestore = null;
};

export const restorePendingDocScroll = () => {
  const pending = pendingDocScrollRestore;
  if (!pending) return;
  const restore = () => {
    try {
      const topEl = document.getElementById('docMetaTop') as HTMLElement | null;
      const descEl = document.getElementById('docMetaDesc') as HTMLElement | null;
      const rightEl = document.getElementById('docMetaBottomRight') as HTMLElement | null;
      const treeEl = document.getElementById('docTreeArea') as HTMLElement | null;
      if (topEl) topEl.scrollTop = pending.top;
      if (descEl) descEl.scrollTop = pending.desc;
      if (rightEl) rightEl.scrollTop = pending.right;
      if (treeEl) treeEl.scrollTop = pending.tree;
    } catch {}
    pendingDocScrollRestore = null;
  };
  requestAnimationFrame(() => requestAnimationFrame(() => restore()));
};

export const getPendingMetaLeafScroll = () => pendingMetaLeafScroll;

export const setPendingMetaLeafScroll = (value: number | null) => {
  pendingMetaLeafScroll = value;
};

export const captureMetaLeafScroll = () => {
  try {
    const pane = document.querySelector('.meta-leaf-bottom-right') as HTMLElement | null;
    pendingMetaLeafScroll = pane ? pane.scrollTop : null;
  } catch {}
};

export const clearPendingMetaLeafScroll = () => {
  pendingMetaLeafScroll = null;
};

export const getLastDocVarName = () => lastDocVarName;

export const setLastDocVar = (key: string, name?: string) => {
  lastDocVarKey = key;
  lastDocVarName = name;
};

export const getLastDocVarKey = () => lastDocVarKey;
