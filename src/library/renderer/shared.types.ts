/** Common renderer control and value-reader contracts. */

export type CheckboxControl = {
  wrapper: HTMLElement;
  setChecked: (next: boolean) => void;
  setDisabled: (flag: boolean) => void;
  isChecked: () => boolean;
};

export type NumericRange = {
  min: number;
  max: number;
};

export type NormalizeName = (name: string) => string;

export type CreateOptionCheckbox = (
  parent: HTMLElement,
  labelText: string,
  checked: boolean,
  onChange: (next: boolean) => void,
  opts?: { disabled?: boolean }
) => CheckboxControl;

export type NormalizeStringList = (src: unknown) => string[];

export type NormalizeNumericRange = (src: unknown) => NumericRange | null;

export type NormalizeStatColumn = (src: unknown) => (string | null)[];

export type NormalizeSummaryValues = (src: unknown) => (string | null)[];

export type NormalizeOutputText = (src: unknown) => string | null;

export type IsValueWithinRange = (value: string, range: NumericRange | null) => boolean;

export type TypeIncludesCharacter = (typeInfo: unknown) => boolean;

export type PrettyXmlExample = (raw: string) => string;
