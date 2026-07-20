export const settings = {
    get(key: string): unknown {
        try {
            const raw = localStorage.getItem(`mp-setting:${key}`);
            if (raw === null) return undefined;
            return JSON.parse(raw);
        } catch {
            return undefined;
        }
    },
    set(key: string, value: unknown): void {
        try {
            localStorage.setItem(`mp-setting:${key}`, JSON.stringify(value));
        } catch {}
    },
};

export const getBackendMode = (): 'web' => {
    return 'web';
};

export default settings;
