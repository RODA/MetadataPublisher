import {
  RenderDocMeta,
  AttributeSpec,
  DocMetaState,
} from './docMeta.types';
import { I18N_BASE } from './constants';
import { renderState } from './state';
import { normalizeName, prettyXmlExample } from './shared';
import * as utils from '../utils';
import { ipcRenderer } from 'electron';
import { applyVariableDocCommand } from './codebookCommands';
import { docIdxPathToRelXpath, formatDocTreeNodeLabel, getCurrentDocTreeRoot, getDocLocationByPath } from './docTree';
import { coms } from '../../modules/coms';
import { renderLabelsArea } from './labels';
import { extractVariableCategoriesFromVarXml } from './varXml';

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

  const normElementName = normalizeName(elementName || '').toLowerCase();
  const rootForSelection = getCurrentDocTreeRoot();
  const locForSelection = getDocLocationByPath(rootForSelection, renderState.docSelectedPath);
  const parentNormElementName = normalizeName(locForSelection?.parent?.name || '').toLowerCase();
  // Some elements are computed from the dataset: their text content is read-only,
  // but their attributes (e.g. global ID) can still be edited.
  const hasDataset = !renderState.datasetMissingGlobal;
  const isValrngRange = normElementName === 'range' && parentNormElementName === 'valrng';
  const isElementFullyReadOnly = hasDataset && (normElementName === 'sumstat' || isValrngRange);
  const isComputedContentReadOnly = hasDataset && (normElementName === 'catstat' || isElementFullyReadOnly);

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
  const isVarRoot = normalizeName(elementName || '').toLowerCase() === 'var' && !pathKey;
  const isPrepreparedVarDocContentElement = (() => {
    // Variable documentation placeholders under <var> should default to editable content.
    // This is a UI default only; XML nodes are materialized on first meaningful edit.
    if (!pathKey) return false;
    switch (normElementName) {
      case 'preqtxt':
      case 'qstnlit':
      case 'postqtxt':
      case 'ivuinstr':
      case 'txt':
      case 'concept':
        return true;
      default:
        return false;
    }
  })();
  const metaKey = `${elementName}|${pathKey}`;
  const existingState = varBucket[metaKey];
  const fallbackFromXml = (() => {
    const loc = getDocLocationByPath(getCurrentDocTreeRoot(), renderState.docSelectedPath);
    const node: any = loc?.node;
    const text = node?.mp?.text !== undefined ? String(node.mp.text) : '';
    const attrValues = (node?.mp?.attrValues && typeof node.mp.attrValues === 'object') ? (node.mp.attrValues as Record<string, string>) : {};
    const attrFlags = (node?.mp?.attrs && typeof node.mp.attrs === 'object') ? (node.mp.attrs as Record<string, boolean>) : {};
    const attrs: any = {};
    Object.entries(attrValues).forEach(([k, v]) => {
      const key = String(k || '').trim();
      if (!key) return;
      attrs[key] = { enabled: true, value: String(v ?? '') };
    });
    // Fallback: some in-memory nodes may only carry attribute presence flags (mp.attrs)
    // without explicit values in mp.attrValues. Still render those inputs in DocMetaTop.
    Object.entries(attrFlags).forEach(([k, on]) => {
      const key = String(k || '').trim();
      if (!key || !on) return;
      if (!attrs[key]) attrs[key] = { enabled: true, value: '' };
    });
    const hasContent = node?.mp?.content === true && (text !== undefined);
    return { hasContent, content: text ?? '', attrs };
  })();
  // Keep the editor state in sync with the currently-rendered XML tree.
  // The doc tree is rebuilt from XML on `docVarChanged` (e.g. labels-area edits),
  // so if we keep stale cached content here, the UI will lag until a re-select.
  const docState: DocMetaState = (() => {
    if (existingState) {
      const preservedHeight = existingState.contentHeight;
      // Keep UI "editable content" toggles/drafts when the XML doesn't yet have a text node.
      // If XML has content, it wins.
      existingState.hasContent = Boolean(fallbackFromXml.hasContent || existingState.hasContent || isPrepreparedVarDocContentElement);
      if (fallbackFromXml.hasContent) {
        existingState.content = fallbackFromXml.content;
      }
      // Attributes are authoritative from the XML snapshot.
      existingState.attrs = fallbackFromXml.attrs;
      if (preservedHeight !== undefined) existingState.contentHeight = preservedHeight;
      return existingState;
    }
    const next: DocMetaState = {
      hasContent: Boolean(fallbackFromXml.hasContent || isPrepreparedVarDocContentElement),
      content: fallbackFromXml.content,
      contentHeight: undefined,
      attrs: fallbackFromXml.attrs,
    };
    varBucket[metaKey] = next;
    return next;
  })();

  const findSavedAttr = (attrName: string): { key: string; state: { enabled: boolean; value: string } } | null => {
    const direct = docState.attrs[attrName];
    if (direct) return { key: attrName, state: direct };
    const want = normalizeAttrName(attrName);
    for (const [k, v] of Object.entries(docState.attrs || {})) {
      if (normalizeAttrName(k) === want) return { key: k, state: v as any };
    }
    return null;
  };

  // Ensure we have a docTree node selected; docMeta edits apply to that node.
  // Root 'var' is treated as materialized for routing; other nodes materialize
  // on first meaningful content.

  let uiTimer: any = null;
  const persistUiState = (delayMs = 700) => {
    if (datasetSelectionKind !== 'variable' || !datasetSelectedVariable) return;
    if (uiTimer) clearTimeout(uiTimer);
    uiTimer = setTimeout(() => {
      try {
        const varName = String(datasetSelectedVariable);
        const selectedPath = renderState.docSelectedPath ? [...renderState.docSelectedPath] : null;
        const selectedName = renderState.docSelectedElementName || null;
        // Persist only UI helper state for Documentation.
        void ipcRenderer.invoke('update-variable-doc-state', varName, { selectedPath, selectedName });
      } catch {}
    }, delayMs);
  };

  const applyCmd = async (cmd: any) => {
    if (datasetSelectionKind !== 'variable' || !datasetSelectedVariable) return;
    try {
      const varName = String(datasetSelectedVariable);
      const res = await applyVariableDocCommand(varName, cmd);
      if (!res || typeof res !== 'object' || (res as any).ok !== true) {
        const msg = (res as any)?.error || (res as any)?.reason || 'apply failed';
        try { coms.sendTo('main', 'showMessageBox', 'error', 'Update Failed', String(msg)); } catch {}
        return res;
      }
      if (res?.ok) {
        const op = String(cmd?.op ?? cmd?.fn ?? '').trim();
        const xpath = typeof cmd?.xpath === 'string' ? cmd.xpath : (typeof cmd?.path === 'string' ? cmd.path : '');
        const normXpath = String(xpath || '').trim().toLowerCase();
        const isVarLabel =
          normXpath === 'var/labl' ||
          /^var\/labl\[\d+\]$/.test(normXpath);
        const touchesCategories =
          /\/catgry(\[|\/|$)/.test(normXpath) ||
          /\/catvalu(\[|\/|$)/.test(normXpath) ||
          /\/invalrng(\[|\/|$)/.test(normXpath) ||
          /\/valrng(\[|\/|$)/.test(normXpath);

        // If we only changed var/labl, update the variables table label in-place and avoid
        // reloading value labels (slow + visually noisy).
        if (isVarLabel) {
          try {
            const nextLabel = cmd?.op === 'removeContent' ? '' : String(cmd?.value ?? '');
            // Update cached variable metadata, if present.
            try {
              const cache = (renderState as any).cachedVariableMetadataGlobal as any[] | null;
              if (Array.isArray(cache)) {
                const it = cache.find((x) => x && typeof x === 'object' && String((x as any).name ?? '') === varName);
                if (it) (it as any).label = nextLabel;
              }
            } catch {}
            // Update the visible table cell for label.
            const row = document.querySelector(`.vars-table__row[data-var-name="${CSS.escape(varName)}"]`) as HTMLElement | null;
            const labelInput = row?.querySelector('.vars-table__cell[data-column="label"] input') as HTMLInputElement | null;
            if (labelInput) {
              labelInput.value = nextLabel;
              labelInput.title = nextLabel || '';
            }
          } catch {}
        } else if (touchesCategories) {
          // Avoid a full describe-variable reload (slow). Update labels-area directly from the updated <var> XML.
          try {
            const xmlFromApply = typeof (res as any)?.xml === 'string' ? String((res as any).xml) : '';
            const xml = xmlFromApply || ((): string => '')();
            let nextXml = xml;
            if (!nextXml) {
              const frag = await ipcRenderer.invoke('get-variable-xml-fragment', varName);
              if (frag && typeof frag === 'object' && (frag as any).ok === true && typeof (frag as any).xml === 'string') {
                nextXml = String((frag as any).xml);
              }
            }
            if (nextXml) {
              const cats = extractVariableCategoriesFromVarXml(nextXml);
              if (renderState.labelsState.currentVar === varName) {
                renderLabelsArea(varName, cats);
              }
            }
          } catch {}
        }

        // Avoid full doc tree rebuild for simple content edits; it resets scroll position.
        // Only rebuild when the structure changes (add/remove/move/replace).
        if (op === 'addChildren' || op === 'removeChildren' || op === 'moveChild' || op === 'replaceChild') {
          try { coms.send('docVarChanged'); } catch {}
        }
      }
      return res;
    } catch {}
  };

  const refreshSelectedTreeLabel = (node: any, path?: number[] | null) => {
    try {
      if (!node) return;
      const fmt = renderState.docTreeContext?.formatElementLabel
        ? renderState.docTreeContext.formatElementLabel
        : ((n: string) => String(n));
      const key = Array.isArray(path) ? path.join('.') : '';
      const labelEl = key
        ? document.querySelector(`#docTreeArea .tree__item[data-doc-path="${CSS.escape(key)}"] > .tree__row .tree__label-text`) as HTMLElement | null
        : document.querySelector('#docTreeArea .tree__item.is-selected > .tree__row .tree__label-text') as HTMLElement | null;
      if (labelEl) labelEl.textContent = formatDocTreeNodeLabel(node, fmt);
    } catch {}
  };

  const selectedRelXpath = (): string | null => {
    const root = getCurrentDocTreeRoot();
    const idxPath = renderState.docSelectedPath ? [...renderState.docSelectedPath] : null;
    return docIdxPathToRelXpath(root, idxPath);
  };

  const ensureNodeMaterialized = async (
    leafPatch: { value?: string; attrs?: Record<string, string> },
    targetIdxPath?: number[]
  ): Promise<boolean> => {
    const root = getCurrentDocTreeRoot();
    const idxPath = Array.isArray(targetIdxPath)
      ? [...targetIdxPath]
      : (renderState.docSelectedPath ? [...renderState.docSelectedPath] : []);
    if (!idxPath.length) return false;

    // Find nearest materialized ancestor; var is implicit.
    let ancestorIdx: number[] = [];
    let ancestorXpath = 'var';
    for (let d = idxPath.length; d > 0; d -= 1) {
      const prefix = idxPath.slice(0, d);
      const loc = getDocLocationByPath(root, prefix);
      if (loc?.node?.mp?.materialized) {
        const xp = docIdxPathToRelXpath(root, prefix);
        if (xp) {
          ancestorIdx = prefix;
          ancestorXpath = xp;
          break;
        }
      }
    }

    // Build lineage nodes for the missing tail.
    const lineage: any[] = [];
    let cur: any = root;
    lineage.push(cur);
    for (const i of idxPath) {
      const kids = Array.isArray(cur.children) ? cur.children : [];
      cur = kids[i];
      if (!cur) break;
      lineage.push(cur);
    }
    const missing = lineage.slice(ancestorIdx.length + 1);
    if (!missing.length) return false;

    // Defensive: placeholder/template nodes should always have names, but if any
    // are blank, recover names from the resolved xpath tail to avoid generating <>...</>.
    try {
      const fullXp = docIdxPathToRelXpath(root, idxPath);
      const ancXp = ancestorXpath;
      const toBaseSegs = (xp: string | null): string[] => {
        if (!xp) return [];
        return String(xp)
          .split('/')
          .filter(Boolean)
          .map((s) => String(s).replace(/\[\d+\]$/g, ''));
      };
      const fullSegs = toBaseSegs(fullXp);
      const ancSegs = toBaseSegs(ancXp);
      const tail = fullSegs.slice(ancSegs.length);
      for (let i = 0; i < missing.length; i += 1) {
        const n: any = missing[i];
        const nm = String(n?.name ?? '').trim();
        if (!nm && tail[i]) n.name = String(tail[i]);
      }
    } catch {}

    const buildNested = (nodes: any[]): any => {
      const [head, ...rest] = nodes;
      const rawName = String(head?.name ?? '').trim();
      if (!rawName) throw new Error('Missing element name while materializing Documentation node.');
      const out: any = { name: rawName };
      if (rest.length) out.children = [buildNested(rest)];
      else {
        if (leafPatch.value !== undefined) out.value = leafPatch.value;
        if (leafPatch.attrs && Object.keys(leafPatch.attrs).length) out.attrs = leafPatch.attrs;
      }
      return out;
    };

    const res = await applyCmd({ op: 'addChildren', xpath: ancestorXpath, with: buildNested(missing) });
    if (!res || typeof res !== 'object' || (res as any).ok !== true) {
      return false;
    }
    missing.forEach((n) => {
      if (!n.mp) n.mp = { attrs: {} };
      if (!n.mp.attrs) n.mp.attrs = {};
      n.mp.materialized = true;
      if (leafPatch.value !== undefined && n === missing[missing.length - 1]) {
        n.mp.content = true;
        n.mp.hasTextNode = true;
        n.mp.text = String(leafPatch.value ?? '');
      } else if (n.mp.hasTextNode === undefined) {
        n.mp.hasTextNode = false;
      }
    });
    return true;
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

    const grid = document.createElement('div');
    grid.className = 'form-grid meta-leaf-value-grid';

    const label = document.createElement('div');
    label.className = 'form-label';
    label.setAttribute('data-i18n', 'page.metadata.content');
    label.textContent = i18n.t('page.metadata.content');
    grid.appendChild(label);

    const input = document.createElement('textarea');
    input.rows = 1;
    input.className = 'form-control';
    input.style.marginBottom = '10px';
    input.value = docState.content || '';
    if (isComputedContentReadOnly) {
      input.disabled = true;
      input.title = 'Read-only (computed from the dataset).';
    }
    if (docState.contentHeight && docState.contentHeight > 0) {
      input.style.height = `${docState.contentHeight}px`;
    }
    // Capture the editor target at render time. This prevents blur/change handlers
    // from writing to a newly selected node when selection changes on mousedown.
    const editorIdxPath = Array.isArray(renderState.docSelectedPath) ? [...renderState.docSelectedPath] : [];
    const editorXpath = docIdxPathToRelXpath(getCurrentDocTreeRoot(), editorIdxPath);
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

    // Fast UI sync (no backend): while typing in Documentation, mirror changes into:
    // - Documentation tree row label (in-place, no rerender)
    // - Labels area row (value labels) or Variables area label (var/labl)
    let patchTimer: any = null;
    const scheduleUiPatch = (delayMs = 40) => {
      if (patchTimer) clearTimeout(patchTimer);
      patchTimer = setTimeout(() => {
        try {
          if (datasetSelectionKind !== 'variable' || !datasetSelectedVariable) return;
          const varName = String(datasetSelectedVariable);
          const root = getCurrentDocTreeRoot();
          const idxPath = [...editorIdxPath];
          const loc = getDocLocationByPath(root, idxPath);
          const node: any = loc?.node;
          const parent: any = loc?.parent;
          if (!node) return;
          // If selection already moved away, avoid patching another node's draft.
          const currentPath = Array.isArray(renderState.docSelectedPath) ? [...renderState.docSelectedPath] : [];
          if (
            currentPath.length !== idxPath.length ||
            currentPath.some((v, i) => v !== idxPath[i])
          ) {
            return;
          }
          const nextText = String(input.value ?? '');
          if (!node.mp) node.mp = {};
          // Important: do not mark placeholder nodes as materialized during UI-only typing.
          // Materialization must happen only after a successful backend addChildren/addContent.
          // Don't force `mp.content=true` while typing. Content existence is a backend fact:
          // new nodes may be "editable content" in UI, but may not yet have a text node in XML.
          node.mp.text = nextText;

          // Update the visible doc tree label without rerendering docMeta (keeps cursor).
          try {
            const fmt = renderState.docTreeContext?.formatElementLabel
              ? renderState.docTreeContext.formatElementLabel
              : ((n: string) => String(n));
            const labelEl = document.querySelector(
              `#docTreeArea .tree__item[data-doc-path="${CSS.escape(idxPath.join('.'))}"] > .tree__row .tree__label-text`
            ) as HTMLElement | null;
            if (labelEl) labelEl.textContent = formatDocTreeNodeLabel(node, fmt);
          } catch {}

          const normXp = String(editorXpath || '').trim().toLowerCase();
          const isVarLabel = normXp === 'var/labl' || /^var\/labl\[\d+\]$/.test(normXp);
          if (isVarLabel) {
            // Variables table label cell
            const row = document.querySelector(`.vars-table__row[data-var-name="${CSS.escape(varName)}"]`) as HTMLElement | null;
            const labelInput = row?.querySelector('.vars-table__cell[data-column="label"] input') as HTMLInputElement | null;
            if (labelInput) {
              labelInput.value = nextText;
              labelInput.title = nextText || '';
            }
            return;
          }

          // var/varFormat content -> Variables Width / Dec. instant sync.
          if (normXp === 'var/varformat' || /^var\/varformat\[\d+\]$/.test(normXp)) {
            const row = document.querySelector(`.vars-table__row[data-var-name="${CSS.escape(varName)}"]`) as HTMLElement | null;
            if (!row) return;
            const widthInput = row.querySelector('.vars-table__cell[data-column="width"] input') as HTMLInputElement | null;
            const decInput = row.querySelector('.vars-table__cell[data-column="decimals"] input') as HTMLInputElement | null;
            const txt = String(nextText || '').trim();
            const m = /^(?:A|F)(\d+)(?:\.(\d+))?$/i.exec(txt);
            if (m) {
              if (widthInput) widthInput.value = String(m[1] ?? '');
              if (decInput) decInput.value = String(m[2] ?? '');
            } else if (/^iso\s+dates$/i.test(txt)) {
              if (decInput) decInput.value = '';
            }
            return;
          }

          // Category value label: update labels-area row for that value, if present.
          const isCatgryLabel = /\/catgry(\[|\/|$)/.test(normXp) && /\/labl(\[|$)/.test(normXp);
          if (isCatgryLabel && parent && Array.isArray(parent.children)) {
            const cv = parent.children.find((c: any) => c && normalizeName(String(c.name || '')).toLowerCase() === 'catvalu') ?? null;
            const valueText = cv?.mp?.text !== undefined ? String(cv.mp.text).trim() : '';
            if (!valueText) return;
            if (renderState.labelsState.currentVar !== varName) return;
            const rows = document.querySelectorAll('tr.ds-labels-data-row');
            for (const tr of Array.from(rows)) {
              const valueInput = tr.querySelector('td.ds-labels-table__value input') as HTMLInputElement | null;
              if (!valueInput) continue;
              if (String(valueInput.value ?? '').trim() !== valueText) continue;
              const labInput = tr.querySelector('td.ds-labels-table__label input') as HTMLInputElement | null;
              if (labInput) labInput.value = nextText;
              break;
            }
          }
        } catch {
          // ignore
        }
      }, delayMs);
    };

    const applyContentSafely = async (xpath: string, value: string, node: any, pathForLabel?: number[]) => {
      try {
        if (!xpath) return;
        const v = String(value ?? '');
        if (!node) return;
        if (!node.mp) node.mp = {};
        node.mp.text = v;

        const preferAdd = node.mp?.hasTextNode === false || !node.mp?.content;
        if (preferAdd) {
          const r = await applyCmd({ op: 'addContent', xpath, value: v });
          if (r && typeof r === 'object' && (r as any).ok === true) {
            node.mp.content = true;
            node.mp.hasTextNode = true;
            refreshSelectedTreeLabel(node, pathForLabel || null);
          }
          return;
        }

        const r1 = await applyCmd({ op: 'changeContent', xpath, value: v });
        if (r1 && typeof r1 === 'object' && (r1 as any).ok === true) {
          node.mp.content = true;
          node.mp.hasTextNode = true;
          refreshSelectedTreeLabel(node, pathForLabel || null);
          return;
        }
        const msg = String((r1 as any)?.error || (r1 as any)?.reason || '');
        if (/does not have a content to change/i.test(msg)) {
          const r2 = await applyCmd({ op: 'addContent', xpath, value: v });
          if (r2 && typeof r2 === 'object' && (r2 as any).ok === true) {
            node.mp.content = true;
            node.mp.hasTextNode = true;
            refreshSelectedTreeLabel(node, pathForLabel || null);
          }
        }
      } catch {}
    };

    if (!isComputedContentReadOnly) {
      input.addEventListener('input', () => {
        // Keep docState in sync so blur/change can apply correctly.
        persistContent();
        scheduleUiPatch(40);
      });
    }
    if (!isComputedContentReadOnly) input.addEventListener('change', async () => {
      if (Date.now() < (renderState as any).suppressCommitUntil) return;
      persistContent();
      persistHeight();
      const xp = editorXpath;
      if (!xp) return;
      const loc = getDocLocationByPath(getCurrentDocTreeRoot(), editorIdxPath);
      const node: any = loc?.node;
      const v = String(docState.content || '').trim();

      if (!docState.hasContent || !v) {
        if (node?.mp?.content) {
          void applyCmd({ op: 'removeContent', xpath: xp });
          node.mp.content = false;
          node.mp.hasTextNode = false;
        }
        persistUiState();
        return;
      }

      if (!node?.mp?.materialized) {
        const ok = await ensureNodeMaterialized({ value: v }, editorIdxPath);
        if (ok && node) {
          if (!node.mp) node.mp = { attrs: {} };
          node.mp.materialized = true;
          node.mp.content = true;
          node.mp.hasTextNode = true;
          node.mp.text = v;
          refreshSelectedTreeLabel(node, editorIdxPath);
        }
      } else if (!node.mp?.content) {
        void applyCmd({ op: 'addContent', xpath: xp, value: v });
        node.mp.content = true;
        node.mp.hasTextNode = true;
        node.mp.text = v;
        refreshSelectedTreeLabel(node, editorIdxPath);
      } else {
        void applyContentSafely(xp, v, node, editorIdxPath);
      }
      persistUiState();
    });
    if (!isComputedContentReadOnly) input.addEventListener('blur', async () => {
      if (Date.now() < (renderState as any).suppressCommitUntil) return;
      persistContent();
      persistHeight();
      const xp = editorXpath;
      if (!xp) return;
      const loc = getDocLocationByPath(getCurrentDocTreeRoot(), editorIdxPath);
      const node: any = loc?.node;
      const v = String(docState.content || '').trim();

      if (!docState.hasContent || !v) {
        if (node?.mp?.content) {
          void applyCmd({ op: 'removeContent', xpath: xp });
          node.mp.content = false;
          node.mp.hasTextNode = false;
        }
        persistUiState();
        return;
      }

      if (!node?.mp?.materialized) {
        const ok = await ensureNodeMaterialized({ value: v }, editorIdxPath);
        if (ok && node) {
          if (!node.mp) node.mp = { attrs: {} };
          node.mp.materialized = true;
          node.mp.content = true;
          node.mp.hasTextNode = true;
          node.mp.text = v;
          refreshSelectedTreeLabel(node, editorIdxPath);
        }
      } else if (!node.mp?.content) {
        void applyCmd({ op: 'addContent', xpath: xp, value: v });
        node.mp.content = true;
        node.mp.hasTextNode = true;
        node.mp.text = v;
        refreshSelectedTreeLabel(node, editorIdxPath);
      } else {
        void applyContentSafely(xp, v, node, editorIdxPath);
      }
      persistUiState();
    });
    input.addEventListener('mouseup', () => {
      // user may have resized the textarea
      persistHeight();
    });
    grid.appendChild(input);
    valueHost.appendChild(grid);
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

  // Match the "big tree" metadata panel: show element attributes and global attributes separately.
  const perElementAttrSet = new Set(perElementSpecs.map((s) => normalizeAttrName(s.name)));
  const globalAttrSet = new Set(globalSpecs.map((s) => normalizeAttrName(s.name)));

  const makeAttrGroup = (titleText: string) => {
    const title = document.createElement('div');
    title.className = 'meta-subtitle meta-leaf-attrs-title';
    title.textContent = titleText;
    const grid = document.createElement('div');
    grid.className = 'form-grid meta-leaf-attrs-grid';
    // Hidden until at least one attribute field is rendered for this group.
    title.style.display = 'none';
    grid.style.display = 'none';
    attrHost.appendChild(title);
    attrHost.appendChild(grid);
    return { title, grid };
  };

  const elementAttrGroup = makeAttrGroup(i18n.t('page.metadata.elementAttributes'));
  const globalAttrGroup = makeAttrGroup(i18n.t('page.metadata.globalAttributes'));
  const otherAttrGroup = makeAttrGroup('Other attributes');

  const refreshAttrGroupsVisibility = () => {
    const sync = (g: { title: HTMLElement; grid: HTMLElement }) => {
      const show = g.grid.childElementCount > 0;
      g.title.style.display = show ? '' : 'none';
      g.grid.style.display = show ? '' : 'none';
    };
    sync(elementAttrGroup);
    sync(globalAttrGroup);
    sync(otherAttrGroup);
  };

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
        refreshAttrGroupsVisibility();
      }
      return;
    }
    if (existing) return;
    const label = document.createElement('div');
    label.className = 'form-label';
    label.textContent = attrName;
    const savedEntry = findSavedAttr(attrName);
    const saved = savedEntry?.state;
    const spec = attrSpecMap.get(normalizeAttrName(attrName));
    const forceText = (() => {
      // In Documentation, attributes like @name and @ID should behave like normal text fields
      // (not dropdowns), even if the spec lists candidate values.
      const n = normalizeAttrName(attrName);
      return n === normalizeAttrName('name') || n === normalizeAttrName('id');
    })();
    const values = (!forceText && spec?.values)
      ? Array.from(
        new Set(
          spec.values
            .map((val) => String(val).trim())
            .filter((v) => Boolean(v) && v !== '[object Object]'),
        ),
      )
      : [];
    const norm = normalizeAttrName(attrName);
    const group = perElementAttrSet.has(norm)
      ? elementAttrGroup
      : globalAttrSet.has(norm)
        ? globalAttrGroup
        : otherAttrGroup;
    if (values.length) {
      let currentValue = saved?.value ?? '';
      if (!currentValue) {
        const fallback = resolveAttributeDefault(spec);
        currentValue = fallback || values[0] || '';
        if (currentValue) {
          const key = savedEntry?.key || attrName;
          docState.attrs[key] = { enabled: true, value: currentValue };
          varBucket[metaKey] = docState;
        }
      }
      if (currentValue && !values.includes(currentValue)) values.unshift(currentValue);
      const select = document.createElement('select');
      select.className = 'form-control';
      select.style.marginBottom = '10px';
      select.dataset.attrName = attrName;
      if (isElementFullyReadOnly) {
        select.disabled = true;
        select.title = 'Read-only (derived from the dataset).';
      }
      values.forEach((val) => {
        const option = document.createElement('option');
        option.value = val;
        option.textContent = val;
        if (val === currentValue) option.selected = true;
        select.appendChild(option);
      });
      select.addEventListener('change', async () => {
        docState.attrs[attrName] = {
          enabled: true,
          value: select.value,
        };
        varBucket[metaKey] = docState;
        // Instant UI sync: var@nature <-> Variables measure select.
        try {
          if (isVarRoot && normalizeAttrName(attrName) === normalizeAttrName('nature') && datasetSelectionKind === 'variable' && datasetSelectedVariable) {
            const nextNature = String(select.value ?? '').trim().toLowerCase();
            const row = document.querySelector(`.vars-table__row[data-var-name="${CSS.escape(String(datasetSelectedVariable))}"]`) as HTMLElement | null;
            const measureSelect = row?.querySelector('.vars-table__cell[data-column="measure"] select') as HTMLSelectElement | null;
            if (measureSelect) measureSelect.value = nextNature;
          }
          if (normalizeAttrName(attrName) === normalizeAttrName('type') && datasetSelectionKind === 'variable' && datasetSelectedVariable) {
            const xpNow = String(selectedRelXpath() || '').toLowerCase();
            if (xpNow === 'var/varformat') {
              const row = document.querySelector(`.vars-table__row[data-var-name="${CSS.escape(String(datasetSelectedVariable))}"]`) as HTMLElement | null;
              const typeSelect = row?.querySelector('.vars-table__cell[data-column="type"] select') as HTMLSelectElement | null;
              const vfType = String(select.value ?? '').trim().toLowerCase();
              const nodeLoc = getDocLocationByPath(getCurrentDocTreeRoot(), renderState.docSelectedPath);
              const n: any = nodeLoc?.node;
              const schema = String(n?.mp?.attrValues?.schema ?? '').trim().toLowerCase();
              const category = String(n?.mp?.attrValues?.category ?? '').trim().toLowerCase();
              const next = vfType === 'character' ? 'string' : ((schema === 'iso' || category === 'date') ? 'date' : 'numeric');
              if (typeSelect) typeSelect.value = next;
            }
          }
        } catch {}
        const xp = selectedRelXpath();
        if (!xp) return;
        const loc = getDocLocationByPath(getCurrentDocTreeRoot(), renderState.docSelectedPath);
        const node: any = loc?.node;
        const v = String(select.value || '').trim();
        if (!v) {
          persistUiState();
          return;
        }
        if (!node?.mp?.materialized) {
          const ok = await ensureNodeMaterialized({ attrs: { [attrName]: v } });
          if (ok && node) {
            if (!node.mp) node.mp = { attrs: {} };
            node.mp.materialized = true;
            if (!node.mp.attrs) node.mp.attrs = {};
            node.mp.attrs[attrName] = true;
          }
        } else {
          if (!node.mp) node.mp = { attrs: {} };
          if (!node.mp.attrs) node.mp.attrs = {};
          if (node.mp.attrs[attrName]) {
            void applyCmd({ op: 'changeAttributes', xpath: xp, attrs: { [attrName]: v } });
          } else {
            void applyCmd({ op: 'addAttributes', xpath: xp, attrs: { [attrName]: v } });
            node.mp.attrs[attrName] = true;
          }
        }
        persistUiState();
      });
      group.grid.appendChild(label);
      group.grid.appendChild(select);
      attrFields.set(attrName, { label, input: select });
      refreshAttrGroupsVisibility();
      return;
    }
    const input = document.createElement('textarea') as HTMLTextAreaElement;
    input.rows = 1;
    input.className = 'form-control';
    input.style.marginBottom = '10px';
    input.dataset.attrName = attrName;
    if (saved && saved.value) input.value = saved.value;
    if (isElementFullyReadOnly) {
      input.disabled = true;
      input.title = 'Read-only (derived from the dataset).';
    }

    // As-you-type mirror for var@name and var@dcml <-> Variables-area inputs.
    // Backend commit still happens on change/blur via update-variable-meta.
    let attrPatchTimer: any = null;
    const scheduleAttrUiPatch = (delayMs = 40) => {
      if (attrPatchTimer) clearTimeout(attrPatchTimer);
      attrPatchTimer = setTimeout(() => {
        try {
          const n = normalizeAttrName(attrName);
          const xpNow = String(selectedRelXpath() || '').toLowerCase();
          const isVarFormatType = n === normalizeAttrName('type') && xpNow === 'var/varformat';
          if (!isVarRoot && !isVarFormatType) return;
          if (datasetSelectionKind !== 'variable' || !datasetSelectedVariable) return;
          const varName = String(datasetSelectedVariable);
          const nextVal = String(input.value ?? '');

          if (n === normalizeAttrName('name')) {
            // Patch docTree root attrs so other UI reads show the typed value.
            try {
              const root = getCurrentDocTreeRoot() as any;
              if (!root.mp) root.mp = {};
              if (!root.mp.attrValues) root.mp.attrValues = {};
              if (!root.mp.attrs) root.mp.attrs = {};
              root.mp.attrValues.name = nextVal;
              root.mp.attrs.name = true;
            } catch {}

            // Patch variables-area Name input in-place.
            try {
              const row = document.querySelector(`.vars-table__row[data-var-name="${CSS.escape(varName)}"]`) as HTMLElement | null;
              const nameInput = row?.querySelector('.vars-table__cell[data-column="name"] input') as HTMLInputElement | null;
              if (nameInput) nameInput.value = nextVal;
            } catch {}
            return;
          }

          if (n === normalizeAttrName('dcml')) {
            // Patch docTree root attrs so other UI reads show the typed value.
            try {
              const root = getCurrentDocTreeRoot() as any;
              if (!root.mp) root.mp = {};
              if (!root.mp.attrValues) root.mp.attrValues = {};
              if (!root.mp.attrs) root.mp.attrs = {};
              const raw = String(nextVal ?? '');
              const trimmed = raw.trim();
              if (!trimmed) {
                delete root.mp.attrValues.dcml;
                delete root.mp.attrs.dcml;
              } else {
                root.mp.attrValues.dcml = trimmed;
                root.mp.attrs.dcml = true;
              }
            } catch {}

            // Patch variables-area Decimals input in-place.
            try {
              const row = document.querySelector(`.vars-table__row[data-var-name="${CSS.escape(varName)}"]`) as HTMLElement | null;
              const decInput = row?.querySelector('.vars-table__cell[data-column="decimals"] input') as HTMLInputElement | null;
            if (decInput) decInput.value = nextVal;
            } catch {}
            return;
          }

          if (n === normalizeAttrName('nature')) {
            // Patch variables-area Measure select in-place.
            try {
              const row = document.querySelector(`.vars-table__row[data-var-name="${CSS.escape(varName)}"]`) as HTMLElement | null;
              const measureSelect = row?.querySelector('.vars-table__cell[data-column="measure"] select') as HTMLSelectElement | null;
              const raw = String(nextVal ?? '').trim().toLowerCase();
              const nextNature = ['nominal', 'ordinal', 'interval', 'ratio', 'percent', 'other'].includes(raw) ? raw : '';
              if (measureSelect) measureSelect.value = nextNature;
            } catch {}
            return;
          }

          if (isVarFormatType && n === normalizeAttrName('type')) {
            try {
              const row = document.querySelector(`.vars-table__row[data-var-name="${CSS.escape(varName)}"]`) as HTMLElement | null;
              const typeSelect = row?.querySelector('.vars-table__cell[data-column="type"] select') as HTMLSelectElement | null;
              const vfType = String(nextVal ?? '').trim().toLowerCase();
              const nodeLoc = getDocLocationByPath(getCurrentDocTreeRoot(), renderState.docSelectedPath);
              const nloc: any = nodeLoc?.node;
              const schema = String(nloc?.mp?.attrValues?.schema ?? '').trim().toLowerCase();
              const category = String(nloc?.mp?.attrValues?.category ?? '').trim().toLowerCase();
              const nextType = vfType === 'character' ? 'string' : ((schema === 'iso' || category === 'date') ? 'date' : 'numeric');
              if (typeSelect) typeSelect.value = nextType;
            } catch {}
          }
        } catch {}
      }, delayMs);
    };
    input.addEventListener('input', () => scheduleAttrUiPatch(40));

    input.addEventListener('change', () => {
      void (async () => {
        docState.attrs[attrName] = {
          enabled: true,
          value: input.value,
        };
        varBucket[metaKey] = docState;
        const xp = selectedRelXpath();
        if (!xp) return;
        const loc = getDocLocationByPath(getCurrentDocTreeRoot(), renderState.docSelectedPath);
        const node: any = loc?.node;
        const v = String(input.value || '').trim();
        if (!v) {
          persistUiState();
          return;
        }

        // Special case: renaming the variable must go through update-variable-meta so
        // dataset + overrides/indexes stay consistent. (Generic doc-command rename would break mapping.)
        if (isVarRoot && normalizeAttrName(attrName) === normalizeAttrName('name') && xp.toLowerCase() === 'var') {
          if (datasetSelectionKind !== 'variable' || !datasetSelectedVariable) return;
          const current = String(datasetSelectedVariable);
          try {
            const res = await ipcRenderer.invoke('update-variable-meta', current, { name: v });
            if (!res || typeof res !== 'object' || (res as any).ok !== true) {
              const msg = (res as any)?.error || (res as any)?.reason || 'apply failed';
              try { coms.sendTo('main', 'showMessageBox', 'error', 'Update Failed', String(msg)); } catch {}
              return;
            }
            const nextName = typeof (res as any).name === 'string' ? String((res as any).name) : v;
            // Refresh variables list + selection and rebuild Documentation from the new name.
            try {
              const fn = (renderState as any).refreshVariableListFn as undefined | ((name?: string) => Promise<void>);
              if (fn) await fn(nextName);
            } catch {}
            try { coms.send('docVarChanged'); } catch {}
          } catch {
            try { coms.sendTo('main', 'showMessageBox', 'error', 'Update Failed', 'apply failed'); } catch {}
          }
          persistUiState();
          return;
        }

        if (!node?.mp?.materialized) {
          const ok = await ensureNodeMaterialized({ attrs: { [attrName]: v } });
          if (ok && node) {
            if (!node.mp) node.mp = { attrs: {} };
            node.mp.materialized = true;
            if (!node.mp.attrs) node.mp.attrs = {};
            node.mp.attrs[attrName] = true;
          }
        } else {
          if (!node.mp) node.mp = { attrs: {} };
          if (!node.mp.attrs) node.mp.attrs = {};
          if (node.mp.attrs[attrName]) {
            void applyCmd({ op: 'changeAttributes', xpath: xp, attrs: { [attrName]: v } });
          } else {
            void applyCmd({ op: 'addAttributes', xpath: xp, attrs: { [attrName]: v } });
            node.mp.attrs[attrName] = true;
          }
        }
        persistUiState();
      })();
    });
    group.grid.appendChild(label);
    group.grid.appendChild(input);
    attrFields.set(attrName, { label, input });
    refreshAttrGroupsVisibility();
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
      const savedEntry = findSavedAttr(attr.name);
      const saved = savedEntry?.state;
      const initiallyOn = !!saved?.enabled;
      const cb = utils.makeCheckbox(initiallyOn);
      cb.classList.add('meta-leaf-attr-check');
      cb.setAttribute('aria-checked', initiallyOn ? 'true' : 'false');
      if (isElementFullyReadOnly) cb.setAttribute('aria-disabled', 'true');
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

          try {
            const xp = selectedRelXpath();
            if (xp) {
              const loc = getDocLocationByPath(getCurrentDocTreeRoot(), renderState.docSelectedPath);
              const node: any = loc?.node;
              if (node?.mp?.attrs && node.mp.attrs[attr.name]) {
                void applyCmd({ op: 'removeAttributes', xpath: xp, attrs: [attr.name] });
                node.mp.attrs[attr.name] = false;
              }
            }
          } catch {}
        }
        varBucket[metaKey] = docState;
        persistUiState();
      };
      if (!isElementFullyReadOnly) {
        cb.addEventListener('click', (ev) => {
          ev.stopPropagation();
          toggleAttr();
        });
        label.addEventListener('click', (ev) => {
          ev.preventDefault();
          toggleAttr();
        });
      }

      row.appendChild(label);
      row.appendChild(descElRow);
      rightEl.appendChild(row);

      // Ensure attribute editor is visible on initial render if previously enabled
      if (initiallyOn) {
        setAttrFieldVisible(attr.name, true);
      }
    });
  };

  if (isComputedContentReadOnly) {
    const ro = document.createElement('div');
    ro.className = 'meta-leaf-description';
    ro.textContent = isElementFullyReadOnly
      ? 'Read-only element: this element is computed from the dataset.'
      : 'Read-only content: this element is computed from the dataset (attributes remain editable).';
    rightEl.appendChild(ro);
  }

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
  if (!isComputedContentReadOnly) {
    rightEl.appendChild(contentRow);
  }

  const toggleContent = () => {
    if (isComputedContentReadOnly) return;
    const isOn = contentCb.getAttribute('aria-checked') === 'true';
    const next = !isOn;
    contentCb.setAttribute('aria-checked', next ? 'true' : 'false');
    hasContent = next;
    docState.hasContent = next;
    varBucket[metaKey] = docState;
    renderTopContent();
    try {
      const xp = selectedRelXpath();
      if (xp) {
        const loc = getDocLocationByPath(getCurrentDocTreeRoot(), renderState.docSelectedPath);
        const node: any = loc?.node;
        if (!next && node?.mp?.content) {
          void applyCmd({ op: 'removeContent', xpath: xp });
          node.mp.content = false;
        }
      }
    } catch {}
    persistUiState();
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

  // Ensure attributes already present in XML are visible in DocMetaTop even if
  // their casing differs from schema specs (e.g. UNITS vs units) or if they are not in specs.
  Object.entries(docState.attrs || {}).forEach(([k, v]) => {
    if (v && (v as any).enabled) setAttrFieldVisible(String(k), true);
  });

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
