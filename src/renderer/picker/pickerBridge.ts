/** Typed host bridge used by picker data, insertion, and lifecycle flows. */

import { invokeTypedMain, onMain, sendMain } from '../../transport/appClient';
import { IpcEvent, IpcInvoke, IpcSend } from '../../transport/ipcRoutes';
import type {
    PickerDocInsertPayload,
    PickerInsertElementResult,
    PickerSearchOptions,
    PickerSearchResult,
} from './pickerTypes';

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
