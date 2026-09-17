/** Renders and navigates the hierarchical DDI picker tree. */

import { normalizeName } from './pickerHelpers';
import { renderTreeLabel } from './pickerResultsView';
import type { PickerElement, PickerTreeLabelMode } from './pickerTypes';

type PickerTreeViewOptions = {
    root: any;
    childMode: boolean;
    docRootName: string | null;
    allowedNames: Set<string> | null;
    treeLabelMode: PickerTreeLabelMode;
    rawElements: Record<string, any> | null;
    selectedTreeItem: HTMLElement | null;
    selectedTreePath: string[] | null;
    localizedTitle: (name: string) => string;
    getElement: (name: string) => Promise<PickerElement | null>;
    getSelectedTreeItem: () => HTMLElement | null;
    setSelectedTreeItem: (item: HTMLElement | null) => void;
    clearSelectedRow: () => void;
    renderDetail: (entry: PickerElement | null, path?: string[] | null) => void;
};

const findNodeByName = (node: any, targetName: string): any | null => {
    if (!node || typeof node !== 'object') return null;
    const nm = typeof node.name === 'string' ? normalizeName(node.name) : '';
    if (nm && normalizeName(targetName) === nm) return node;
    const kids = Array.isArray(node.children) ? node.children : [];
    for (const kid of kids) {
        const found = findNodeByName(kid, targetName);
        if (found) return found;
    }
    return null;
};

export const clearPickerTreeSelection = (root: ParentNode) => {
    root.querySelectorAll<HTMLElement>('.tree__item.is-selected').forEach((item) => {
        item.classList.remove('is-selected');
        item.removeAttribute('aria-selected');
    });
};

export const renderPickerTreeView = (options: PickerTreeViewOptions): HTMLUListElement => {
    const rootUl = document.createElement('ul');
    rootUl.className = 'tree';
    rootUl.setAttribute('role', 'tree');

    const baseRoot = options.root;
    let treeRootForRender: any = baseRoot;
    if (options.childMode && options.docRootName && baseRoot) {
        const found = findNodeByName(baseRoot, options.docRootName);
        if (found) treeRootForRender = found;
    }

    const shouldFilterTree = !!(
        options.childMode &&
        options.docRootName &&
        options.allowedNames &&
        options.allowedNames.size
    );

    const isNameAllowed = (name: string): boolean => {
        if (!shouldFilterTree || !options.allowedNames || !options.allowedNames.size) return true;
        const normName = normalizeName(name);
        for (const candidate of options.allowedNames) {
            if (normalizeName(candidate) === normName) return true;
        }
        return false;
    };

    const hasAllowedInSubtree = (node: any): boolean => {
        if (!shouldFilterTree || !options.allowedNames || !options.allowedNames.size) return true;
        if (!node || typeof node !== 'object') return false;
        const nm = typeof node.name === 'string' ? node.name : '';
        if (nm && isNameAllowed(nm)) return true;
        const kids = Array.isArray(node.children) ? node.children : [];
        for (const kid of kids) {
            if (hasAllowedInSubtree(kid)) return true;
        }
        return false;
    };

    const buildNode = (
        node: any,
        pathSoFar: string[],
        parentName: string | null,
    ): HTMLLIElement | null => {
        if (!node || typeof node !== 'object') return null;
        const name = typeof node.name === 'string' ? node.name : '';
        if (!name) return null;
        if (!hasAllowedInSubtree(node)) return null;
        const currentPath = [...pathSoFar, name];
        const children = Array.isArray(node.children) ? node.children : [];
        const childLis: HTMLLIElement[] = [];
        children.forEach((childNode: any) => {
            const childLi = buildNode(childNode, currentPath, name);
            if (childLi) childLis.push(childLi);
        });
        const hasChildren = childLis.length > 0;

        const li = document.createElement('li');
        li.className = 'tree__item';
        li.setAttribute('role', 'treeitem');
        if (hasChildren) li.setAttribute('aria-expanded', 'false');
        if (options.selectedTreePath && currentPath.join(' / ') === options.selectedTreePath.join(' / ')) {
            li.classList.add('is-selected');
            li.setAttribute('aria-selected', 'true');
            options.setSelectedTreeItem(li);
        }

        const row = document.createElement('div');
        row.className = 'tree__row';
        const disc = document.createElement('span');
        disc.className = 'tree__disclosure' + (hasChildren ? '' : ' is-leaf');
        const label = document.createElement('span');
        label.className = 'tree__label';
        const title = options.localizedTitle(name);
        renderTreeLabel(label, name, title, options.treeLabelMode, options.rawElements, parentName);

        row.appendChild(disc);
        row.appendChild(label);
        li.appendChild(row);

        let group: HTMLUListElement | null = null;
        if (hasChildren) {
            group = document.createElement('ul');
            group.className = 'tree__group';
            group.setAttribute('role', 'group');
            const norm = normalizeName(name).toLowerCase();
            const collapseByDefault = norm === 'notes' || norm === 'txt' || norm === 'key';
            li.setAttribute('aria-expanded', collapseByDefault ? 'false' : 'true');
            group.style.display = collapseByDefault ? 'none' : 'block';
            childLis.forEach((childLi) => {
                group!.appendChild(childLi);
            });
            li.appendChild(group);
        }

        disc.addEventListener('click', (ev) => {
            ev.stopPropagation();
            if (!hasChildren || !group) return;
            const expanded = li.getAttribute('aria-expanded') === 'true';
            li.setAttribute('aria-expanded', expanded ? 'false' : 'true');
            group.style.display = expanded ? 'none' : 'block';
        });

        label.addEventListener('click', async (ev) => {
            ev.stopPropagation();
            if (shouldFilterTree && options.allowedNames && options.allowedNames.size && !isNameAllowed(name)) {
                return;
            }
            clearPickerTreeSelection(rootUl);
            options.clearSelectedRow();
            options.setSelectedTreeItem(li);
            li.classList.add('is-selected');
            li.setAttribute('aria-selected', 'true');

            const entry = await options.getElement(name);
            if (options.getSelectedTreeItem() !== li) return;
            options.renderDetail(entry || { name }, currentPath);
        });

        return li;
    };

    if (options.childMode && options.docRootName) {
        const li = buildNode(treeRootForRender, [], null);
        if (li) rootUl.appendChild(li);
    } else {
        const rootChildren: any[] = Array.isArray((treeRootForRender as any)?.children)
            ? (treeRootForRender as any).children as any[]
            : [];
        rootChildren.forEach((childNode) => {
            const rootName = typeof treeRootForRender?.name === 'string'
                ? treeRootForRender.name
                : null;
            const li = buildNode(childNode, [], rootName);
            if (li) rootUl.appendChild(li);
        });
    }

    return rootUl;
};
