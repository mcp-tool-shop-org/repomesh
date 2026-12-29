// Polite ARIA live-region announcer for dynamic UI updates (copy, sort, filter, timeline).
function announce(message) {
  let region = document.getElementById('live-status');
  if (!region) {
    region = document.createElement('div');
    region.id = 'live-status';
    region.className = 'sr-only';
    region.setAttribute('role', 'status');
    region.setAttribute('aria-live', 'polite');
    region.setAttribute('aria-atomic', 'true');
    document.body.appendChild(region);
  }
  region.textContent = '';
  if (typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(() => { region.textContent = message; });
  } else {
    region.textContent = message;
  }
}

// Copy-to-clipboard for code blocks and timeline pill toggles
document.addEventListener('click', (e) => {
  const copyBtn = e.target.closest ? e.target.closest('.copy-btn') : null;
  if (copyBtn) {
    const pre = copyBtn.closest('.copy-wrap')?.querySelector('pre');
    if (!pre) return;
    const text = pre.textContent.trim();
    const label = copyBtn.getAttribute('aria-label') || 'command';
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(text).then(() => {
        const orig = copyBtn.textContent;
        copyBtn.textContent = 'Copied!';
        announce(`Copied to clipboard: ${label.replace(/^Copy\s+/i, '')}`);
        setTimeout(() => { copyBtn.textContent = orig; }, 1500);
      }).catch(() => {
        announce('Unable to copy to clipboard.');
      });
    }
    return;
  }

  // Timeline pill → detail drawer
  const pill = e.target.closest ? e.target.closest('.timeline-pill') : null;
  if (pill) {
    const detail = document.getElementById('timeline-detail');
    if (!detail) return;
    const data = pill.getAttribute('data-detail') || '';
    const pillId = pill.getAttribute('data-pill-id') || pill.textContent.trim();
    const label = pill.getAttribute('aria-label') || pill.textContent.trim();
    const isSameOpen = !detail.hidden && detail.dataset.active === pillId;

    document.querySelectorAll('.timeline-pill').forEach((p) => {
      p.classList.remove('pill-active');
      p.setAttribute('aria-expanded', 'false');
    });

    if (!isSameOpen) {
      detail.textContent = data;
      detail.hidden = false;
      detail.dataset.active = pillId;
      pill.classList.add('pill-active');
      pill.setAttribute('aria-expanded', 'true');
      announce(`Showing details for ${label}`);
    } else {
      detail.hidden = true;
      detail.dataset.active = '';
      announce(`Closed details for ${label}`);
    }
  }
});

// ---------------------------------------------------------------------------
// FC9 — /repos browse: client-side search / filter / sort (vanilla JS, no deps).
// Operates on the server-rendered <tr class="repo-row"> rows via their data-*
// attributes. The page works fully with JS disabled; this only enhances it.
// ---------------------------------------------------------------------------
(function () {
  const table = document.getElementById('repos-table');
  if (!table) return; // only on /repos
  const tbody = document.getElementById('repos-tbody');
  const search = document.getElementById('repo-search');
  const emptyMsg = document.getElementById('repos-empty');
  const filters = Array.from(document.querySelectorAll('[data-filter]'));
  const allRows = Array.from(tbody.querySelectorAll('tr.repo-row'));

  let sortKey = null;
  let sortDir = 1; // 1 asc, -1 desc
  let filterAnnounceTimer = null;

  function rowVal(tr, key) {
    return tr.getAttribute('data-' + key) || '';
  }

  function applyFilters(announceNow) {
    const q = (search && search.value || '').trim().toLowerCase();
    let visible = 0;
    for (const tr of allRows) {
      let show = true;
      // text search across repo + version
      if (q) {
        const hay = (rowVal(tr, 'repo') + ' ' + rowVal(tr, 'version')).toLowerCase();
        if (!hay.includes(q)) show = false;
      }
      // dropdown filters (exact match on the data-* attr)
      if (show) {
        for (const f of filters) {
          const key = f.getAttribute('data-filter');
          const want = f.value;
          if (want !== '' && rowVal(tr, key) !== want) { show = false; break; }
        }
      }
      tr.hidden = !show;
      if (show) visible++;
    }
    if (emptyMsg) emptyMsg.hidden = visible !== 0;

    const msg = visible === 0
      ? 'No releases match your filters.'
      : `Showing ${visible} of ${allRows.length} releases.`;
    if (filterAnnounceTimer) clearTimeout(filterAnnounceTimer);
    if (announceNow) {
      announce(msg);
    } else {
      filterAnnounceTimer = setTimeout(() => announce(msg), 250);
    }
  }

  function applySort() {
    if (!sortKey) return;
    const activeTh = table.querySelector('th[data-sort="' + sortKey + '"]');
    const type = activeTh ? activeTh.getAttribute('data-type') : 'text';
    const sorted = allRows.slice().sort((a, b) => {
      let va = rowVal(a, sortKey), vb = rowVal(b, sortKey);
      if (type === 'num') { va = parseFloat(va) || 0; vb = parseFloat(vb) || 0; return (va - vb) * sortDir; }
      return va.localeCompare(vb) * sortDir;
    });
    for (const tr of sorted) tbody.appendChild(tr);
  }

  if (search) search.addEventListener('input', () => applyFilters(false));
  for (const f of filters) f.addEventListener('change', () => applyFilters(true));

  function sortHandler(th) {
    const key = th.getAttribute('data-sort');
    if (sortKey === key) sortDir = -sortDir; else { sortKey = key; sortDir = 1; }
    const direction = sortDir === 1 ? 'ascending' : 'descending';
    table.querySelectorAll('th[data-sort]').forEach((h) => h.removeAttribute('aria-sort'));
    th.setAttribute('aria-sort', direction);
    applySort();
    const colLabel = (th.querySelector('.sort-btn')?.textContent || th.textContent || key).trim();
    announce(`Sorted table by ${colLabel}, ${direction}.`);
  }

  table.querySelectorAll('th[data-sort]').forEach((th) => {
    const btn = th.querySelector('.sort-btn');
    if (btn) {
      btn.addEventListener('click', () => sortHandler(th));
    } else {
      th.style.cursor = 'pointer';
      th.addEventListener('click', () => sortHandler(th));
      th.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); sortHandler(th); }
      });
    }
  });
})();
