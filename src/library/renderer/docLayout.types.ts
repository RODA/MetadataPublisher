/** DOM reference contracts for documentation layout and toolbar controls. */

export type ToolbarButtonRefs = {
  toolbar: HTMLElement | null;
  slot: HTMLElement | null;
  addElement: HTMLButtonElement | null;
  addChild: HTMLButtonElement | null;
  addSibling: HTMLButtonElement | null;
  deleteNode: HTMLButtonElement | null;
  ctrlButtons: HTMLButtonElement[];
};

export type RefreshTreeLabelsForLocale = () => void;

export type SetRefreshTreeLabelsForLocaleHandler = (handler: (() => void) | null) => void;

export type GetToolbarButtons = () => ToolbarButtonRefs;

export type RenderDocPlaceholder = () => void;

export type EnsureDocLayout = () => void;

export type IsDocLayoutInitialized = () => boolean;

export type ResetDocLayout = () => void;

export type GetFontScale = () => number;

export type ApplyFontScale = (val: number, opts?: { persist?: boolean }) => void;

export type LoadFontScale = () => void;
