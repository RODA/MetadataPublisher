import {
  RenderDocMeta,
  AttributeSpec
} from './docMeta.types';
import { I18N_BASE } from './constants';
import { renderState } from './state';
import { normalizeName, prettyXmlExample } from './shared';
import * as utils from '../utils';

export const renderDocMeta: RenderDocMeta = (elementName) => {
  if (!renderState.docMetaContext) return;
  const {
    getElementMeta,
    i18n,
    getDatasetSelectionKind,
    getDatasetSelectedVariable,
    docMetaStateByVariable,
    allowedAttributesFor,
    getDocGlobalAttributeSpecs,
    normalizeAttrName,
    resolveAttributeDefault,
  } = renderState.docMetaContext;

  const topEl = document.getElementById('docMetaTop') as HTMLElement | null;
  const descEl = document.getElementById('docMetaDesc') as HTMLElement | null;
  const rightEl = document.getElementById('docMetaBottomRight') as HTMLElement | null;

  if (!topEl || !descEl || !rightEl) return;

  topEl.innerHTML = '';
  descEl.innerHTML = '';
  rightEl.innerHTML = '';

  const elementMeta = getElementMeta(elementName);
  const datasetSelectionKind = getDatasetSelectionKind();
  const datasetSelectedVariable = getDatasetSelectedVariable();
  const varKey = (datasetSelectionKind === 'variable' && datasetSelectedVariable)
    ? String(datasetSelectedVariable)
    : '__default__';
  const varBucket = (docMetaStateByVariable[varKey] ||= {});
  const pathKey = (renderState.docSelectedPath && renderState.docSelectedPath.length)
    ? renderState.docSelectedPath.join('/')
    : '';
  const metaKey = `${elementName}|${pathKey}`;
  const docState = varBucket[metaKey] || {
    hasContent: false,
    content: '',
    attrs: {},
  };

  const controls = document.createElement('div');
  controls.style.margin = '0 12px 12px 12px';
  topEl.appendChild(controls);

  // Container for value editor
  const valueHost = document.createElement('div');
  controls.appendChild(valueHost);
  // Container for attribute editors
  const attrHost = document.createElement('div');
  controls.appendChild(attrHost);

  let hasContent = docState.hasContent;
  const renderTopContent = () => {
    valueHost.innerHTML = '';
    if (!hasContent) return;

    const label = document.createElement('div');
    label.className = 'form-label';
    label.setAttribute('data-i18n', 'page.metadata.content');
    label.textContent = i18n.t('page.metadata.content');
    valueHost.appendChild(label);

    const input = document.createElement('textarea');
    input.rows = 1;
    input.className = 'form-control';
    input.style.marginBottom = '10px';
    input.value = docState.content || '';
    if (docState.contentHeight && docState.contentHeight > 0) {
      input.style.height = `${docState.contentHeight}px`;
    }
    const persistContent = () => {
      docState.content = input.value;
      varBucket[metaKey] = docState;
    };
    const persistHeight = () => {
      const h = input.offsetHeight;
      if (h && Number.isFinite(h)) {
        docState.contentHeight = h;
        varBucket[metaKey] = docState;
      }
    };
    input.addEventListener('change', () => {
      persistContent();
      persistHeight();
    });
    input.addEventListener('blur', () => {
      persistContent();
      persistHeight();
    });
    input.addEventListener('mouseup', () => {
      // user may have resized the textarea
      persistHeight();
    });
    valueHost.appendChild(input);
  };

  // Bottom-left: description (like meta-leaf-bottom-left)
  const descBody = document.createElement('div');
  descBody.className = 'meta-leaf-description';
  const descText = elementMeta && typeof (elementMeta as any).description === 'string'
    ? String((elementMeta as any).description)
    : '';
  descBody.textContent = descText || i18n.t('picker.noDescription', undefined, I18N_BASE);
  descEl.appendChild(descBody);

  // Bottom-right: attributes/specs (like meta-leaf-bottom-right)
  const perElementSpecs = allowedAttributesFor(elementName);
  // For documentation metadata, use doc-specific global attributes so
  // xml:lang is always available when desired.
  let globalSpecs = (!elementName || normalizeName(elementName).toLowerCase() === 'codebook')
    ? []
    : getDocGlobalAttributeSpecs();

  if (globalSpecs.length && perElementSpecs.length) {
    const perElementNames = new Set(
      perElementSpecs.map((s) => normalizeAttrName(s.name)),
    );
    globalSpecs = globalSpecs.filter(
      (g) => !perElementNames.has(normalizeAttrName(g.name)),
    );
  }

  const attrSpecMap = new Map<string, AttributeSpec>();
  const addSpecsToMap = (specs: AttributeSpec[]) => {
    specs.forEach((spec) => {
      const key = normalizeAttrName(spec.name);
      if (!attrSpecMap.has(key)) attrSpecMap.set(key, spec);
    });
  };
  addSpecsToMap(perElementSpecs);
  addSpecsToMap(globalSpecs);

  const attrFields = new Map<string, { label: HTMLElement; input: HTMLElement }>();

  const setAttrFieldVisible = (attrName: string, visible: boolean) => {
    const existing = attrFields.get(attrName);
    if (!visible) {
      if (existing) {
        existing.label.remove();
        existing.input.remove();
        attrFields.delete(attrName);
        delete docState.attrs[attrName];
        varBucket[metaKey] = docState;
      }
      return;
    }
    if (existing) return;
    const label = document.createElement('div');
    label.className = 'form-label';
    label.textContent = attrName;
    const saved = docState.attrs[attrName];
    const spec = attrSpecMap.get(normalizeAttrName(attrName));
    const values = spec?.values ? Array.from(new Set(spec.values.map((val) => String(val).trim()).filter(Boolean))) : [];
    if (values.length) {
      let currentValue = saved?.value ?? '';
      if (!currentValue) {
        const fallback = resolveAttributeDefault(spec);
        currentValue = fallback || values[0] || '';
        if (currentValue) {
          docState.attrs[attrName] = { enabled: true, value: currentValue };
          varBucket[metaKey] = docState;
        }
      }
      if (currentValue && !values.includes(currentValue)) values.unshift(currentValue);
      const select = document.createElement('select');
      select.className = 'form-control';
      select.style.marginBottom = '10px';
      values.forEach((val) => {
        const option = document.createElement('option');
        option.value = val;
        option.textContent = val;
        if (val === currentValue) option.selected = true;
        select.appendChild(option);
      });
      select.addEventListener('change', () => {
        docState.attrs[attrName] = {
          enabled: true,
          value: select.value,
        };
        varBucket[metaKey] = docState;
      });
      attrHost.appendChild(label);
      attrHost.appendChild(select);
      attrFields.set(attrName, { label, input: select });
      return;
    }
    const input = document.createElement('textarea') as HTMLTextAreaElement;
    input.rows = 1;
    input.className = 'form-control';
    input.style.marginBottom = '10px';
    if (saved && saved.value) input.value = saved.value;
    input.addEventListener('change', () => {
      docState.attrs[attrName] = {
        enabled: true,
        value: input.value,
      };
      varBucket[metaKey] = docState;
    });
    attrHost.appendChild(label);
    attrHost.appendChild(input);
    attrFields.set(attrName, { label, input });
  };

  const renderSpecGroup = (group: AttributeSpec[], labelKey: string) => {
    if (!group.length) return;
    const groupTitle = document.createElement('div');
    groupTitle.className = 'meta-leaf-section-title';
    groupTitle.style.marginTop = '10px';
    groupTitle.textContent = i18n.t(labelKey);
    rightEl.appendChild(groupTitle);

    group.forEach((attr) => {
      const row = document.createElement('div');
      row.className = 'meta-leaf-attr-row';

      const label = document.createElement('label');
      label.className = 'picker__checkbox picker__checkbox--inline';
      const saved = docState.attrs[attr.name];
      const initiallyOn = !!saved?.enabled;
      const cb = utils.makeCheckbox(initiallyOn);
      cb.classList.add('meta-leaf-attr-check');
      cb.setAttribute('aria-checked', initiallyOn ? 'true' : 'false');
      const nameEl = document.createElement('span');
      nameEl.className = 'meta-leaf-attr-name';
      nameEl.textContent = attr.name;
      label.appendChild(cb);
      label.appendChild(nameEl);
      const descElRow = document.createElement('div');
      descElRow.className = 'meta-leaf-attr-desc';
      descElRow.textContent = attr.description || '';

      const toggleAttr = () => {
        const isOn = cb.getAttribute('aria-checked') === 'true';
        const next = !isOn;
        cb.setAttribute('aria-checked', next ? 'true' : 'false');
        if (next) {
          const saved = docState.attrs[attr.name];
          const defaultValue = resolveAttributeDefault(attr);
          if (!saved) {
            docState.attrs[attr.name] = { enabled: true, value: defaultValue };
          } else {
            docState.attrs[attr.name].enabled = true;
            if (!docState.attrs[attr.name].value && defaultValue) {
              docState.attrs[attr.name].value = defaultValue;
            }
          }
          setAttrFieldVisible(attr.name, true);
        } else {
          setAttrFieldVisible(attr.name, false);
        }
        varBucket[metaKey] = docState;
      };
      cb.addEventListener('click', (ev) => {
        ev.stopPropagation();
        toggleAttr();
      });
      label.addEventListener('click', (ev) => {
        ev.preventDefault();
        toggleAttr();
      });

      row.appendChild(label);
      row.appendChild(descElRow);
      rightEl.appendChild(row);

      // Ensure attribute editor is visible on initial render if previously enabled
      if (initiallyOn) {
        setAttrFieldVisible(attr.name, true);
      }
    });
  };

  // Content toggle (like meta-leaf-bottom-right – drives top editor)
  const contentRow = document.createElement('label');
  contentRow.className = 'picker__checkbox picker__checkbox--inline';
  const contentCb = utils.makeCheckbox(hasContent);
  contentCb.setAttribute('aria-checked', hasContent ? 'true' : 'false');
  contentRow.appendChild(contentCb);
  const contentLabel = document.createElement('span');
  contentLabel.className = 'picker__checkbox-label';
  contentLabel.textContent = i18n.t('picker.contentToggleLabel', undefined, I18N_BASE);
  contentRow.appendChild(contentLabel);
  rightEl.appendChild(contentRow);

  const toggleContent = () => {
    const isOn = contentCb.getAttribute('aria-checked') === 'true';
    const next = !isOn;
    contentCb.setAttribute('aria-checked', next ? 'true' : 'false');
    hasContent = next;
    docState.hasContent = next;
    varBucket[metaKey] = docState;
    renderTopContent();
  };
  contentCb.addEventListener('click', (ev) => {
    ev.stopPropagation();
    toggleContent();
  });
  contentLabel.addEventListener('click', (ev) => {
    ev.preventDefault();
    toggleContent();
  });

  renderSpecGroup(perElementSpecs, 'page.metadata.elementAttributes');
  if (globalSpecs.length) {
    renderSpecGroup(globalSpecs, 'page.metadata.globalAttributes');
  }

  // Examples (mirror meta-leaf-bottom-right)
  const examplesTitle = document.createElement('div');
  examplesTitle.className = 'meta-leaf-section-title';
  examplesTitle.style.marginTop = '10px';
  examplesTitle.textContent = i18n.t('picker.scope.examples', undefined, I18N_BASE);
  rightEl.appendChild(examplesTitle);
  const examples = elementMeta && Array.isArray((elementMeta as any).examples)
    ? (elementMeta as any).examples as string[]
    : [];
  if (!examples.length) {
    const none = document.createElement('div');
    none.className = 'meta-leaf-description';
    none.textContent = i18n.t('picker.noExamples', undefined, I18N_BASE);
    rightEl.appendChild(none);
  } else {
    examples.forEach((ex) => {
      const pre = document.createElement('pre');
      pre.className = 'meta-leaf-spec-example';
      pre.textContent = prettyXmlExample(ex);
      rightEl.appendChild(pre);
    });
  }

  // Initial render (no content editor until toggled on)
  renderTopContent();
};
