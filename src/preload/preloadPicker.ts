import { contextBridge, ipcRenderer } from 'electron';
import i18n from '../i18n';
import { renderutils } from '../library/renderutils';

const I18N_BASE = __dirname;

const clampFontScale = (val: number): number => {
  const min = 0.7; const max = 1.4;
  const n = Number(val);
  if (!Number.isFinite(n)) return 1;
  return Math.min(max, Math.max(min, n));
};

const applyFontScale = (val: number) => {
  const n = clampFontScale(val);
  document.documentElement.style.setProperty('--font-scale', String(n));
};

const initFontScale = () => {
  ipcRenderer.invoke('get-font-scale').then((v) => applyFontScale(typeof v === 'number' ? v : 1)).catch(() => applyFontScale(1));
  ipcRenderer.on('fontScaleChanged', (_e, v: unknown) => applyFontScale(typeof v === 'number' ? v : Number(v)));
};

type SearchOptions = {
  maxResults?: number;
  includeDeprecated?: boolean;
  regex?: boolean;
  title?: boolean;
  description?: boolean;
  attributes?: boolean;
  examples?: boolean;
};

type SearchResult = any; // keep loose typing for now; main returns ElementIndexEntry + score

const ddiApi = {
  searchElements: (query: string, opts?: SearchOptions): Promise<SearchResult[]> =>
    ipcRenderer.invoke('ddi-search-elements', query, opts),
  getElement: (name: string) => ipcRenderer.invoke('ddi-get-element', name),
  insertElement: (name: string, attributes?: string[], includeValue?: boolean, allowExisting?: boolean) =>
    ipcRenderer.invoke('ddi-insert-element', name, attributes, includeValue, allowExisting),
};


// UI logic lives here to rely on renderutils directly
type PickerAttribute = { name: string; description?: string };
type PickerElement = {
  name: string;
  title?: string;
  description?: string;
  examples?: string[];
  attributes?: PickerAttribute[];
  recommended?: boolean;
  deprecated?: boolean;
  path?: string[];
  score?: number;
};

type InsertResponse = { ok: boolean; reason?: string };

const escapeHTML = (text: string): string =>
  text.replace(/[&<>"']/g, (c) => {
    switch (c) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      case "'": return '&#39;';
      default: return c;
    }
  });

  const formatPath = (entry: PickerElement): string => {
    if (entry?.path && Array.isArray(entry.path) && entry.path.length) {
      return entry.path.join(' > ');
    }
    return entry?.name ?? '';
  };

  const normalizeAttr = (name: string): string =>
    name.replace(/^xml:/i, 'xml').replace(/[^a-z0-9]+/gi, '').toLowerCase();

  const normalizeName = (name: string): string => {
    const noNs = name.includes(':') ? (name.split(':').pop() || name) : name;
    return noNs.replace(/\.\d+$/u, '');
  };

  const normalizeAttrName = (name: string): string => {
    const lower = name.toLowerCase();
    if (lower === 'xmlang' || lower === 'xml:lang') return 'xml:lang';
    if (lower === 'xsi:schemalocation' || lower === 'schemalocation') return 'schemalocation';
    return lower.replace(/[^a-z0-9]+/gi, '');
  };

const loadEntriesByNames = async (names: string[]): Promise<PickerElement[]> => {
  const out: PickerElement[] = [];
  for (const n of names) {
    try {
      const el = await ddiApi.getElement(n);
      if (el) out.push(el as PickerElement);
    } catch { /* noop */ }
  }
  return out;
};

const prettyXml = (raw: string): string => {
  const str = (raw || '').trim();
  if (!str.startsWith('<')) return raw;
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(str, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) return raw;
    const indentNode = (node: Node, depth: number, out: string[]): void => {
      const pad = '  '.repeat(depth);
      const children = Array.from(node.childNodes);
      if (node.nodeType === Node.ELEMENT_NODE) {
        const el = node as Element;
        const attrs = Array.from(el.attributes).map((a) => `${a.name}="${a.value}"`).join(' ');
        const open = attrs ? `<${el.tagName} ${attrs}>` : `<${el.tagName}>`;
        out.push(`${pad}${open}`);
        children.forEach((child) => indentNode(child, depth + 1, out));
        out.push(`${pad}</${el.tagName}>`);
      } else if (node.nodeType === Node.TEXT_NODE) {
        const text = (node.textContent || '').trim();
        if (text) out.push(`${pad}${text}`);
      }
    };
    const lines: string[] = [];
    indentNode(doc.documentElement, 0, lines);
    return lines.join('\n');
  } catch {
    return raw;
  }
};

