/** Tooltip categories and initialization contracts. */

export type TooltipKind = 'field' | 'radio';

export type AddTooltip = (anchor: HTMLElement | null, message: string | null | undefined) => void;

export type ClearTooltip = (anchor: HTMLElement | null) => void;

export type AddHighlight = (target: HTMLElement | null, kind?: TooltipKind) => void;

export type ClearHighlight = (target: HTMLElement | null) => void;
