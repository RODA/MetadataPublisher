/** Structured, scope-filtered logging that safely serializes diagnostic values. */

type LogLevel = 'debug' | 'info' | 'warn' | 'error';

type LogDetails = Record<string, unknown>;

type Logger = {
    debug: (message: string, details?: LogDetails) => void;
    info: (message: string, details?: LogDetails) => void;
    warn: (message: string, details?: LogDetails) => void;
    error: (message: string, details?: LogDetails) => void;
    isDebugEnabled: () => boolean;
};

const LEVEL_RANK: Record<LogLevel, number> = {
    debug: 10,
    info: 20,
    warn: 30,
    error: 40,
};

const getEnv = (name: string): string => {
    const maybeProcess = (globalThis as typeof globalThis & { process?: { env?: Record<string, string | undefined> } }).process;
    return maybeProcess?.env?.[name] ?? '';
};

const normalizeLevel = (value: string): LogLevel | null => {
    const lower = value.trim().toLowerCase();
    if (lower === 'debug' || lower === 'info' || lower === 'warn' || lower === 'error') return lower;
    return null;
};

const getConfiguredLevel = (): LogLevel => {
    return normalizeLevel(getEnv('MP_LOG_LEVEL')) ?? 'warn';
};

const getEnabledScopes = (): string[] => {
    const raw = getEnv('MP_LOG_SCOPES') || getEnv('MP_DEBUG_SCOPES');
    return raw
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
};

const matchesScope = (scope: string, pattern: string): boolean => {
    if (pattern === '*') return true;
    if (pattern.endsWith('*')) {
        return scope.startsWith(pattern.slice(0, -1));
    }
    return scope === pattern || scope.startsWith(`${pattern}:`);
};

const isScopeEnabled = (scope: string): boolean => {
    return getEnabledScopes().some((pattern) => matchesScope(scope, pattern));
};

const isEnabled = (scope: string, level: LogLevel): boolean => {
    if (isScopeEnabled(scope)) return true;
    return LEVEL_RANK[level] >= LEVEL_RANK[getConfiguredLevel()];
};

const serialize = (value: unknown): unknown => {
    if (value instanceof Error) {
        return {
            name: value.name,
            message: value.message,
            stack: value.stack,
        };
    }
    if (Array.isArray(value)) return value.map(serialize);
    if (value && typeof value === 'object') {
        const out: Record<string, unknown> = {};
        for (const [key, entry] of Object.entries(value)) {
            out[key] = serialize(entry);
        }
        return out;
    }
    return value;
};

const emit = (scope: string, level: LogLevel, message: string, details?: LogDetails): void => {
    if (!isEnabled(scope, level)) return;
    const record = {
        time: new Date().toISOString(),
        level,
        scope,
        message,
        ...(details ? { details: serialize(details) } : {}),
    };
    const line = JSON.stringify(record);
    try {
        if (level === 'error') {
            console.error(line);
        } else if (level === 'warn') {
            console.warn(line);
        } else {
            console.log(line);
        }
    } catch {
        // Logging must never crash the Electron main process. During smoke-test
        // shutdown the parent stdio pipe can disappear before late async cleanup
        // logs are emitted, which makes console.* throw EPIPE.
    }
};

export const createLogger = (scope: string): Logger => ({
    debug: (message, details) => emit(scope, 'debug', message, details),
    info: (message, details) => emit(scope, 'info', message, details),
    warn: (message, details) => emit(scope, 'warn', message, details),
    error: (message, details) => emit(scope, 'error', message, details),
    isDebugEnabled: () => isEnabled(scope, 'debug'),
});
