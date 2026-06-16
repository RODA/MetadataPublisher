import { invokeTypedMain, onMain, sendMain } from '../../transport/electron/rendererIpc';
import { IpcEvent, IpcInvoke, IpcSend } from '../../transport/ipcRoutes';

export type PickerSearchOptions = {
    maxResults?: number;
    includeDeprecated?: boolean;
    regex?: boolean;
    title?: boolean;
    description?: boolean;
    attributes?: boolean;
    examples?: boolean;
};

export type PickerSearchResult = any;
export type PickerInsertElementResult = { ok: boolean; reason?: string; error?: string };
export type PickerDocInsertPayload = {
    name: string;
    path: string[] | null;
    insertMode: string | null;
    parentIdxPath: number[] | null;
    includeContent: boolean;
    attrs: string[];
};

export const getFontScale = () => invokeTypedMain(IpcInvoke.fontScaleGet);

export const onFontScaleChanged = (listener: (value: unknown) => void) =>
    onMain(IpcEvent.fontScaleChanged, (_event, value: unknown) => listener(value));

export const searchDdiElements = (query: string, opts?: PickerSearchOptions): Promise<PickerSearchResult[]> =>
    invokeTypedMain(IpcInvoke.ddiSearchElements, query, opts);

export const getDdiElement = (name: string) =>
    invokeTypedMain(IpcInvoke.ddiGetElement, name);

export const insertDdiElement = (
    name: string,
    attributes?: string[],
    includeValue?: boolean,
    allowExisting?: boolean,
    explicitPath?: string[] | null,
): Promise<PickerInsertElementResult> =>
    invokeTypedMain(IpcInvoke.ddiInsertElement, name, attributes, includeValue, allowExisting, explicitPath);

export const getDdiGlobalAttributes = () =>
    invokeTypedMain(IpcInvoke.ddiGlobalAttributes);

export const getDdiElements = () =>
    invokeTypedMain(IpcInvoke.ddiElements);

export const getTreeLabelMode = () =>
    invokeTypedMain(IpcInvoke.getTreeLabelMode);

export const getDdiTree = () =>
    invokeTypedMain(IpcInvoke.ddiTree);

export const getMonolang = () =>
    invokeTypedMain(IpcInvoke.monolangGet);

export const onMonolangChanged = (listener: (value: unknown) => void) =>
    onMain(IpcEvent.monolangChanged, (_event, value: unknown) => listener(value));

export const sendDocInsertVarElement = (payload: PickerDocInsertPayload) =>
    sendMain(IpcSend.sendTo, 'all', 'docInsertVarElement', payload);

export const closePicker = () =>
    sendMain(IpcSend.sendTo, 'main', 'closePicker');

export const onLanguageChanged = (listener: (lang: unknown) => void) =>
    onMain(IpcEvent.i18nLanguageChanged, (_event, lang: unknown) => listener(lang));

export const onTreeLabelModeChanged = (listener: (mode: unknown) => void) =>
    onMain(IpcEvent.treeLabelModeChanged, (_event, mode: unknown) => listener(mode));

export const onPickerOptions = (listener: (payload: any) => void | Promise<void>) =>
    onMain(IpcEvent.pickerOptions, (_event, payload: any) => {
        void listener(payload);
    });
