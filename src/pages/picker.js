// Minimal DDI element picker renderer
(function () {
  window.addEventListener('DOMContentLoaded', () => {
    const api = (window && window.ddiPicker) || null;
    const searchInput = document.getElementById('searchInput');
    const searchButton = document.getElementById('searchButton');
    const resultsEl = document.getElementById('results');
    const detailEl = document.getElementById('detail');
    const detailEmptyEl = document.getElementById('detailEmpty');
    const includeDeprecated = document.getElementById('includeDeprecated');

    if (!searchInput || !searchButton || !resultsEl || !detailEl || !detailEmptyEl || !includeDeprecated) {
      console.error('Picker bootstrap failed: missing DOM elements');
      return;
    }

    if (!api) {
      console.error('Picker preload API missing (ddiPicker not found)');
      resultsEl.innerHTML = '<div class="picker__empty">Search API is unavailable. Please reopen the picker after the app finishes loading.</div>';
      detailEl.innerHTML = '';
      detailEmptyEl.classList.add('hidden');
      searchButton.setAttribute('disabled', 'disabled');
      searchInput.setAttribute('disabled', 'disabled');
      return;
    }

  let lastQuery = '';
  let debounceTimer = null;

  const escapeHTML = (text) => {
    return text.replace(/[&<>"']/g, (c) => {
      switch (c) {
        case '&': return '&amp;';
        case '<': return '&lt;';
        case '>': return '&gt;';
        case '"': return '&quot;';
        case "'": return '&#39;';
        default: return c;
      }
    });
  };

  const formatPath = (entry) => {
    if (entry?.path && Array.isArray(entry.path) && entry.path.length) {
      return entry.path.join(' > ');
    }
    return entry?.name ?? '';
  };

  const renderDetail = (entry) => {
    if (!entry) {
      detailEl.innerHTML = '';
      detailEmptyEl.classList.remove('hidden');
      return;
    }
    detailEmptyEl.classList.add('hidden');
    const attrs = (entry.attributes || []).map((a) =>
      `<div class="picker__attr"><span class="picker__attr-name">${escapeHTML(a.name)}</span>${a.description ? `<span class="picker__attr-desc">${escapeHTML(a.description)}</span>` : ''}</div>`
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
        <div class="picker__section-title">Description</div>
        <div class="picker__body">${escapeHTML(entry.description || 'No description')}</div>
      </div>
      <div class="picker__section">
        <div class="picker__section-title">Attributes</div>
        <div class="picker__body">${attrs}</div>
      </div>
      <div class="picker__section">
        <div class="picker__section-title">Examples</div>
        <div class="picker__body">${examples}</div>
      </div>
    `;
  };

  const renderResults = (list) => {
    resultsEl.innerHTML = '';
    if (!list || list.length === 0) {
      resultsEl.innerHTML = '<div class="picker__empty">No results.</div>';
      renderDetail(null);
      return;
    }

    const frag = document.createDocumentFragment();
    list.forEach((item) => {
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
          <button class="picker__link" data-action="preview">Preview</button>
          <button class="picker__primary" data-action="insert">Insert</button>
        </div>
      `;

      row.querySelectorAll('button').forEach((btn) => {
        btn.addEventListener('click', async (ev) => {
          const action = (ev.currentTarget as HTMLElement)?.getAttribute('data-action');
          if (action === 'preview') {
            renderDetail(item);
          } else if (action === 'insert') {
            try {
              const res = await api.insertElement(item.name);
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
          }
        });
      });

      row.addEventListener('click', (ev) => {
        if ((ev.target as HTMLElement).tagName.toLowerCase() === 'button') return;
        renderDetail(item);
      });

      frag.appendChild(row);
    });
    resultsEl.appendChild(frag);
    renderDetail(list[0]);
  };

  const showToast = (text) => {
    const toast = document.createElement('div');
    toast.className = 'picker__toast';
    toast.textContent = text;
    document.body.appendChild(toast);
    setTimeout(() => toast.classList.add('is-visible'), 10);
    setTimeout(() => {
      toast.classList.remove('is-visible');
      setTimeout(() => toast.remove(), 300);
    }, 1800);
  };

  const doSearch = async () => {
    const query = searchInput.value.trim();
    lastQuery = query;
    if (!query) {
      resultsEl.innerHTML = '<div class="picker__empty">Type to search for DDI elements.</div>';
      renderDetail(null);
      return;
    }
    resultsEl.innerHTML = '<div class="picker__empty">Searching…</div>';
    try {
      const opts = { includeDeprecated: !!includeDeprecated.checked, maxResults: 50 };
      const res = await api.searchElements(query, opts);
      if (query !== lastQuery) return; // stale
      renderResults(res);
    } catch (err) {
      console.error(err);
      resultsEl.innerHTML = '<div class="picker__empty">Search failed.</div>';
    }
  };

  const scheduleSearch = () => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(doSearch, 200);
  };

  searchInput.addEventListener('input', scheduleSearch);
  searchInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      doSearch();
    }
  });
  searchButton.addEventListener('click', doSearch);
  includeDeprecated.addEventListener('change', doSearch);

  // Initial hint
  resultsEl.innerHTML = '<div class="picker__empty">Type to search for DDI elements (e.g., "sampling", "weight", "universe").</div>';
  });
})();
