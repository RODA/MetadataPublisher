

export type Missing = (x: unknown) => boolean;
export type Exists = (x: unknown) => boolean;

export type GetKeys = <T extends object>(
    obj: T | null | undefined
) => Array<Extract<keyof T, string>>;

// --------------------
// Numbers
// --------------------
export type IsNumeric = (x: unknown) => boolean;
export type PossibleNumeric = (x: unknown) => boolean;
export type PossibleInteger = (x: unknown) => boolean;

export type AsNumeric = (x: unknown) => number;
export type AsInteger = (x: unknown) => number;

export type EnsureNumber = (x: unknown, fallback: number) => number;

// --------------------
// Booleans / missingness
// --------------------
export type IsTrue = (x: unknown) => boolean;
export type IsFalse = (x: unknown) => boolean;

// --------------------
// Strings / sets / misc
// --------------------
export type Capitalize = (str: string) => string;

export type IsElementOf = <T>(x: T, set: T[]) => boolean;
export type IsNotElementOf = <T>(x: T, set: T[]) => boolean;

export type IsValidColor = (value: string) => boolean;
export type IsIdentifier = (text: string) => boolean;

export type TextWidth = (text: string, fontSize: number, fontFamily?: string) => number;
export type EscapeForR = (text: string) => string;

export type ParseJSON = (text: string) => unknown;

// --------------------
// DOM
// --------------------
export type Checkbox = (isMissing: boolean) => HTMLDivElement;

