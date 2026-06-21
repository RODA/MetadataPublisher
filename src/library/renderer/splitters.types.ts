/** Public initialization contracts for renderer splitters. */

export type InitSplitter = () => void;

export type InitDatasetSplitters = () => void;

export type InitDocSplitter = (container: HTMLElement, splitter: HTMLElement) => void;

export type EnsureMetaSplitSettings = () => void;

export type InitLeafSplitter = (container: HTMLElement, splitter: HTMLElement, key: string) => void;

export type InitLeafBottomSplitter = (container: HTMLElement, splitter: HTMLElement, key: string) => void;
