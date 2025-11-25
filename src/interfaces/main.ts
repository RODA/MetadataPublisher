
export interface CommandArgs {
    command: string;
    variables: boolean;
}

export interface MountArgs {
    what: string;
    where: string;
}

export type CheckboxControl = {
    wrapper: HTMLElement;
    setChecked: (next: boolean) => void;
    setDisabled: (flag: boolean) => void;
    isChecked: () => boolean;
};