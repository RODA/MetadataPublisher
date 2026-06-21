/** Normalizes permissive external values to a tri-state boolean. */

export const normalizeOptionalBoolean = (value: unknown): boolean | undefined => {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') {
        if (value === 1) return true;
        if (value === 0) return false;
        return undefined;
    }
    if (typeof value === 'string') {
        const normalized = value.trim().toLowerCase();
        if (normalized === 'true' || normalized === '1' || normalized === 'yes') return true;
        if (normalized === 'false' || normalized === '0' || normalized === 'no') return false;
        return undefined;
    }
    if (Array.isArray(value)) {
        const flags = value
            .map((entry) => normalizeOptionalBoolean(entry))
            .filter((entry): entry is boolean => typeof entry === 'boolean');
        if (!flags.length) return undefined;
        return flags.some(Boolean);
    }
    return undefined;
};
