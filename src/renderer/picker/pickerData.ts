import * as pickerBridge from './pickerBridge';
import type { PickerElement, PickerTreeLabelMode } from './pickerTypes';

type PickerInitialDataOptions = {
    signal?: AbortSignal;
    shouldRenderTree: () => boolean;
    renderTreeView: () => void;
    setGlobalAttributes: (attributes: Record<string, any>) => void;
    setRawElements: (elements: Record<string, any>) => void;
    setTreeLabelMode: (mode: PickerTreeLabelMode) => void;
    setDdiTreeRoot: (tree: any) => void;
    setAllElements: (elements: PickerElement[]) => void;
    setMonolang: (flag: boolean) => void;
};

const flattenTreeElements = (tree: any): PickerElement[] => {
    const flat: PickerElement[] = [];
    const visit = (node: any) => {
        if (!node || typeof node !== 'object') return;
        const name = typeof node.name === 'string' ? node.name : '';
        if (name) {
            const rawTitle = (node.meta && typeof node.meta === 'object')
                ? ((node.meta as any).title ?? (node.meta as any).Title)
                : undefined;
            const title = typeof rawTitle === 'string' ? rawTitle : undefined;
            flat.push({
                name,
                title,
                description: undefined,
                examples: undefined,
                attributes: undefined,
            });
        }
        const kids = Array.isArray(node.children) ? node.children : [];
        kids.forEach(visit);
    };
    visit(tree);
    return flat;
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
                options.setAllElements(flattenTreeElements(tree));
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
