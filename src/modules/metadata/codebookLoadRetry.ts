export const loadWithReconnectRetry = async <T>(opts: {
    loadOnce: () => Promise<T | null>;
    reconnect: () => Promise<boolean>;
    onReconnect?: () => void;
    timingLog?: (label: string, details?: Record<string, unknown>) => void;
    now?: () => number;
}): Promise<T | null> => {
    const now = opts.now || (() => Date.now());

    const firstStart = now();
    let loaded = await opts.loadOnce();
    opts.timingLog?.('loadCodebookFile:loadCodebook-call', { ms: now() - firstStart });

    if (loaded) {
        return loaded;
    }

    opts.onReconnect?.();
    const reconnected = await opts.reconnect();

    if (!reconnected) {
        return null;
    }

    const retryStart = now();
    loaded = await opts.loadOnce();
    opts.timingLog?.('loadCodebookFile:retry-loadCodebook-call', { ms: now() - retryStart });

    return loaded;
};
