/** Loads and caches DDI tree, element, and global-attribute data for the picker. */

import * as pickerBridge from './pickerBridge';
import type { PickerTreeLabelMode } from './pickerTypes';

type PickerInitialDataOptions = {
    signal?: AbortSignal;
    shouldRenderTree: () => boolean;
    renderTreeView: () => void;
    setGlobalAttributes: (attributes: Record<string, any>) => void;
    setRawElements: (elements: Record<string, any>) => void;
    setTreeLabelMode: (mode: PickerTreeLabelMode) => void;
    setDdiTreeRoot: (tree: any) => void;
    setMonolang: (flag: boolean) => void;
};

export const loadPickerInitialData = (options: PickerInitialDataOptions) => {
    const isActive = () => !options.signal?.aborted;
    pickerBridge.getDdiGlobalAttributes().then((globals) => {
        if (!isActive()) return;
        if (globals && typeof globals === 'object') {
            options.setGlobalAttributes(globals as Record<string, any>);
        }
    }).catch(() => { /* noop */ });

    pickerBridge.getDdiElements().then((elements) => {
        if (!isActive()) return;
        if (elements && typeof elements === 'object') {
            options.setRawElements(elements as Record<string, any>);
        }
    }).catch(() => { /* noop */ });

    pickerBridge.getTreeLabelMode().then((mode) => {
        if (!isActive()) return;
        const next = String(mode);
        if (next === 'name' || next === 'title' || next === 'both') {
            options.setTreeLabelMode(next);
        }
    }).catch(() => { /* noop */ });

    pickerBridge.getDdiTree().then((tree) => {
        if (!isActive()) return;
        try {
            if (tree && typeof tree === 'object') {
                options.setDdiTreeRoot(tree);
                if (options.shouldRenderTree()) {
                    options.renderTreeView();
                }
            }
        } catch {}
    }).catch(() => { /* noop */ });

    pickerBridge.getMonolang().then((flag) => {
        if (!isActive()) return;
        options.setMonolang(flag === true);
    }).catch(() => { /* noop */ });

    return pickerBridge.onMonolangChanged((flag: unknown) => {
        if (!isActive()) return;
        options.setMonolang(flag === true);
    });
};