// Initialize i18n
try {
  i18n.init(i18n.getLocale(), I18N_BASE);
} catch { /* noop */ }

ipcRenderer.on('i18nLanguageChanged', (_e, lang: unknown) => {
  try {
    i18n.setLocale(String(lang), I18N_BASE);
    i18n.translateDocument(document, I18N_BASE);
  } catch { /* noop */ }
});

window.addEventListener('DOMContentLoaded', () => {
  try { i18n.translateDocument(document, I18N_BASE); } catch { /* noop */ }
  initFontScale();
  const api = ddiApi;

  const searchInput = document.getElementById('searchInput') as HTMLInputElement | null;
  const resultsEl = document.getElementById('results') as HTMLDivElement | null;
  const detailEl = document.getElementById('detail') as HTMLDivElement | null;
  const detailEmptyEl = document.getElementById('detailEmpty') as HTMLDivElement | null;
  const insertBtn = document.getElementById('insertButton') as HTMLButtonElement | null;
  const pickerRoot = document.querySelector('.picker') as HTMLElement | null;
  const recommendedMount = document.getElementById('recommendedFirstMount');
  const scopeTitleMount = document.getElementById('scopeTitleMount');
  const scopeDescriptionMount = document.getElementById('scopeDescriptionMount');
  const scopeAttributesMount = document.getElementById('scopeAttributesMount');
  const scopeExamplesMount = document.getElementById('scopeExamplesMount');

  const recommendedChecked = { value: true };
  const scopeChecked = {
    title: true,
    description: true,
    attributes: true,
    examples: true,
  };

  const recommendedVisual = recommendedMount ? renderutils.makeCheckbox(recommendedChecked.value) : null;
  if (recommendedVisual && recommendedMount && recommendedMount.parentElement) {
    recommendedVisual.id = 'recommendedFirst';
    recommendedVisual.style.setProperty('background', 'var(--active-color)');
    recommendedMount.replaceWith(recommendedVisual);
  }

  const scopeMountsReady = scopeTitleMount && scopeDescriptionMount && scopeAttributesMount && scopeExamplesMount;

  if (!api || !searchInput || !resultsEl || !detailEl || !detailEmptyEl || !recommendedVisual || !insertBtn || !scopeMountsReady) {
    console.error('Picker bootstrap failed: missing API or DOM');
    return;
  }

  let lastQuery = '';
  let debounceTimer: number | undefined;
  let selectedAttributes = new Set<string>();
  let selectedAttributesNorm = new Set<string>();
  let selectedElement: PickerElement | null = null;
  let includeContent = false;
  let childMode = false;
  let attrMode = false;
  let allowExisting = false;
  let contentToggleEl: HTMLElement | null = null;
  let attrOrder: string[] = [];
  let globalAttributes: Record<string, any> | null = null;

  const syncRecommendedVisual = () => {
    if (recommendedChecked.value) {
      recommendedVisual.setAttribute('aria-checked', 'true');
      recommendedVisual.style.setProperty('background', 'var(--active-color)');
      recommendedVisual.setAttribute('data-fill', 'true');
    } else {
      recommendedVisual.setAttribute('aria-checked', 'false');
      recommendedVisual.style.setProperty('background', '#fff');
      recommendedVisual.setAttribute('data-fill', 'false');
    }
  };

  const scopeLabelEls: Record<keyof typeof scopeChecked, HTMLElement | null> = {
    title: document.getElementById('scopeTitleLabel'),
    description: document.getElementById('scopeDescriptionLabel'),
    attributes: document.getElementById('scopeAttributesLabel'),
    examples: document.getElementById('scopeExamplesLabel'),
  };
  const scopeVisuals: Partial<Record<keyof typeof scopeChecked, HTMLElement>> = {};

  const syncScopeVisual = (key: keyof typeof scopeChecked, el: HTMLElement) => {
    const on = scopeChecked[key];
    el.setAttribute('aria-checked', on ? 'true' : 'false');
    if (on) {
      el.style.setProperty('background', 'var(--active-color)');
      el.setAttribute('data-fill', 'true');
    } else {
      el.style.setProperty('background', '#fff');
      el.setAttribute('data-fill', 'false');
    }
  };

  const toggleScope = (key: keyof typeof scopeChecked) => {
    scopeChecked[key] = !scopeChecked[key];
    const el = document.getElementById(`scope-${key}`) as HTMLElement | null;
    if (el) syncScopeVisual(key, el);
    if (!childMode) doSearch();
  };

  const installScopeCheckbox = (key: keyof typeof scopeChecked, mount: HTMLElement | null) => {
    if (!mount) return;
    const cb = renderutils.makeCheckbox(scopeChecked[key]);
    cb.id = `scope-${key}`;
    cb.addEventListener('click', () => toggleScope(key));
    cb.addEventListener('keydown', (ev) => {
      if (ev.key === ' ' || ev.key === 'Enter') { ev.preventDefault(); toggleScope(key); }
    });
    if (mount.parentElement) mount.replaceWith(cb);
    const label = scopeLabelEls[key];
    if (label) label.addEventListener('click', () => toggleScope(key));
    scopeVisuals[key] = cb;
    syncScopeVisual(key, cb);
  };

  installScopeCheckbox('title', scopeTitleMount);
  installScopeCheckbox('description', scopeDescriptionMount);
  installScopeCheckbox('attributes', scopeAttributesMount);
  installScopeCheckbox('examples', scopeExamplesMount);

  const showToast = (text: string) => {
    const toast = document.createElement('div');
    toast.className = 'picker__toast';
    toast.textContent = text;
    document.body.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add('is-visible'));
    setTimeout(() => {
      toast.classList.remove('is-visible');
      setTimeout(() => toast.remove(), 300);
    }, 1800);
  };

  // After initial wiring, focus search box shortly after window becomes active
  try {
    setTimeout(() => {
      try {
        searchInput.focus();
        searchInput.select();
      } catch { /* noop */ }
    }, 250);
  } catch { /* noop */ }

  // Fetch global attribute specs once picker loads
  ipcRenderer.invoke('get-ddi-global-attributes').then((globals) => {
    if (globals && typeof globals === 'object') {
      globalAttributes = globals as Record<string, any>;
    }
  }).catch(() => { /* noop */ });

  const renderDetail = (entry: PickerElement | null) => {
    selectedElement = entry;
    if (!attrMode) {
      selectedAttributes = new Set<string>();
      selectedAttributesNorm = new Set<string>();
      includeContent = Boolean(entry && (entry as any).value !== undefined && (entry as any).value !== null);
      attrOrder = entry?.attributes ? entry.attributes.map((a) => a.name).filter(Boolean) : [];
    }
    contentToggleEl = null;
    // try { console.log('[Picker] renderDetail includeContent init', includeContent, 'entry.value', (entry as any)?.value); } catch { /* noop */ }
    if (!entry) {
      detailEl.innerHTML = '';
      detailEmptyEl.classList.remove('hidden');
      insertBtn.disabled = true;
      return;
    }
    insertBtn.disabled = false;
    detailEmptyEl.classList.add('hidden');
    const noAttrsText = i18n.t('picker.noAttributes', undefined, I18N_BASE);
    const isRootCodeBook = typeof entry.name === 'string'
      && normalizeName(entry.name).toLowerCase() === 'codebook';
    const perElementAttrs = (entry.attributes || []) as PickerAttribute[];
    let globalSpecs = (!globalAttributes || isRootCodeBook)
      ? [] as PickerAttribute[]
      : Object.entries(globalAttributes as Record<string, any>).map(([k, v]) => {
          let desc = '';
          if (v && typeof v === 'object' && 'description' in (v as any)) {
            const raw = (v as any).description;
            if (Array.isArray(raw)) {
              desc = raw.map((d: unknown) => (typeof d === 'string' ? d : String(d))).join(' ');
            } else if (typeof raw === 'string') {
              desc = raw;
            }
          }
          return { name: k, description: desc } as PickerAttribute;
        });

    if (globalSpecs.length && perElementAttrs.length) {
      const perElementNames = new Set(
        perElementAttrs.map((a) => normalizeAttrName(a.name)),
      );
      globalSpecs = globalSpecs.filter(
        (g) => !perElementNames.has(normalizeAttrName(g.name)),
      );
    }

    const renderAttrGroupHtml = (attrs: PickerAttribute[], heading: string): string => {
      if (!attrs.length) return '';
      const body = attrs.map((a) =>
        `<label class="picker__attr">
          <span class="picker__attr-check" data-attr="${escapeHTML(a.name)}"></span>
          <span class="picker__attr-name">${escapeHTML(a.name)}</span><br>
          <span class="picker__attr-desc">${escapeHTML(a.description || '')}</span>
        </label>`
      ).join('');
      return `
        <div class="picker__section-subtitle">${escapeHTML(heading)}</div>
        <div class="picker__body">${body}</div>
      `;
    };

    const attrsElementHeading = i18n.t('page.metadata.elementAttributes', undefined, I18N_BASE);
    const attrsGlobalHeading = i18n.t('page.metadata.globalAttributes', undefined, I18N_BASE);

    let attrsHtml = '';
    attrsHtml += renderAttrGroupHtml(perElementAttrs, attrsElementHeading);
    if (!isRootCodeBook) {
      attrsHtml += renderAttrGroupHtml(globalSpecs, attrsGlobalHeading);
    }
    if (!attrsHtml.trim()) {
      attrsHtml = `<div class="picker__muted">${escapeHTML(noAttrsText)}</div>`;
    }

    const noExamplesText = i18n.t('picker.noExamples', undefined, I18N_BASE);
    const examples = (entry.examples || []).map((ex) => {
      const formatted = prettyXml(ex);
      return `<pre class="picker__example">${escapeHTML(formatted)}</pre>`;
    }).join('') || `<div class="picker__muted">${escapeHTML(noExamplesText)}</div>`;

    // Reuse scope labels for section headings to avoid duplicate translations
    const descTitle = i18n.t('picker.scope.description', undefined, I18N_BASE);
    const attrsTitle = i18n.t('picker.scope.attributes', undefined, I18N_BASE);
    const examplesTitle = i18n.t('picker.scope.examples', undefined, I18N_BASE);
    const noDescText = i18n.t('picker.noDescription', undefined, I18N_BASE);

    detailEl.innerHTML = `
      <div class="picker__detail-header">
        <div>
          <div class="picker__detail-name">${escapeHTML(entry.name)}</div>
          <div class="picker__detail-title">${escapeHTML(entry.title || '')}</div>
          <div class="picker__detail-path">${escapeHTML(formatPath(entry))}</div>
        </div>
        <div class="picker__badges">
          ${entry.recommended ? '<span class="picker__badge picker__badge--ok">Recommended</span>' : ''}
          ${entry.deprecated ? '<span class="picker__badge picker__badge--warn">Deprecated</span>' : ''}
        </div>
      </div>
      <div class="picker__section">
        <label class="picker__checkbox">
          <span id="contentToggle" class="picker__attr-check"></span>
          <span class="picker__checkbox-label">${escapeHTML(i18n.t('picker.contentToggleLabel', undefined, I18N_BASE))}</span>
        </label>
      </div>
      <div class="picker__section">
        <div class="picker__section-title">${escapeHTML(descTitle)}</div>
        <div class="picker__body">${escapeHTML(entry.description || noDescText)}</div>
      </div>
      <div class="picker__section">
        <div class="picker__section-title">${escapeHTML(attrsTitle)}</div>
        ${attrsHtml}
      </div>
      <div class="picker__section">
        <div class="picker__section-title">${escapeHTML(examplesTitle)}</div>
        <div class="picker__body">${examples}</div>
      </div>
    `;

    detailEl.querySelectorAll<HTMLElement>('.picker__attr-check[data-attr]').forEach((placeholder) => {
      const attr = placeholder.getAttribute('data-attr') || '';
      const cb = renderutils.makeCheckbox(false);
      cb.classList.add('picker__attr-check');
      cb.setAttribute('data-attr', attr);
      const attrNorm = normalizeAttr(attr);
      const prechecked = selectedAttributes.has(attr) || selectedAttributesNorm.has(attrNorm);
      cb.setAttribute('aria-checked', prechecked ? 'true' : 'false');
      const sync = () => {
        const isChecked = cb.getAttribute('aria-checked') === 'true';
        if (!attr) return;
        if (isChecked) selectedAttributes.add(attr);
        else selectedAttributes.delete(attr);
        if (isChecked) selectedAttributesNorm.add(attrNorm);
        else selectedAttributesNorm.delete(attrNorm);
      };
      cb.addEventListener('click', () => {
        const isChecked = cb.getAttribute('aria-checked') === 'true';
        cb.setAttribute('aria-checked', isChecked ? 'false' : 'true');
        sync();
      });
      cb.addEventListener('keydown', (ev) => {
        if (ev.key === ' ' || ev.key === 'Enter') {
          ev.preventDefault();
          const isChecked = cb.getAttribute('aria-checked') === 'true';
          cb.setAttribute('aria-checked', isChecked ? 'false' : 'true');
          sync();
        }
      });
      placeholder.replaceWith(cb);
    });
    const contentTogglePlaceholder = detailEl.querySelector('#contentToggle') as HTMLElement | null;
    if (contentTogglePlaceholder) {
      // try { console.log('[Picker] content toggle placeholder found'); } catch { /* noop */ }
      const cb = renderutils.makeCheckbox(includeContent);
      cb.id = 'contentToggle';
      cb.setAttribute('aria-checked', includeContent ? 'true' : 'false');
      cb.classList.add('picker__content-toggle');
      cb.classList.add('picker__attr-check');
      const sync = () => {
        includeContent = cb.getAttribute('aria-checked') === 'true';
        // try { console.log('[Picker] content toggle sync ->', includeContent); } catch { /* noop */ }
      };
      cb.addEventListener('click', () => {
        const isChecked = cb.getAttribute('aria-checked') === 'true';
        cb.setAttribute('aria-checked', isChecked ? 'false' : 'true');
        sync();
      });
      cb.addEventListener('keydown', (ev) => {
        if (ev.key === ' ' || ev.key === 'Enter') {
          ev.preventDefault();
          const isChecked = cb.getAttribute('aria-checked') === 'true';
          cb.setAttribute('aria-checked', isChecked ? 'false' : 'true');
          sync();
        }
      });
      contentTogglePlaceholder.replaceWith(cb);
      contentToggleEl = cb;
      const label = cb.parentElement?.querySelector('.picker__checkbox-label');
      if (label) {
        label.addEventListener('click', (e) => {
          e.preventDefault();
          cb.click();
        });
      }
    } else {
      // try { console.warn('[Picker] contentToggle placeholder not found'); } catch { /* noop */ }
    }
  };

  let selectedRow: HTMLElement | null = null;

  const setSelectedRow = (row: HTMLElement | null, item: PickerElement | null) => {
    if (selectedRow) {
      selectedRow.classList.remove('is-selected');
      selectedRow.removeAttribute('aria-selected');
    }
    selectedRow = row;
    if (selectedRow) {
      selectedRow.classList.add('is-selected');
      selectedRow.setAttribute('aria-selected', 'true');
    }
    renderDetail(item);
  };

  const renderResults = (list: PickerElement[]) => {
    resultsEl.innerHTML = '';
    if (!list || list.length === 0) {
      resultsEl.innerHTML = '<div class="picker__empty" data-i18n="picker.noResults"></div>';
      try { i18n.translateDocument(resultsEl as unknown as Document, I18N_BASE); } catch { /* noop */ }
      selectedRow = null;
      renderDetail(null);
      return;
    }

    const withIndex = list.map((item, idx) => ({ item, idx }));
    const ordered = recommendedChecked.value
      ? withIndex.sort((a, b) => {
          const rec = Number(Boolean(b.item.recommended)) - Number(Boolean(a.item.recommended));
          if (rec !== 0) return rec;
          const scoreDiff = (b.item.score ?? 0) - (a.item.score ?? 0);
          if (scoreDiff !== 0) return scoreDiff;
          return a.idx - b.idx;
        }).map((x) => x.item)
      : list;

    const frag = document.createDocumentFragment();
    ordered.forEach((item) => {
      const row = document.createElement('div');
      row.className = 'picker__row';
      row.innerHTML = `
        <div class="picker__row-main">
          <div class="picker__row-name">${escapeHTML(item.name)}</div>
          <div class="picker__row-title">${escapeHTML(item.title || '')}</div>
          <div class="picker__row-path">${escapeHTML(formatPath(item))}</div>
        </div>
        <div class="picker__row-meta">
          ${item.recommended ? '<span class="picker__badge picker__badge--ok">Recommended</span>' : ''}
          ${item.deprecated ? '<span class="picker__badge picker__badge--warn">Deprecated</span>' : ''}
        </div>
      `;
      row.addEventListener('click', () => setSelectedRow(row, item));
      frag.appendChild(row);
    });
    resultsEl.appendChild(frag);
    setSelectedRow(resultsEl.firstElementChild as HTMLElement | null, ordered[0] ?? null);
  };

  const doSearch = async () => {
    const query = searchInput.value.trim();
    lastQuery = query;
    if (!query) {
      resultsEl.innerHTML = '<div class="picker__empty"></div>';
      renderDetail(null);
      return;
    }
    resultsEl.innerHTML = '<div class="picker__empty" data-i18n="picker.searching"></div>';
    try { i18n.translateDocument(resultsEl as unknown as Document, I18N_BASE); } catch { /* noop */ }
    try {
      const opts: SearchOptions = {
        includeDeprecated: false,
        maxResults: 50,
        regex: true,
        title: scopeChecked.title,
        description: scopeChecked.description,
        attributes: scopeChecked.attributes,
        examples: scopeChecked.examples,
      };
      const res = await api.searchElements(query, opts);
      if (query !== lastQuery) return; // stale
      renderResults(res);
    } catch (err) {
      console.error(err);
      resultsEl.innerHTML = '<div class="picker__empty" data-i18n="picker.searchFailed"></div>';
      try { i18n.translateDocument(resultsEl as unknown as Document, I18N_BASE); } catch { /* noop */ }
    }
  };

  const scheduleSearch = () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = window.setTimeout(doSearch, 200);
  };

  searchInput.addEventListener('input', scheduleSearch);
  searchInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      doSearch();
    }
  });

  const toggleRecommended = () => {
    recommendedChecked.value = !recommendedChecked.value;
    syncRecommendedVisual();
    doSearch();
  };
  recommendedVisual.addEventListener('click', () => toggleRecommended());
  recommendedVisual.addEventListener('keydown', (ev) => {
    if (ev.key === ' ' || ev.key === 'Enter') {
      ev.preventDefault();
      toggleRecommended();
    }
  });

  insertBtn.addEventListener('click', async () => {
    if (!selectedElement) return;
    try {
      if (!contentToggleEl) contentToggleEl = document.getElementById('contentToggle');
      const aria = contentToggleEl?.getAttribute('aria-checked');
      includeContent = aria === 'true';
      let orderedAttrs = Array.from(selectedAttributes);
      if (attrOrder.length) {
        const selectedSet = new Set(selectedAttributes);
        const ordered = attrOrder.filter((a) => selectedSet.has(a));
        const leftovers = orderedAttrs.filter((a) => !selectedSet.has(a));
        orderedAttrs = ordered.concat(leftovers);
      }
      try { console.log('[Picker] insert click includeContent', includeContent, 'aria', aria, 'ordered attrs', orderedAttrs, 'allowExisting', allowExisting); } catch { /* noop */ }
      const res = await api.insertElement(selectedElement.name, orderedAttrs, includeContent, allowExisting);

      if (res && res.ok) {
        showToast(i18n.t('picker.toast.inserted', undefined, I18N_BASE));
        try { ipcRenderer.send('send-to', 'main', 'closePicker'); } catch { /* noop */ }
      } else if (res && res.reason === 'exists') {
        showToast(i18n.t('picker.toast.exists', undefined, I18N_BASE));
      } else {
        showToast(i18n.t('picker.toast.notAvailable', undefined, I18N_BASE));
      }
    } catch {
      showToast(i18n.t('picker.toast.failed', undefined, I18N_BASE));
    }
  });

  ipcRenderer.on('pickerOptions', async (_e, payload: any) => {
    const mode = payload?.mode;
    if (mode === 'children') {
      attrMode = false;
      childMode = true;
      allowExisting = false;
      attrOrder = [];
      pickerRoot?.classList.add('picker--child-mode');
      pickerRoot?.classList.remove('picker--attr-mode');
      const names = Array.isArray(payload?.children) ? payload.children.filter((n: any) => typeof n === 'string') as string[] : [];
      const entries = await loadEntriesByNames(names);
      renderResults(entries);
      includeContent = false;
    } else if (mode === 'attributes') {
      attrMode = true;
      childMode = false;
      allowExisting = true;
      attrOrder = [];
      pickerRoot?.classList.add('picker--attr-mode');
      pickerRoot?.classList.remove('picker--child-mode');
      const elementName = typeof payload?.element === 'string' ? payload.element : '';
      const available = Array.isArray(payload?.available)
        ? (payload.available as any[])
            .map((n: unknown) => {
              if (typeof n === 'string') return { name: n, description: '' };
              const obj = n as any;
              const nm = typeof obj?.name === 'string' ? obj.name : '';
              const desc = typeof obj?.description === 'string' ? obj.description : '';
              return nm ? { name: nm, description: desc } : null;
            })
            .filter((n): n is { name: string; description: string } => !!n)
        : [];
      attrOrder = available.map((a) => a.name);
      const selected = Array.isArray(payload?.selected) ? payload.selected.filter((n: any) => typeof n === 'string') as string[] : [];
      selectedAttributes = new Set(selected);
      selectedAttributesNorm = new Set(selected.map((s) => normalizeAttr(s)));
      includeContent = Boolean(payload?.hasValue);
      let baseMeta: PickerElement | null = null;
      if (elementName) {
        try { baseMeta = await api.getElement(elementName) as PickerElement; } catch { baseMeta = null; }
      }
      try {
        console.log('[Picker] attrs mode payload', {
          elementName,
          includeContent,
          available,
          selected,
          payload,
        });
      } catch { /* noop */ }
      const entry: PickerElement = {
        name: elementName || 'Attributes',
        title: baseMeta?.title || elementName || '',
        description: baseMeta?.description || '',
        examples: baseMeta?.examples || [],
        attributes: available.map((a) => ({ name: a.name, description: a.description || '' })),
        recommended: false,
        deprecated: false,
        path: baseMeta?.path || [],
      };
      renderResults([entry]);
      setSelectedRow(resultsEl.firstElementChild as HTMLElement | null, entry);
      // Auto-check selected attributes
      detailEl.querySelectorAll<HTMLElement>('.picker__attr-check[data-attr]').forEach((el) => {
        const attr = el.getAttribute('data-attr') || '';
        const isOn = selectedAttributes.has(attr);
        el.setAttribute('aria-checked', isOn ? 'true' : 'false');
        if (isOn) el.classList.add('is-checked'); else el.classList.remove('is-checked');
      });
      // Ensure content toggle reflects includeContent
      const toggle = detailEl.querySelector<HTMLElement>('#contentToggle');
      if (toggle) toggle.setAttribute('aria-checked', includeContent ? 'true' : 'false');
    }
  });

  syncRecommendedVisual();
  resultsEl.innerHTML = `
    <div class="picker__empty">
      <div data-i18n="picker.searchHint.main"></div>
      <div data-i18n="picker.searchHint.examples"></div>
    </div>
  `;
  try { i18n.translateDocument(resultsEl as unknown as Document, I18N_BASE); } catch { /* noop */ }
});
