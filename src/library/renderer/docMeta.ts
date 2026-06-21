/** Coordinates documentation metadata forms, validation, commit commands, and rerendering. */

import {
  RenderDocMeta,
  AttributeSpec,
  DocMetaState,
} from './docMeta.types';
import { I18N_BASE } from './constants';
import { refreshVariableList } from './variableListRefresh';
import { normalizeName, prettyXmlExample } from './shared';
import { invokeTypedMain } from '../../transport/appClient';
import { IpcInvoke } from '../../transport/ipcRoutes';
import { applyVariableDocCommand } from './codebookCommands';
import {
  docIdxPathToRelXpath,
  formatDocTreeNodeLabel,
  getCurrentDocTreeRoot,
  getDocLocationByPath,
  getDocMetaContext,
  getDocSelectedElementName,
  getDocSelectedPath,
  getDocTreeElementFormatter,
} from './docTree';
import { coms } from '../../modules/coms';
import { isLabelsCurrentVariable, renderLabelsArea } from './labels';
import { extractVariableCategoriesFromVarXml } from './varXml';
import {
  isRendererDatasetMissing,
} from './datasetSelectionState';
import { shouldSuppressCommit } from './commitControlState';
import {
  getRendererVariableMetadataCache,
  setRendererVariableMetadataCache,
} from './variableCacheState';
import { createLifecycleOwnerRegistry } from './lifecycleOwners';
import { runOwnedMutation, runOwnedTask } from './ownedAsync';
import {
  DocMetaAttributeSelect,
  DocMetaAttributeText,
  DocMetaAttributeToggle,
  DocMetaContentEditor,
  DocMetaContentToggle,
  DocMetaDescription,
  DocMetaExamples,
  DocMetaReadOnlyNotice,
  mountDocMetaRegion,
} from './docMetaView';
import { h } from 'preact';

const docMetaOwners = createLifecycleOwnerRegistry();

