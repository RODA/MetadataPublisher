/** Initializes translated field and option tooltips with consistent interaction rules. */

import tippy, { type Instance, type Props } from 'tippy.js';
import * as Types from './tooltip.types';

// Minimal, generic error tooltip/highlight helpers suitable for any app.

const tips = new Map<HTMLElement, Instance>();

const createTip = (anchor: HTMLElement, text: string): Instance => {
    const props: Partial<Props> = {
        theme: 'light-red',
        placement: 'top-start',
        content: text,
        arrow: false,
        allowHTML: true,
        appendTo: () => document.body,
        offset: [0, 8],
        zIndex: 9999,
        interactive: false
    };

    const created = tippy(anchor, props);
    return Array.isArray(created) ? created[0] : created;
};

export const addTooltip: Types.AddTooltip = (anchor, message) => {
    const text = String(message ?? '');
    if (!anchor || !text) return;

    const existing = tips.get(anchor);
    if (!existing) {
        tips.set(anchor, createTip(anchor, text));
        return;
    }

    existing.setContent(text);
};

export const clearTooltip: Types.ClearTooltip = (anchor) => {
    if (!anchor) return;
    const existing = tips.get(anchor);
    if (!existing) return;

    try { existing.destroy(); } catch {}
    tips.delete(anchor);
};

export const addHighlight: Types.AddHighlight = (target, kind = 'field') => {
    if (!target) return;
    target.classList.add(kind === 'radio' ? 'error-in-radio' : 'error-in-field');
};

export const clearHighlight: Types.ClearHighlight = (target) => {
    if (!target) return;
    target.classList.remove('error-in-radio', 'error-in-field');
};

export default {
    addTooltip,
    clearTooltip,
    addHighlight,
    clearHighlight
};
