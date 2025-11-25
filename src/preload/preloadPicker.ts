import { contextBridge, ipcRenderer } from 'electron';
import { renderutils } from '../library/renderutils';

type SearchOptions = {
  maxResults?: number;
  includeDeprecated?: boolean;
  regex?: boolean;
};

type SearchResult = any; // keep loose typing for now; main returns ElementIndexEntry + score

const ddiApi = {
  searchElements: (query: string, opts?: SearchOptions): Promise<SearchResult[]> =>
    ipcRenderer.invoke('ddi-search-elements', query, opts),
  getElement: (name: string) => ipcRenderer.invoke('ddi-get-element', name),
  insertElement: (name: string, attributes?: string[], includeValue?: boolean) =>
    ipcRenderer.invoke('ddi-insert-element', name, attributes, includeValue),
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

window.addEventListener('DOMContentLoaded', () => {
  const api = ddiApi;

  const searchInput = document.getElementById('searchInput') as HTMLInputElement | null;
  const resultsEl = document.getElementById('results') as HTMLDivElement | null;
  const detailEl = document.getElementById('detail') as HTMLDivElement | null;
  const detailEmptyEl = document.getElementById('detailEmpty') as HTMLDivElement | null;
  const insertBtn = document.getElementById('insertButton') as HTMLButtonElement | null;
  const recommendedMount = document.getElementById('recommendedFirstMount');

  const recommendedChecked = { value: true };
  const makeCheckbox = (checked: boolean) => {
    try { return renderutils.makeCheckbox(checked); } catch {
      const cb = document.createElement('div');
      cb.className = 'custom-checkbox';
      cb.setAttribute('role', 'checkbox');
      cb.tabIndex = 0;
      cb.setAttribute('aria-checked', checked ? 'true' : 'false');
      return cb;
    }
  };
  const recommendedVisual = recommendedMount ? makeCheckbox(recommendedChecked.value) : null;
  if (recommendedVisual && recommendedMount && recommendedMount.parentElement) {
    recommendedVisual.id = 'recommendedFirst';
    recommendedVisual.style.setProperty('background', 'var(--active-color)');
    recommendedMount.replaceWith(recommendedVisual);
  }

  if (!api || !searchInput || !resultsEl || !detailEl || !detailEmptyEl || !recommendedVisual || !insertBtn) {
    console.error('Picker bootstrap failed: missing API or DOM');
    return;
  }

  let lastQuery = '';
  let debounceTimer: number | undefined;
  let selectedAttributes = new Set<string>();
  let selectedElement: PickerElement | null = null;
  let includeContent = true;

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

  const renderDetail = (entry: PickerElement | null) => {
    selectedElement = entry;
    selectedAttributes = new Set<string>();
    if (!entry) {
      detailEl.innerHTML = '';
      detailEmptyEl.classList.remove('hidden');
      insertBtn.disabled = true;
      return;
    }
    insertBtn.disabled = false;
    detailEmptyEl.classList.add('hidden');
    const attrsHtml = (entry.attributes || []).map((a) =>
      `<label class="picker__attr">
        <span class="picker__attr-check" data-attr="${escapeHTML(a.name)}"></span>
        <span class="picker__attr-name">${escapeHTML(a.name)}</span><br>
        <span class="picker__attr-desc">${escapeHTML(a.description || '')}</span>
      </label>`
    ).join('') || '<div class="picker__muted">No attributes</div>';

    const examples = (entry.examples || []).map((ex) => `<pre class="picker__example">${escapeHTML(ex)}</pre>`).join('') || '<div class="picker__muted">No examples</div>';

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
          <span class="picker__checkbox-label">This element has editable content</span>
        </label>
      </div>
      <div class="picker__section">
        <div class="picker__section-title">Description</div>
        <div class="picker__body">${escapeHTML(entry.description || 'No description')}</div>
      </div>
      <div class="picker__section">
        <div class="picker__section-title">Attributes</div>
        <div class="picker__body">${attrsHtml}</div>
      </div>
      <div class="picker__section">
        <div class="picker__section-title">Examples</div>
        <div class="picker__body">${examples}</div>
      </div>
    `;

    detailEl.querySelectorAll<HTMLElement>('.picker__attr-check').forEach((placeholder) => {
      const attr = placeholder.getAttribute('data-attr') || '';
      const cb = makeCheckbox(false);
      cb.classList.add('picker__attr-check');
      cb.setAttribute('data-attr', attr);
      cb.setAttribute('aria-checked', 'false');
      const sync = () => {
        const isChecked = cb.getAttribute('aria-checked') === 'true';
        if (!attr) return;
        if (isChecked) selectedAttributes.add(attr);
        else selectedAttributes.delete(attr);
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
      const cb = makeCheckbox(includeContent);
      cb.classList.add('picker__attr-check');
      const sync = () => { includeContent = cb.getAttribute('aria-checked') === 'true'; };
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
    }
  };

  const renderResults = (list: PickerElement[]) => {
    resultsEl.innerHTML = '';
    if (!list || list.length === 0) {
      resultsEl.innerHTML = '<div class="picker__empty">No results.</div>';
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
      row.addEventListener('click', () => renderDetail(item));
      frag.appendChild(row);
    });
    resultsEl.appendChild(frag);
    renderDetail(ordered[0] ?? null);
  };

  const doSearch = async () => {
    const query = searchInput.value.trim();
    lastQuery = query;
    if (!query) {
      resultsEl.innerHTML = '<div class="picker__empty"></div>';
      renderDetail(null);
      return;
    }
    resultsEl.innerHTML = '<div class="picker__empty">Searching…</div>';
    try {
      const opts: SearchOptions = { includeDeprecated: false, maxResults: 50, regex: true };
      const res = await api.searchElements(query, opts);
      if (query !== lastQuery) return; // stale
      renderResults(res);
    } catch (err) {
      console.error(err);
      resultsEl.innerHTML = '<div class="picker__empty">Search failed.</div>';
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
      const res = await api.insertElement(selectedElement.name, Array.from(selectedAttributes), includeContent);
      if (res && res.ok) {
        showToast('Element inserted');
      } else if (res && res.reason === 'exists') {
        showToast('Element already exists; focusing it.');
      } else {
        showToast('Insert not available yet.');
      }
    } catch {
      showToast('Insert failed.');
    }
  });

  syncRecommendedVisual();
  resultsEl.innerHTML = '<div class="picker__empty">Type to search for DDI elements (e.g., "sampling", "weight", "universe").</div>';
});