export const renderDocMeta: RenderDocMeta = (elementName) => {
  const owner = docMetaOwners.begin('doc-meta-render');
  const docMetaContext = getDocMetaContext();
  if (!docMetaContext) return;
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
  } = docMetaContext;

  const topEl = document.getElementById('docMetaTop') as HTMLElement | null;
  const descEl = document.getElementById('docMetaDesc') as HTMLElement | null;
  const rightEl = document.getElementById('docMetaBottomRight') as HTMLElement | null;

  if (!topEl || !descEl || !rightEl) return;

  topEl.innerHTML = '';
  descEl.innerHTML = '';
  rightEl.innerHTML = '';

  const normElementName = normalizeName(elementName || '').toLowerCase();
  const rootForSelection = getCurrentDocTreeRoot();
  const locForSelection = getDocLocationByPath(rootForSelection, getDocSelectedPath());
  const parentNormElementName = normalizeName(locForSelection?.parent?.name || '').toLowerCase();
  // Some elements are computed from the dataset: their text content is read-only,
  // but their attributes (e.g. global ID) can still be edited.
  const hasDataset = !isRendererDatasetMissing();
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
  const selectedPathAtRender = getDocSelectedPath();
  const pathKey = (selectedPathAtRender && selectedPathAtRender.length)
    ? selectedPathAtRender.join('/')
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
    const loc = getDocLocationByPath(getCurrentDocTreeRoot(), getDocSelectedPath());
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
  owner.onDispose(() => { if (uiTimer) clearTimeout(uiTimer); });
  const persistUiState = (delayMs = 700) => {
    if (datasetSelectionKind !== 'variable' || !datasetSelectedVariable) return;
    if (uiTimer) clearTimeout(uiTimer);
    uiTimer = setTimeout(() => {
      if (owner.signal.aborted) return;
      try {
        const varName = String(datasetSelectedVariable);
        const currentSelectedPath = getDocSelectedPath();
        const selectedPath = currentSelectedPath ? [...currentSelectedPath] : null;
        const selectedName = getDocSelectedElementName() || null;
        // Persist only UI helper state for Documentation.
        void runOwnedTask(
          owner,
          () => invokeTypedMain(IpcInvoke.updateVariableDocState, varName, { selectedPath, selectedName }),
        );
      } catch {}
    }, delayMs);
  };

  const applyCmd = async (cmd: any) => {
    if (owner.signal.aborted || datasetSelectionKind !== 'variable' || !datasetSelectedVariable) return;
    const varName = String(datasetSelectedVariable);
    let needsCategoryFragment = false;
    const outcome = await runOwnedMutation(owner, {
      execute: () => applyVariableDocCommand(varName, cmd),
      isSuccess: (res) => !!res && typeof res === 'object' && res.ok === true,
      reject: (res) => {
        const msg = (res as any)?.error || (res as any)?.reason || 'apply failed';
        try { coms.sendTo('main', 'showMessageBox', 'error', 'Update Failed', String(msg)); } catch {}
      },
      fail: () => {
        try { coms.sendTo('main', 'showMessageBox', 'error', 'Update Failed', 'apply failed'); } catch {}
      },
      commit: (res) => {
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
              const cache = getRendererVariableMetadataCache<Record<string, unknown>>();
              if (Array.isArray(cache)) {
                let changed = false;
                const next = cache.map((row) => {
                  if (!row || typeof row !== 'object' || String((row as any).name ?? '') !== varName) return row;
                  changed = true;
                  return { ...row, label: nextLabel };
                });
                if (changed) {
                  setRendererVariableMetadataCache(next);
                }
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
          const nextXml = typeof (res as any)?.xml === 'string' ? String((res as any).xml) : '';
          if (nextXml) {
            try {
              const cats = extractVariableCategoriesFromVarXml(nextXml);
              if (isLabelsCurrentVariable(varName)) {
                renderLabelsArea(varName, cats);
              }
          } catch {}
          } else {
            needsCategoryFragment = true;
          }
        }

        // Avoid full doc tree rebuild for simple content edits; it resets scroll position.
        // Only rebuild when the structure changes (add/remove/move/replace).
        if (op === 'addChildren' || op === 'removeChildren' || op === 'moveChild' || op === 'replaceChild') {
          try { coms.send('docVarChanged'); } catch {}
        }
      },
    });

    if (outcome.status === 'committed' && needsCategoryFragment) {
      const fragment = await runOwnedTask(
        owner,
        () => invokeTypedMain(IpcInvoke.variableXmlFragment, varName),
      );
      if (
        fragment.status === 'completed' &&
        fragment.value &&
        typeof fragment.value === 'object' &&
        (fragment.value as any).ok === true &&
        typeof (fragment.value as any).xml === 'string'
      ) {
        try {
          const cats = extractVariableCategoriesFromVarXml(String((fragment.value as any).xml));
          if (isLabelsCurrentVariable(varName)) renderLabelsArea(varName, cats);
        } catch {}
      }
    }

    return outcome.status === 'committed' || outcome.status === 'rejected'
      ? outcome.value
      : undefined;
  };

  const refreshSelectedTreeLabel = (node: any, path?: number[] | null) => {
    try {
      if (!node) return;
      const fmt = getDocTreeElementFormatter();
      const key = Array.isArray(path) ? path.join('.') : '';
      const labelEl = key
        ? document.querySelector(`#docTreeArea .tree__item[data-doc-path="${CSS.escape(key)}"] > .tree__row .tree__label-text`) as HTMLElement | null
        : document.querySelector('#docTreeArea .tree__item.is-selected > .tree__row .tree__label-text') as HTMLElement | null;
      if (labelEl) labelEl.textContent = formatDocTreeNodeLabel(node, fmt);
    } catch {}
  };

  const selectedRelXpath = (): string | null => {
    const root = getCurrentDocTreeRoot();
    const selectedPath = getDocSelectedPath();
    const idxPath = selectedPath ? [...selectedPath] : null;
    return docIdxPathToRelXpath(root, idxPath);
  };

  const ensureNodeMaterialized = async (
    leafPatch: { value?: string; attrs?: Record<string, string> },
    targetIdxPath?: number[]
  ): Promise<boolean> => {
    const root = getCurrentDocTreeRoot();
    const currentSelectedPath = getDocSelectedPath();
    const idxPath = Array.isArray(targetIdxPath)
      ? [...targetIdxPath]
      : (currentSelectedPath ? [...currentSelectedPath] : []);
    if (!idxPath.length) return false;

    const leafXpath = docIdxPathToRelXpath(root, idxPath);
    if (!leafXpath) return false;

    // `makePath` is idempotent; it avoids duplicating nodes when placeholders already
    // exist in XML but local mp.materialized flags are stale.
    const mk = await applyCmd({ op: 'makePath', xpath: leafXpath });
    if (!mk || typeof mk !== 'object' || (mk as any).ok !== true) return false;

    if (leafPatch.attrs && Object.keys(leafPatch.attrs).length) {
      const ar = await applyCmd({ op: 'addAttributes', xpath: leafXpath, attrs: leafPatch.attrs });
      if (!ar || typeof ar !== 'object' || (ar as any).ok !== true) return false;
    }
    if (leafPatch.value !== undefined) {
      const val = String(leafPatch.value ?? '');
      const add = await applyCmd({ op: 'addContent', xpath: leafXpath, value: val });
      if (!add || typeof add !== 'object' || (add as any).ok !== true) {
        const chg = await applyCmd({ op: 'changeContent', xpath: leafXpath, value: val });
        if (!chg || typeof chg !== 'object' || (chg as any).ok !== true) return false;
      }
    }

    const lineage: any[] = [];
    let cur: any = root;
    lineage.push(cur);
    for (const i of idxPath) {
      const kids = Array.isArray(cur.children) ? cur.children : [];
      cur = kids[i];
      if (!cur) break;
      lineage.push(cur);
    }
    lineage.slice(1).forEach((n, i, arr) => {
      if (!n.mp) n.mp = { attrs: {} };
      if (!n.mp.attrs) n.mp.attrs = {};
      n.mp.materialized = true;
      if (leafPatch.value !== undefined && i === arr.length - 1) {
        n.mp.content = true;
        n.mp.hasTextNode = true;
        n.mp.text = String(leafPatch.value ?? '');
      } else if (n.mp.hasTextNode === undefined) {
        n.mp.hasTextNode = false;
      }
    });
    return true;
  };

  const applyAttributeValue = async (
    node: any,
    xpath: string,
    attrName: string,
    value: string,
  ): Promise<boolean> => {
    if (!node?.mp?.materialized) {
      return ensureNodeMaterialized({ attrs: { [attrName]: value } });
    }
    if (!node.mp) node.mp = {};
    const normalizedName = normalizeAttrName(attrName);
    const flagKey = Object.keys(node.mp.attrs || {}).find(
      (name) => normalizeAttrName(name) === normalizedName,
    );
    const valueKey = Object.keys(node.mp.attrValues || {}).find(
      (name) => normalizeAttrName(name) === normalizedName,
    );
    const exists = Boolean((flagKey && node.mp.attrs[flagKey]) || valueKey);
    const result = await applyCmd({
      op: exists ? 'changeAttributes' : 'addAttributes',
      xpath,
      attrs: { [attrName]: value },
    });
    if (!result || typeof result !== 'object' || (result as any).ok !== true) return false;
    if (!node.mp.attrs) node.mp.attrs = {};
    if (!node.mp.attrValues) node.mp.attrValues = {};
    node.mp.attrs[flagKey || attrName] = true;
    node.mp.attrValues[valueKey || attrName] = value;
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
    if (!hasContent) {
      mountDocMetaRegion(owner, valueHost, null);
      return;
    }

    // Capture the editor target at render time. This prevents blur/change handlers
    // from writing to a newly selected node when selection changes on mousedown.
    const selectedPathForEditor = getDocSelectedPath();
    const editorIdxPath = Array.isArray(selectedPathForEditor) ? [...selectedPathForEditor] : [];
    const editorXpath = docIdxPathToRelXpath(getCurrentDocTreeRoot(), editorIdxPath);
    const persistContent = (value: string) => {
      docState.content = value;
      varBucket[metaKey] = docState;
    };
    const persistHeight = (h: number) => {
      if (h && Number.isFinite(h)) {
        docState.contentHeight = h;
        varBucket[metaKey] = docState;
      }
    };

    // Fast UI sync (no backend): while typing in Documentation, mirror changes into:
    // - Documentation tree row label (in-place, no rerender)
    // - Labels area row (value labels) or Variables area label (var/labl)
    let patchTimer: any = null;
    let pendingPatchText = docState.content || '';
    owner.onDispose(() => { if (patchTimer) clearTimeout(patchTimer); });
    const scheduleUiPatch = (value: string, delayMs = 40) => {
      pendingPatchText = value;
      if (patchTimer) clearTimeout(patchTimer);
      patchTimer = setTimeout(() => {
        if (owner.signal.aborted) return;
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
          const liveSelectedPath = getDocSelectedPath();
          const currentPath = Array.isArray(liveSelectedPath) ? [...liveSelectedPath] : [];
          if (
            currentPath.length !== idxPath.length ||
            currentPath.some((v, i) => v !== idxPath[i])
          ) {
            return;
          }
          const nextText = String(pendingPatchText ?? '');
          if (!node.mp) node.mp = {};
          // Important: do not mark placeholder nodes as materialized during UI-only typing.
          // Materialization must happen only after a successful backend addChildren/addContent.
          // Don't force `mp.content=true` while typing. Content existence is a backend fact:
          // new nodes may be "editable content" in UI, but may not yet have a text node in XML.
          node.mp.text = nextText;

          // Update the visible doc tree label without rerendering docMeta (keeps cursor).
          try {
            const fmt = getDocTreeElementFormatter();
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
            if (!isLabelsCurrentVariable(varName)) return;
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

        const preferAdd = node.mp?.hasTextNode === false || !node.mp?.content;
        if (preferAdd) {
          const r = await applyCmd({ op: 'addContent', xpath, value: v });
          if (owner.signal.aborted) return;
          if (r && typeof r === 'object' && (r as any).ok === true) {
            node.mp.content = true;
            node.mp.hasTextNode = true;
            node.mp.text = v;
            refreshSelectedTreeLabel(node, pathForLabel || null);
          }
          return;
        }

        const r1 = await applyCmd({ op: 'changeContent', xpath, value: v });
        if (owner.signal.aborted) return;
        if (r1 && typeof r1 === 'object' && (r1 as any).ok === true) {
          node.mp.content = true;
          node.mp.hasTextNode = true;
          node.mp.text = v;
          refreshSelectedTreeLabel(node, pathForLabel || null);
          return;
        }
        const msg = String((r1 as any)?.error || (r1 as any)?.reason || '');
        if (/does not have a content to change/i.test(msg)) {
          const r2 = await applyCmd({ op: 'addContent', xpath, value: v });
          if (owner.signal.aborted) return;
          if (r2 && typeof r2 === 'object' && (r2 as any).ok === true) {
            node.mp.content = true;
            node.mp.hasTextNode = true;
            node.mp.text = v;
            refreshSelectedTreeLabel(node, pathForLabel || null);
          }
        }
      } catch {}
    };

    const commitContent = async (value: string, height: number) => {
      if (isComputedContentReadOnly) return;
      if (shouldSuppressCommit()) return;
      persistContent(value);
      persistHeight(height);
      const xp = editorXpath;
      if (!xp) return;
      const loc = getDocLocationByPath(getCurrentDocTreeRoot(), editorIdxPath);
      const node: any = loc?.node;
      const v = String(docState.content || '').trim();

      if (!docState.hasContent || !v) {
        if (node?.mp?.content) {
          const result = await applyCmd({ op: 'removeContent', xpath: xp });
          if (owner.signal.aborted) return;
          if (result && typeof result === 'object' && (result as any).ok === true) {
            node.mp.content = false;
            node.mp.hasTextNode = false;
          }
        }
        persistUiState();
        return;
      }

      if (!node?.mp?.materialized) {
        const ok = await ensureNodeMaterialized({ value: v }, editorIdxPath);
        if (owner.signal.aborted) return;
        if (ok && node) {
          if (!node.mp) node.mp = { attrs: {} };
          node.mp.materialized = true;
          node.mp.content = true;
          node.mp.hasTextNode = true;
          node.mp.text = v;
          refreshSelectedTreeLabel(node, editorIdxPath);
        }
      } else if (!node.mp?.content) {
        const result = await applyCmd({ op: 'addContent', xpath: xp, value: v });
        if (owner.signal.aborted) return;
        if (result && typeof result === 'object' && (result as any).ok === true) {
          node.mp.content = true;
          node.mp.hasTextNode = true;
          node.mp.text = v;
          refreshSelectedTreeLabel(node, editorIdxPath);
        }
      } else {
        void applyContentSafely(xp, v, node, editorIdxPath);
      }
      persistUiState();
    };

    mountDocMetaRegion(
      owner,
      valueHost,
      h(DocMetaContentEditor, {
        label: i18n.t('page.metadata.content'),
        value: docState.content || '',
        height: docState.contentHeight,
        disabled: isComputedContentReadOnly,
        disabledTitle: 'Read-only (computed from the dataset).',
        onInput: (value) => {
          if (isComputedContentReadOnly) return;
          persistContent(value);
          scheduleUiPatch(value, 40);
        },
        onCommit: (value, height) => { void commitContent(value, height); },
        onResize: persistHeight,
      }),
    );
  };

  // Bottom-left: description (like meta-leaf-bottom-left)
  const descText = elementMeta && typeof (elementMeta as any).description === 'string'
    ? String((elementMeta as any).description)
    : '';
  mountDocMetaRegion(
    owner,
    descEl,
    h(DocMetaDescription, {
      text: descText || i18n.t('picker.noDescription', undefined, I18N_BASE),
    }),
  );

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
      const controlHost = document.createElement('div');
      controlHost.style.display = 'contents';
      const changeSelect = async (value: string) => {
        docState.attrs[attrName] = {
          enabled: true,
          value,
        };
        varBucket[metaKey] = docState;
        // Instant UI sync: var@nature <-> Variables measure select.
        try {
          if (isVarRoot && normalizeAttrName(attrName) === normalizeAttrName('nature') && datasetSelectionKind === 'variable' && datasetSelectedVariable) {
            const nextNature = String(value ?? '').trim().toLowerCase();
            const row = document.querySelector(`.vars-table__row[data-var-name="${CSS.escape(String(datasetSelectedVariable))}"]`) as HTMLElement | null;
            const measureSelect = row?.querySelector('.vars-table__cell[data-column="measure"] select') as HTMLSelectElement | null;
            if (measureSelect) measureSelect.value = nextNature;
          }
          if (normalizeAttrName(attrName) === normalizeAttrName('type') && datasetSelectionKind === 'variable' && datasetSelectedVariable) {
            const xpNow = String(selectedRelXpath() || '').toLowerCase();
            if (xpNow === 'var/varformat') {
              const row = document.querySelector(`.vars-table__row[data-var-name="${CSS.escape(String(datasetSelectedVariable))}"]`) as HTMLElement | null;
              const typeSelect = row?.querySelector('.vars-table__cell[data-column="type"] select') as HTMLSelectElement | null;
              const vfType = String(value ?? '').trim().toLowerCase();
              const nodeLoc = getDocLocationByPath(getCurrentDocTreeRoot(), getDocSelectedPath());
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
        const loc = getDocLocationByPath(getCurrentDocTreeRoot(), getDocSelectedPath());
        const node: any = loc?.node;
        const v = String(value || '').trim();
        if (!v) {
          persistUiState();
          return;
        }
        await applyAttributeValue(node, xp, attrName, v);
        persistUiState();
      };
      group.grid.appendChild(label);
      group.grid.appendChild(controlHost);
      mountDocMetaRegion(
        owner,
        controlHost,
        h(DocMetaAttributeSelect, {
          attrName,
          value: currentValue,
          values,
          disabled: isElementFullyReadOnly,
          disabledTitle: 'Read-only (derived from the dataset).',
          onChange: (value) => { void changeSelect(value); },
        }),
      );
      attrFields.set(attrName, { label, input: controlHost });
      refreshAttrGroupsVisibility();
      return;
    }
    const controlHost = document.createElement('div');
    controlHost.style.display = 'contents';
    const initialValue = saved?.value || '';

    // As-you-type mirror for var@name and var@dcml <-> Variables-area inputs.
    // Backend commit still happens on change/blur via update-variable-meta.
    let attrPatchTimer: any = null;
    let pendingAttrPatchValue = initialValue;
    owner.onDispose(() => { if (attrPatchTimer) clearTimeout(attrPatchTimer); });
    const scheduleAttrUiPatch = (value: string, delayMs = 40) => {
      pendingAttrPatchValue = value;
      if (attrPatchTimer) clearTimeout(attrPatchTimer);
      attrPatchTimer = setTimeout(() => {
        if (owner.signal.aborted) return;
        try {
          const n = normalizeAttrName(attrName);
          const xpNow = String(selectedRelXpath() || '').toLowerCase();
          const isVarFormatType = n === normalizeAttrName('type') && xpNow === 'var/varformat';
          if (!isVarRoot && !isVarFormatType) return;
          if (datasetSelectionKind !== 'variable' || !datasetSelectedVariable) return;
          const varName = String(datasetSelectedVariable);
          const nextVal = String(pendingAttrPatchValue ?? '');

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
              const nodeLoc = getDocLocationByPath(getCurrentDocTreeRoot(), getDocSelectedPath());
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
    const changeText = (value: string) => {
      void (async () => {
        docState.attrs[attrName] = {
          enabled: true,
          value,
        };
        varBucket[metaKey] = docState;
        const xp = selectedRelXpath();
        if (!xp) return;
        const loc = getDocLocationByPath(getCurrentDocTreeRoot(), getDocSelectedPath());
        const node: any = loc?.node;
        const v = String(value || '').trim();
        if (!v) {
          persistUiState();
          return;
        }

        // Special case: renaming the variable must go through update-variable-meta so
        // dataset + overrides/indexes stay consistent. (Generic doc-command rename would break mapping.)
        if (isVarRoot && normalizeAttrName(attrName) === normalizeAttrName('name') && xp.toLowerCase() === 'var') {
          if (datasetSelectionKind !== 'variable' || !datasetSelectedVariable) return;
          const current = String(datasetSelectedVariable);
          let nextName = v;
          const rename = await runOwnedMutation(owner, {
            execute: () => invokeTypedMain(IpcInvoke.updateVariableMeta, current, { name: v }),
            isSuccess: (res) => !!res && typeof res === 'object' && (res as any).ok === true,
            reject: (res) => {
              const msg = (res as any)?.error || (res as any)?.reason || 'apply failed';
              try { coms.sendTo('main', 'showMessageBox', 'error', 'Update Failed', String(msg)); } catch {}
            },
            fail: () => {
              try { coms.sendTo('main', 'showMessageBox', 'error', 'Update Failed', 'apply failed'); } catch {}
            },
            commit: (res) => {
              nextName = typeof (res as any).name === 'string' ? String((res as any).name) : v;
            },
          });
          if (rename.status === 'committed') {
            const refresh = await runOwnedTask(owner, () => refreshVariableList(nextName));
            if (refresh.status !== 'completed') return;
            try { coms.send('docVarChanged'); } catch {}
          }
          persistUiState();
          return;
        }

        await applyAttributeValue(node, xp, attrName, v);
        persistUiState();
      })();
    };
    group.grid.appendChild(label);
    group.grid.appendChild(controlHost);
    mountDocMetaRegion(
      owner,
      controlHost,
      h(DocMetaAttributeText, {
        attrName,
        value: initialValue,
        disabled: isElementFullyReadOnly,
        disabledTitle: 'Read-only (derived from the dataset).',
        onInput: (value) => scheduleAttrUiPatch(value, 40),
        onChange: changeText,
      }),
    );
    attrFields.set(attrName, { label, input: controlHost });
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
      let attrOn = initiallyOn;
      const descElRow = document.createElement('div');
      descElRow.className = 'meta-leaf-attr-desc';
      descElRow.textContent = attr.description || '';

      const toggleAttr = () => {
        const next = !attrOn;
        attrOn = next;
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
          const previousState = docState.attrs[attr.name]
            ? { ...docState.attrs[attr.name] }
            : null;
          setAttrFieldVisible(attr.name, false);

          try {
            const xp = selectedRelXpath();
            if (xp) {
              const loc = getDocLocationByPath(getCurrentDocTreeRoot(), getDocSelectedPath());
              const node: any = loc?.node;
              const normalizedName = normalizeAttrName(attr.name);
              const presentInFlags = Object.entries(node?.mp?.attrs || {}).some(
                ([name, enabled]) => Boolean(enabled) && normalizeAttrName(name) === normalizedName,
              );
              const presentInValues = Object.keys(node?.mp?.attrValues || {}).some(
                (name) => normalizeAttrName(name) === normalizedName,
              );
              if (presentInFlags || presentInValues) {
                void (async () => {
                  const result = await applyCmd({ op: 'removeAttributes', xpath: xp, attrs: [attr.name] });
                  if (!result || typeof result !== 'object' || (result as any).ok !== true) {
                    if (owner.signal.aborted) return;
                    attrOn = true;
                    docState.attrs[attr.name] = previousState || {
                      enabled: true,
                      value: resolveAttributeDefault(attr),
                    };
                    setAttrFieldVisible(attr.name, true);
                    renderAttrToggle();
                    return;
                  }
                  for (const name of Object.keys(node?.mp?.attrs || {})) {
                    if (normalizeAttrName(name) === normalizedName) node.mp.attrs[name] = false;
                  }
                  for (const name of Object.keys(node?.mp?.attrValues || {})) {
                    if (normalizeAttrName(name) === normalizedName) delete node.mp.attrValues[name];
                  }
                })();
              }
            }
          } catch {}
        }
        varBucket[metaKey] = docState;
        persistUiState();
        renderAttrToggle();
      };
      const renderAttrToggle = () => {
        mountDocMetaRegion(
          owner,
          label,
          h(DocMetaAttributeToggle, {
            checked: attrOn,
            name: attr.name,
            disabled: isElementFullyReadOnly,
            onToggle: toggleAttr,
          }),
        );
      };
      renderAttrToggle();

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
    const readOnlyHost = document.createElement('div');
    readOnlyHost.style.display = 'contents';
    rightEl.appendChild(readOnlyHost);
    mountDocMetaRegion(
      owner,
      readOnlyHost,
      h(DocMetaReadOnlyNotice, {
        text: isElementFullyReadOnly
          ? 'Read-only element: this element is computed from the dataset.'
          : 'Read-only content: this element is computed from the dataset (attributes remain editable).',
      }),
    );
  }

  // Content toggle (like meta-leaf-bottom-right – drives top editor)
  const contentRow = document.createElement('label');
  contentRow.className = 'picker__checkbox picker__checkbox--inline';
  if (!isComputedContentReadOnly) {
    rightEl.appendChild(contentRow);
  }

  const toggleContent = () => {
    if (isComputedContentReadOnly) return;
    const next = !hasContent;
    hasContent = next;
    docState.hasContent = next;
    varBucket[metaKey] = docState;
    renderTopContent();
    try {
      const xp = selectedRelXpath();
      if (xp) {
        const loc = getDocLocationByPath(getCurrentDocTreeRoot(), getDocSelectedPath());
        const node: any = loc?.node;
        if (!next && node?.mp?.content) {
          void (async () => {
            const result = await applyCmd({ op: 'removeContent', xpath: xp });
            if (!result || typeof result !== 'object' || (result as any).ok !== true) {
              if (owner.signal.aborted) return;
              hasContent = true;
              docState.hasContent = true;
              varBucket[metaKey] = docState;
              renderTopContent();
              renderContentToggle();
              return;
            }
            node.mp.content = false;
            node.mp.hasTextNode = false;
          })();
        }
      }
    } catch {}
    persistUiState();
    renderContentToggle();
  };
  const renderContentToggle = () => {
    if (isComputedContentReadOnly) return;
    mountDocMetaRegion(
      owner,
      contentRow,
      h(DocMetaContentToggle, {
        checked: hasContent,
        label: i18n.t('picker.contentToggleLabel', undefined, I18N_BASE),
        onToggle: toggleContent,
      }),
    );
  };
  renderContentToggle();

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
  const examples = elementMeta && Array.isArray((elementMeta as any).examples)
    ? (elementMeta as any).examples as string[]
    : [];
  const examplesHost = document.createElement('div');
  examplesHost.style.display = 'contents';
  rightEl.appendChild(examplesHost);
  mountDocMetaRegion(
    owner,
    examplesHost,
    h(DocMetaExamples, {
      title: i18n.t('picker.scope.examples', undefined, I18N_BASE),
      examples: examples.map((example) => prettyXmlExample(example)),
      emptyText: i18n.t('picker.noExamples', undefined, I18N_BASE),
    }),
  );

  // Initial render (no content editor until toggled on)
  renderTopContent();
};
