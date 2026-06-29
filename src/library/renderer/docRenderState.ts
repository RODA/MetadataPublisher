/** Preserves documentation navigation, scroll positions, and rerender epochs. */

export type DocScrollRestore = { top: number; desc: number; right: number; tree: number };

let pendingDocScrollRestore: DocScrollRestore | null = null;
let pendingMetaLeafScroll: number | null = null;
let lastDocVarKey: string | undefined;
let lastDocVarName: string | undefined;

const scrollMemory = new Map<string, { top: number; left: number }>();
let isRestoringScroll = false;

if (typeof window !== 'undefined') {
  window.addEventListener('scroll', (event) => {
    // Ignore scroll events while restoration is pending or active.
    if (pendingDocScrollRestore !== null || isRestoringScroll) return;

    const target = event.target as HTMLElement;
    if (target && target.id) {
      const top = target.scrollTop;
      const left = target.scrollLeft;
      if (target.offsetHeight > 0) {
        scrollMemory.set(target.id, { top, left });
      }
    }
  }, true);
}

export const getPendingDocScrollRestore = () => pendingDocScrollRestore;

export const setPendingDocScrollRestore = (value: DocScrollRestore | null) => {
  pendingDocScrollRestore = value;
};

export const captureDocScrollRestore = () => {
  try {
    if (pendingDocScrollRestore) return;
    const ids = ['docMetaTop', 'docMetaDesc', 'docMetaBottomRight', 'docTreeArea', 'varsTableBody'];
    let treeVal = 0;
    let topVal = 0;
    let descVal = 0;
    let rightVal = 0;

    ids.forEach((id) => {
      const el = document.getElementById(id);
      if (el && el.offsetHeight > 0) {
        scrollMemory.set(id, { top: el.scrollTop, left: el.scrollLeft });
      }
      const saved = scrollMemory.get(id);
      if (saved) {
        if (id === 'docTreeArea') treeVal = saved.top;
        if (id === 'docMetaTop') topVal = saved.top;
        if (id === 'docMetaDesc') descVal = saved.top;
        if (id === 'docMetaBottomRight') rightVal = saved.top;
      }
    });

    pendingDocScrollRestore = {
      top: topVal,
      desc: descVal,
      right: rightVal,
      tree: treeVal
    };
  } catch {
    pendingDocScrollRestore = null;
  }
};

export const clearPendingDocScrollRestore = () => {
  pendingDocScrollRestore = null;
};

export const restorePendingDocScroll = () => {
  if (!pendingDocScrollRestore) return;

  const docTreeEl = document.getElementById('docTreeArea');
  const varsTableEl = document.getElementById('varsTableBody');
  const docTreeVisible = docTreeEl && docTreeEl.offsetHeight > 0;
  const varsTableVisible = varsTableEl && varsTableEl.offsetHeight > 0;
  if (!docTreeVisible && !varsTableVisible) {
    // Both are hidden, meaning we are in the Data Editor. Do not clear the pending restore.
    return;
  }

  isRestoringScroll = true;

  const restore = () => {
    let retries = 0;
    const maxRetries = 15;

    const attemptRestore = () => {
      try {
        let allRestored = true;
        scrollMemory.forEach((value, id) => {
          const el = document.getElementById(id);
          if (el && el.offsetHeight > 0) {
            el.scrollTop = value.top;
            el.scrollLeft = value.left;
            // If the element has not yet reached the target scroll position, retry.
            if (el.scrollTop < value.top) {
              allRestored = false;
            }
          }
        });

        if (!allRestored && retries < maxRetries) {
          retries += 1;
          requestAnimationFrame(attemptRestore);
          return;
        }
      } catch {}
      pendingDocScrollRestore = null;
      setTimeout(() => {
        isRestoringScroll = false;
      }, 200);
    };

    attemptRestore();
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
