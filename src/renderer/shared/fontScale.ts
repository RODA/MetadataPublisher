/** Applies persisted font scaling and follows host broadcasts in auxiliary renderers. */

type FontScaleBridge = {
    getFontScale: () => Promise<unknown>;
    onFontScaleChanged: (listener: (value: unknown) => void) => unknown;
};

const clampFontScale = (value: number): number => {
    const min = 0.7;
    const max = 1.4;
    const next = Number(value);
    if (!Number.isFinite(next)) return 1;
    return Math.min(max, Math.max(min, next));
};

const applyFontScale = (value: number) => {
    const next = clampFontScale(value);
    document.documentElement.style.setProperty('--font-scale', String(next));
};

export const initRendererFontScale = (bridge: FontScaleBridge) => {
    let active = true;
    bridge.getFontScale()
        .then((value) => { if (active) applyFontScale(typeof value === 'number' ? value : 1); })
        .catch(() => { if (active) applyFontScale(1); });

    const off = bridge.onFontScaleChanged((value) => {
        if (!active) return;
        applyFontScale(typeof value === 'number' ? value : Number(value));
    });
    return () => {
        active = false;
        if (typeof off === 'function') off();
    };
};
