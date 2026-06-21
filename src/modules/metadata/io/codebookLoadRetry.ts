/** Retries one load after a reconnectable backend failure, without masking other errors. */

export const loadWithReconnectRetry = async <T>(opts: {
    loadOnce: () => Promise<T | null>;
    isLoaded?: (value: T | null) => boolean;
    shouldRetry?: (value: T | null) => boolean;
    reconnect: () => Promise<boolean>;
    onReconnect?: () => void;
    timingLog?: (label: string, details?: Record<string, unknown>) => void;
    now?: () => number;
}): Promise<T | null> => {
    const now = opts.now || (() => Date.now());
    const isLoaded = opts.isLoaded || ((value: T | null) => !!value);
    const shouldRetry = opts.shouldRetry || ((value: T | null) => !isLoaded(value));

    const firstStart = now();
    let loaded = await opts.loadOnce();
    opts.timingLog?.('loadCodebookFile:loadCodebook-call', { ms: now() - firstStart });

    if (isLoaded(loaded)) {
        return loaded;
    }

    if (!shouldRetry(loaded)) {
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
