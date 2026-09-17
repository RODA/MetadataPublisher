/** Renders searchable picker results with keyboard and pointer selection. */

import { escapeHTML } from './pickerHelpers';
import { isElementRepeatable } from '../../library/renderer/elementOccurrence';
import type { PickerElement, PickerTreeLabelMode } from './pickerTypes';

export const orderPickerResults = (list: PickerElement[], recommendedFirst: boolean): PickerElement[] => {
    if (!recommendedFirst) return list;
    return list
        .map((item, idx) => ({ item, idx }))
        .sort((a, b) => {
            const rec = Number(Boolean(b.item.recommended)) - Number(Boolean(a.item.recommended));
            if (rec !== 0) return rec;
            const scoreDiff = (b.item.score ?? 0) - (a.item.score ?? 0);
            if (scoreDiff !== 0) return scoreDiff;
            return a.idx - b.idx;
        })
        .map((entry) => entry.item);
};

export const buildPickerResultRowHtml = (
    item: PickerElement,
    rowTitle: string,
    rowPath: string,
): string => `
        <div class="picker__row-main">
          <div class="picker__row-name">${escapeHTML(item.name)}</div>
          <div class="picker__row-title">${escapeHTML(rowTitle)}</div>
          <div class="picker__row-path">${escapeHTML(rowPath)}</div>
        </div>
        <div class="picker__row-meta">
          ${item.recommended ? '<span class="picker__badge picker__badge--ok">Recommended</span>' : ''}
          ${item.deprecated ? '<span class="picker__badge picker__badge--warn">Deprecated</span>' : ''}
        </div>
      `;

export const renderTreeLabel = (
    label: HTMLElement,
    name: string,
    title: string,
    treeLabelMode: PickerTreeLabelMode,
    rawElements: Record<string, any> | null,
    parentName: string | null,
) => {
    const labelText = document.createElement('span');
    labelText.className = 'tree__label-text';
    const repeatableFlag = isElementRepeatable(rawElements, name, parentName);
    if (treeLabelMode === 'name') {
        labelText.textContent = name;
    } else if (treeLabelMode === 'title') {
        labelText.textContent = title || name;
    } else {
        labelText.textContent = title ? `${name}: ${title}` : name;
    }
    label.appendChild(labelText);
    if (repeatableFlag) label.dataset.repeatable = 'true';
};
