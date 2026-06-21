/** Configures picker behavior for elements, attributes, and global-attribute modes. */

import { createLogger } from '../../library/logger';
import { normalizeAttr } from './pickerHelpers';
import type { PickerElement } from './pickerTypes';

const logger = createLogger('renderer:picker');

type PickerModeContext = {
    pickerRoot: HTMLElement | null;
    detailEl: HTMLElement;
    resultsEl: HTMLElement;
    loadEntriesByNames: (names: string[]) => Promise<PickerElement[]>;
    getElement: (name: string) => Promise<PickerElement | null>;
    renderResults: (entries: PickerElement[]) => void;
    renderDetail: (entry: PickerElement | null, path?: string[] | null) => void;
    renderTreeView: () => void;
    setSelectedRow: (row: HTMLElement | null, entry: PickerElement | null) => void;
    setAllowedNames: (names: Set<string> | null) => void;
    setDocRootName: (name: string | null) => void;
    setDocListOnly: (value: boolean) => void;
    setDocListEntries: (entries: PickerElement[] | null) => void;
    setDocInsertMode: (mode: string | null) => void;
    setDocParentIdxPath: (path: number[] | null) => void;
    setAttrMode: (value: boolean) => void;
    setChildMode: (value: boolean) => void;
    setAllowExisting: (value: boolean) => void;
    setAttrOrder: (order: string[]) => void;
    setChildParentPath: (path: string[] | null) => void;
    setSelectedAttributes: (attrs: Set<string>) => void;
    setSelectedAttributesNorm: (attrs: Set<string>) => void;
    setIncludeContent: (value: boolean) => void;
    isCurrent: () => boolean;
};

const stringArray = (value: unknown): string[] =>
    Array.isArray(value)
        ? value.filter((item): item is string => typeof item === 'string')
        : [];

const numberArray = (value: unknown): number[] | null =>
    Array.isArray(value)
        ? value.filter((item): item is number => Number.isInteger(item))
        : null;

const setModeClasses = (root: HTMLElement | null, mode: 'children' | 'doc' | 'attributes' | 'default') => {
    root?.classList.toggle('picker--child-mode', mode === 'children' || mode === 'doc');
    root?.classList.toggle('picker--doc-mode', mode === 'doc');
    root?.classList.toggle('picker--attr-mode', mode === 'attributes');
};

const resetSharedDocState = (context: PickerModeContext) => {
    context.setAllowedNames(null);
    context.setDocRootName(null);
    context.setDocListOnly(false);
    context.setDocListEntries(null);
    context.setDocInsertMode(null);
    context.setDocParentIdxPath(null);
};

export const applyPickerOptions = async (payload: any, context: PickerModeContext) => {
    const mode = payload?.mode;
    resetSharedDocState(context);

    if (mode === 'children') {
        context.setAttrMode(false);
        context.setChildMode(true);
        context.setAllowExisting(false);
        context.setAttrOrder([]);
        setModeClasses(context.pickerRoot, 'children');
        let childParentPath = Array.isArray(payload?.parentPath)
            ? stringArray(payload.parentPath)
            : null;
        if ((!childParentPath || childParentPath.length === 0) && typeof payload?.parent === 'string' && payload.parent) {
            childParentPath = [String(payload.parent)];
        }
        context.setChildParentPath(childParentPath);
        const entries = await context.loadEntriesByNames(stringArray(payload?.children));
        if (!context.isCurrent()) return;
        context.renderResults(entries);
        context.setIncludeContent(false);
        return;
    }

    if (mode === 'docChildren') {
        context.setAttrMode(false);
        context.setChildMode(true);
        context.setAllowExisting(false);
        context.setAttrOrder([]);
        setModeClasses(context.pickerRoot, 'doc');
        context.setChildParentPath(null);
        const names = stringArray(payload?.children);
        context.setAllowedNames(new Set(names));
        const rootName = typeof payload?.root === 'string' ? payload.root : 'var';
        context.setDocRootName(rootName);
        const docListOnly = Boolean(payload?.listOnly);
        context.setDocListOnly(docListOnly);
        context.setDocInsertMode(typeof payload?.docInsertMode === 'string' ? payload.docInsertMode : null);
        context.setDocParentIdxPath(numberArray(payload?.docParentIdxPath));
        context.setIncludeContent(false);
        if (docListOnly) {
            let entries: PickerElement[] = [];
            try {
                entries = await context.loadEntriesByNames(names);
            } catch {
                entries = [];
            }
            if (!context.isCurrent()) return;
            context.setDocListEntries(entries);
            context.renderResults(entries);
            context.renderDetail(null);
            return;
        }
        context.renderTreeView();
        return;
    }

    if (mode === 'attributes') {
        context.setAttrMode(true);
        context.setChildMode(false);
        context.setAllowExisting(true);
        context.setAttrOrder([]);
        setModeClasses(context.pickerRoot, 'attributes');
        const elementName = typeof payload?.element === 'string' ? payload.element : '';
        const available = Array.isArray(payload?.available)
            ? (payload.available as any[])
                .map((item: unknown) => {
                    if (typeof item === 'string') return { name: item, description: '' };
                    const obj = item as any;
                    const name = typeof obj?.name === 'string' ? obj.name : '';
                    const description = typeof obj?.description === 'string' ? obj.description : '';
                    return name ? { name, description } : null;
                })
                .filter((item): item is { name: string; description: string } => !!item)
            : [];
        context.setAttrOrder(available.map((attr) => attr.name));
        const selected = stringArray(payload?.selected);
        context.setSelectedAttributes(new Set(selected));
        context.setSelectedAttributesNorm(new Set(selected.map((name) => normalizeAttr(name))));
        const includeContent = Boolean(payload?.hasValue);
        context.setIncludeContent(includeContent);
        let baseMeta: PickerElement | null = null;
        if (elementName) {
            baseMeta = await context.getElement(elementName);
        }
        if (!context.isCurrent()) return;
        logger.debug('attributes mode payload', {
            elementName,
            includeContent,
            available,
            selected,
            payload,
        });
        const entry: PickerElement = {
            name: elementName || 'Attributes',
            title: baseMeta?.title || elementName || '',
            description: baseMeta?.description || '',
            examples: baseMeta?.examples || [],
            attributes: available.map((attr) => ({ name: attr.name, description: attr.description || '' })),
            recommended: false,
            deprecated: false,
            path: baseMeta?.path || [],
        };
        context.renderResults([entry]);
        context.setSelectedRow(context.resultsEl.firstElementChild as HTMLElement | null, entry);
        context.detailEl.querySelectorAll<HTMLElement>('.picker__attr-check[data-attr]').forEach((el) => {
            const attr = el.getAttribute('data-attr') || '';
            const isOn = selected.includes(attr);
            el.setAttribute('aria-checked', isOn ? 'true' : 'false');
            if (isOn) el.classList.add('is-checked'); else el.classList.remove('is-checked');
        });
        const toggle = context.detailEl.querySelector<HTMLElement>('#contentToggle');
        if (toggle) toggle.setAttribute('aria-checked', includeContent ? 'true' : 'false');
        return;
    }

    context.setAttrMode(false);
    context.setChildMode(false);
    context.setAllowExisting(false);
    context.setAttrOrder([]);
    context.setChildParentPath(null);
    setModeClasses(context.pickerRoot, 'default');
    context.setIncludeContent(false);
    context.renderTreeView();
    context.renderDetail(null);
};
