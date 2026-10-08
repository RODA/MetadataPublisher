/** Coordinates document actions with renderer reads and edits on both hosts. */
let documentAction = false;
let rendererPaused = false;
const rendererRequests = new Set<Promise<unknown>>();

export const runDocumentAction = async <T>(action: () => Promise<T>): Promise<T> => {
    if (documentAction) throw new Error('Wait for the current document action to finish.');
    documentAction = true;
    try { return await action(); } finally { documentAction = false; }
};

export const runRendererRequest = async <T>(request: () => T | Promise<T>): Promise<T> => {
    if (rendererPaused) throw new Error('The document is being prepared. Try again when the current action finishes.');
    const running = Promise.resolve().then(request);
    rendererRequests.add(running);
    try { return await running; } finally { rendererRequests.delete(running); }
};

// Flush renderer edits before entering this region. Accepted requests finish
// before a checkpoint or export begins. Load/menu routes are action entry
// points and must not count themselves among the requests they need to drain.
export const pauseRendererRequests = async (): Promise<() => void> => {
    if (rendererPaused) throw new Error('A document preparation is already in progress.');
    rendererPaused = true;
    await Promise.allSettled([...rendererRequests]);
    let resumed = false;
    return () => { if (!resumed) { resumed = true; rendererPaused = false; } };
};
