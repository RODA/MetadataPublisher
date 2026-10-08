/** Shared setting-value and failure policy over host-owned encoded storage. */

export type SettingsStore = {
    get: (key: string) => unknown;
    set: (key: string, value: unknown) => void;
};

type SettingsStorage = {
    read: (key: string) => string | null | undefined;
    write: (key: string, encoded: string | undefined) => void;
};

export const createSettingsStore = (storage: SettingsStorage): SettingsStore => ({
    get: (key) => {
        try {
            const encoded = storage.read(key);
            return encoded == null ? undefined : JSON.parse(encoded);
        } catch {
            return undefined;
        }
    },
    set: (key, value) => {
        // Serialize before touching storage. Failed writes must reach the caller;
        // undefined removes a setting instead of persisting invalid JSON.
        storage.write(key, JSON.stringify(value));
    },
});
