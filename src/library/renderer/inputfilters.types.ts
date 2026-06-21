/** Callable contracts for input filtering helpers. */

export type SetInputFilter = (textbox: HTMLInputElement | null, inputFilter: (value: string) => boolean) => void;

export type SetIntegers = (items: string[] | HTMLInputElement[], prefix?: string) => void;

export type SetSignedIntegers = (items: string[] | HTMLInputElement[], prefix?: string) => void;

export type SetDouble = (items: string[] | HTMLInputElement[], prefix?: string) => void;

export type SetSignedDouble = (items: string[] | HTMLInputElement[], prefix?: string) => void;
