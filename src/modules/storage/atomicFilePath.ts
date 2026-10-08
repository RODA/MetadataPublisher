/** Names staging files without depending on a native process identity. */
export const createAtomicFileTempPath = (destination: string): string => {
    const suffix = globalThis.crypto?.randomUUID?.()
        ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const split = Math.max(destination.lastIndexOf('/'), destination.lastIndexOf('\\')) + 1;
    return `${destination.slice(0, split)}.${destination.slice(split)}.${suffix}.tmp`;
};
