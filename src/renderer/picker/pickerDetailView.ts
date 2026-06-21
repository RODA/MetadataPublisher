/** Renders picker element descriptions, attributes, and insertion controls. */

import {
    escapeHTML,
    normalizeAttrName,
    normalizeName,
    prettyXml,
} from './pickerHelpers';
import type { PickerAttribute, PickerElement } from './pickerTypes';

type PickerDetailLabels = {
    noAttributes: string;
    elementAttributes: string;
    globalAttributes: string;
    noExamples: string;
    description: string;
    examples: string;
    tabDetails: string;
    tabTree: string;
    noDescription: string;
    contentToggle: string;
};

type PickerDetailHtmlOptions = {
    entry: PickerElement;
    displayTitle: string;
    displayPath: string;
    globalAttributes: Record<string, any> | null;
    monolang: boolean;
    labels: PickerDetailLabels;
};

const renderAttrGroupHtml = (attrs: PickerAttribute[], heading: string): string => {
    if (!attrs.length) return '';
    const body = attrs.map((attr) =>
        `<label class="picker__attr">
          <span class="picker__attr-check" data-attr="${escapeHTML(attr.name)}"></span>
          <span class="picker__attr-name">${escapeHTML(attr.name)}</span><br>
          <span class="picker__attr-desc">${escapeHTML(attr.description || '')}</span>
        </label>`
    ).join('');
    return `
        <div class="picker__section-title">${escapeHTML(heading)}</div>
        <div class="picker__body">${body}</div>
      `;
};

const globalAttributeSpecs = (
    globalAttributes: Record<string, any> | null,
    perElementAttrs: PickerAttribute[],
    isRootCodeBook: boolean,
    monolang: boolean,
): PickerAttribute[] => {
    let specs = (!globalAttributes || isRootCodeBook)
        ? [] as PickerAttribute[]
        : Object.entries(globalAttributes as Record<string, any>).map(([name, value]) => {
            let description = '';
            if (value && typeof value === 'object' && 'description' in (value as any)) {
                const raw = (value as any).description;
                if (Array.isArray(raw)) {
                    description = raw.map((item: unknown) => (typeof item === 'string' ? item : String(item))).join(' ');
                } else if (typeof raw === 'string') {
                    description = raw;
                }
            }
            return { name, description } as PickerAttribute;
        });

    if (specs.length && perElementAttrs.length) {
        const perElementNames = new Set(
            perElementAttrs.map((attr) => normalizeAttrName(attr.name)),
        );
        specs = specs.filter(
            (attr) => !perElementNames.has(normalizeAttrName(attr.name)),
        );
    }

    if (monolang) {
        specs = specs.filter(
            (attr) => normalizeAttrName(attr.name) !== normalizeAttrName('xml:lang'),
        );
    }

    return specs;
};

export const buildPickerDetailHtml = (options: PickerDetailHtmlOptions): string => {
    const {
        entry,
        displayTitle,
        displayPath,
        labels,
        monolang,
        globalAttributes,
    } = options;
    const isRootCodeBook = typeof entry.name === 'string'
        && normalizeName(entry.name).toLowerCase() === 'codebook';
    const perElementAttrs = (entry.attributes || []) as PickerAttribute[];
    const globalSpecs = globalAttributeSpecs(globalAttributes, perElementAttrs, isRootCodeBook, monolang);

    let attrsHtml = '';
    attrsHtml += renderAttrGroupHtml(perElementAttrs, labels.elementAttributes);
    if (!isRootCodeBook) {
        attrsHtml += renderAttrGroupHtml(globalSpecs, labels.globalAttributes);
    }
    if (!attrsHtml.trim()) {
        attrsHtml = `<div class="picker__muted">${escapeHTML(labels.noAttributes)}</div>`;
    }

    const examples = (entry.examples || []).map((example) => {
        const formatted = prettyXml(example);
        return `<pre class="picker__example">${escapeHTML(formatted)}</pre>`;
    }).join('') || `<div class="picker__muted">${escapeHTML(labels.noExamples)}</div>`;

    return `
      <div class="picker__detail-header">
        <div>
          <div class="picker__detail-name">${escapeHTML(entry.name)}</div>
          <div class="picker__detail-title">${escapeHTML(displayTitle)}</div>
          <div class="picker__detail-path">${escapeHTML(displayPath)}</div>
        </div>
        <div class="picker__badges">
          ${entry.recommended ? '<span class="picker__badge picker__badge--ok">Recommended</span>' : ''}
          ${entry.deprecated ? '<span class="picker__badge picker__badge--warn">Deprecated</span>' : ''}
        </div>
      </div>
      <div class="picker__tabs">
        <button class="picker__tab picker__tab--active" data-tab="details" type="button">${escapeHTML(labels.tabDetails)}</button>
        <button class="picker__tab" data-tab="tree" type="button">${escapeHTML(labels.tabTree)}</button>
      </div>
      <div class="picker__tab-panel picker__tab-panel--details">
        <div class="picker__section">
          <label class="picker__checkbox">
            <span id="contentToggle" class="picker__attr-check"></span>
            <span class="picker__checkbox-label">${escapeHTML(labels.contentToggle)}</span>
          </label>
        </div>
        <div class="picker__section">
          <div class="picker__section-title">${escapeHTML(labels.description)}</div>
          <div class="picker__body">${escapeHTML(entry.description || labels.noDescription)}</div>
        </div>
        <div class="picker__section">
          ${attrsHtml}
        </div>
        <div class="picker__section">
          <div class="picker__section-title">${escapeHTML(labels.examples)}</div>
          <div class="picker__body">${examples}</div>
        </div>
      </div>
      <div class="picker__tab-panel picker__tab-panel--tree hidden">
        <div id="pickerTreePaths"></div>
      </div>
    `;
};
