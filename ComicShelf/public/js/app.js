import {
  api, qs, h, icon, toast, errorToast, modal, confirmDialog, promptDialog, contextMenu, store, debounce,
  comicTitle, fmtDate, fmtBytes, scoreBadge, avatarColor, initials, coverEl,
} from './ui.js';
import { Reader } from './reader.js';

// ================================================================ state

const state = {
  route: null,
  viewMode: store('viewMode') || 'grid',
  coverSize: store('coverSize') || 160,
  sort: store('sort') || {},
  stats: {},
  collections: [],
  items: [], // comics currently shown (for selection ranges & keyboard)
  selected: new Set(),
  anchor: null,
  inspectorId: null,
  q: '',
  settings: null,
};

const $main = document.getElementById('main');
const $sidebar = document.getElementById('sidebar');
const $inspector = document.getElementById('inspector');
const $search = document.getElementById('search');
const reader = new Reader({
  onClose: () => { refreshSoon(); if (state.inspectorId) openInspector(state.inspectorId, { keepScroll: true }); },
  onOpenComic: (id) => openReader(id),
});

const VIEWS = {
  all: { title: 'All Comics', icon: 'grid' },
  recent: { title: 'Recently Added', icon: 'clock', sort: 'added' },
  reading: { title: 'Continue Reading', icon: 'bookmark' },
  unread: { title: 'Unread', icon: 'dot' },
  favorites: { title: 'Favorites', icon: 'heart' },
  review: { title: 'Needs Review', icon: 'alert' },
};
const BROWSE = {
  publishers: { title: 'Publishers', icon: 'building', filter: 'publisher' },
  arcs: { title: 'Story Arcs', icon: 'arc', kind: 'story_arc' },
  characters: { title: 'Characters', icon: 'mask', kind: 'character' },
  teams: { title: 'Teams', icon: 'users', kind: 'team' },
  creators: { title: 'Creators', icon: 'pen', filter: 'creator' },
};

// ================================================================ routing

function parseRoute() {
  const raw = location.hash.replace(/^#\/?/, '') || 'library/all';
  const [pathPart, query = ''] = raw.split('?');
  const parts = pathPart.split('/').map(decodeURIComponent);
  return { name: parts[0], parts: parts.slice(1), query: Object.fromEntries(new URLSearchParams(query)) };
}

export function go(hash) {
  if (location.hash === hash) render();
  else location.hash = hash;
}

window.addEventListener('hashchange', () => {
  state.selected.clear();
  closeInspector();
  render();
});

async function render() {
  state.route = parseRoute();
  const r = state.route;
  renderSidebar();
  $main.scrollTop = 0;
  closeMobileSidebar();
  try {
    if (r.name === 'library') await renderComicView({ view: r.parts[0] || 'all' });
    else if (r.name === 'series' && r.parts[0]) await renderSeriesDetail(r.parts[0]);
    else if (r.name === 'series') await renderSeriesList();
    else if (r.name === 'browse' && r.parts[1]) await renderBrowseItem(r.parts[0], r.parts[1]);
    else if (r.name === 'browse') await renderBrowse(r.parts[0]);
    else if (r.name === 'list') await renderComicView({ collection: r.parts[0] });
    else go('#/library/all');
  } catch (e) {
    $main.replaceChildren(emptyState('alert', 'Something went wrong', e.message));
  }
  updateBulkbar();
}

const refreshSoon = debounce(async () => {
  await loadStats();
  renderSidebar();
  // Don't yank the page out from under the user while they scroll; re-render in place
  const top = $main.scrollTop;
  await render();
  $main.scrollTop = top;
}, 400);

// ================================================================ sidebar

async function loadStats() {
  try {
    [state.stats, state.collections] = await Promise.all([api('/stats'), api('/collections')]);
  } catch { /* server restarting */ }
}

function renderSidebar() {
  const r = state.route || parseRoute();
  const s = state.stats;
  const isActive = (hash) => location.hash === hash || (hash === '#/library/all' && (location.hash === '' || location.hash === '#/'));
  const item = (hash, ic, label, count, alert) => h('a.nav-item', { href: hash, class: isActive(hash) || (hash === '#/series' && r.name === 'series') ? 'active' : '' },
    icon(ic), h('span.label', label), count != null ? h('span.count', { class: alert && count ? 'alert' : '' }, count) : null);

  const lists = state.collections.map((c) => {
    const el = item(`#/list/${c.id}`, 'list', c.name, c.count);
    el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('drop-target'); });
    el.addEventListener('dragleave', () => el.classList.remove('drop-target'));
    el.addEventListener('drop', async (e) => {
      e.preventDefault();
      el.classList.remove('drop-target');
      const ids = JSON.parse(e.dataTransfer.getData('application/x-comic-ids') || '[]');
      if (ids.length) {
        await api(`/collections/${c.id}/items`, { method: 'POST', body: { ids } });
        toast(`Added ${ids.length} to “${c.name}”`, 'ok');
        loadStats().then(renderSidebar);
      }
    });
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      contextMenu(e.clientX, e.clientY, [
        { label: 'Rename…', icon: 'pen', action: async () => {
          const name = await promptDialog({ title: 'Rename reading list', label: 'Name', value: c.name });
          if (name) { await api(`/collections/${c.id}`, { method: 'PATCH', body: { name } }); await loadStats(); render(); }
        } },
        { label: 'Delete list', icon: 'trash', action: async () => {
          if (await confirmDialog({ title: 'Delete reading list?', message: `“${c.name}” will be deleted. The comics stay in your library.`, confirm: 'Delete', danger: true })) {
            await api(`/collections/${c.id}`, { method: 'DELETE' });
            await loadStats();
            go('#/library/all');
          }
        } },
      ]);
    });
    return el;
  });

  $sidebar.replaceChildren(
    h('div.nav-section',
      h('div.nav-title', 'Library'),
      item('#/library/all', 'grid', 'All Comics', s.total),
      item('#/series', 'stack', 'Series', s.series),
      item('#/library/recent', 'clock', 'Recently Added', s.recent || null),
      item('#/library/reading', 'bookmark', 'Continue Reading', s.reading || null),
      item('#/library/unread', 'dot', 'Unread', s.unread),
      item('#/library/favorites', 'heart', 'Favorites', s.favorites || null),
      item('#/library/review', 'alert', 'Needs Review', s.review, true)),
    h('div.nav-section',
      h('div.nav-title', 'Browse'),
      Object.entries(BROWSE).map(([k, b]) => item(`#/browse/${k}`, b.icon, b.title))),
    h('div.nav-section',
      h('div.nav-title', 'Reading Lists', h('button', { title: 'New reading list', 'aria-label': 'New reading list', onclick: newCollection }, icon('plus'))),
      lists.length ? lists : h('div.nav-item', { style: { cursor: 'default', fontSize: '12.5px', color: 'var(--text-3)' } }, 'Drag comics here after creating a list')),
  );
}

async function newCollection(ids) {
  const name = await promptDialog({ title: 'New reading list', label: 'Name', confirm: 'Create' });
  if (!name) return null;
  const c = await api('/collections', { method: 'POST', body: { name } });
  if (Array.isArray(ids) && ids.length) await api(`/collections/${c.id}/items`, { method: 'POST', body: { ids } });
  await loadStats();
  renderSidebar();
  return c;
}

// ================================================================ comic views

function header(title, sub, ...extra) {
  const el = h('div.view-header', h('div', h('h1', title), sub ? h('div.sub', sub) : null), h('div.spacer'), ...extra);
  return el;
}

function sortSelect(key, defaultSort) {
  const cur = state.sort[key] || defaultSort || 'series';
  const sel = h('select', { 'aria-label': 'Sort by', onchange: () => { state.sort[key] = sel.value; store('sort', state.sort); render(); } },
    [['series', 'Series & Issue'], ['added', 'Date Added'], ['year', 'Publication Date'], ['title', 'Title'], ['publisher', 'Publisher'], ['read', 'Last Read'], ['rating', 'Rating']]
      .map(([v, l]) => h('option', { value: v, selected: v === cur }, l)));
  return sel;
}

async function renderComicView({ view, collection, filter = {}, title, sub, back }) {
  const key = collection ? 'list' : view || 'browse';
  const v = VIEWS[view] || {};
  const sort = collection ? undefined : (state.sort[key] || v.sort);
  const params = { view, collection, sort, q: state.q, ...filter };
  const data = await api(`/comics${qs(params)}`);
  state.items = data.items;

  if (collection) {
    const c = state.collections.find((x) => String(x.id) === String(collection));
    title = c ? c.name : 'Reading List';
  }
  title = title || v.title || 'Comics';
  const subText = sub || `${data.total} comic${data.total === 1 ? '' : 's'}${state.q ? ` matching “${state.q}”` : ''}`;
  const extras = [];
  if (view === 'review' && data.total) {
    extras.push(h('button.btn', { onclick: () => identifyAll(true) }, icon('wand'), 'Identify all'));
  }
  if (!collection && view !== 'review') extras.push(sortSelect(key, v.sort));

  const head = header(title, subText, ...extras);
  if (back) head.prepend(h('a.crumb', { href: back.href }, icon('chevronL'), back.label));
  const content = h('div.content');

  if (!data.total) {
    content.append(emptyFor(view, collection));
  } else if (view === 'review') {
    content.append(...data.items.map(reviewRow));
  } else if (state.viewMode === 'list') {
    content.append(listTable(data.items, key));
  } else {
    content.append(comicGrid(data.items));
  }
  $main.replaceChildren(head, content);
  watchHeaderScroll(head);
}

function emptyFor(view, collection) {
  if (state.q) return emptyState('search', 'No matches', `Nothing in this view matches “${state.q}”.`);
  if (collection) return emptyState('list', 'This reading list is empty', 'Drag comics onto the list in the sidebar, or right-click a comic → Add to reading list.');
  if (view === 'review') return emptyState('check', 'All caught up', 'Every comic in your library has been identified.');
  if (view === 'reading') return emptyState('bookmark', 'Nothing in progress', 'Comics you have started reading show up here.');
  if (view === 'favorites') return emptyState('heart', 'No favorites yet', 'Click the heart in a comic’s details to add it here.');
  if (!state.stats.total) {
    return emptyState('book', 'Your library is empty', 'Import a folder of .cbr / .cbz files or drop comics anywhere in this window. Batch .zip files are unpacked automatically.',
      h('button.btn.primary.big', { onclick: openImport }, icon('upload'), 'Import comics'),
      !state.stats.comicvine ? h('button.btn.big', { onclick: openSettings }, 'Add ComicVine API key') : null);
  }
  return emptyState('grid', 'Nothing here', 'No comics in this view yet.');
}

function emptyState(ic, title, text, ...actions) {
  return h('div.empty', h('div', h('div.art', icon(ic)), h('h2', title), h('p', text), actions.length ? h('div.actions', actions) : null));
}

function watchHeaderScroll(head) {
  const onScroll = () => head.classList.toggle('scrolled', $main.scrollTop > 4);
  $main.onscroll = onScroll;
  onScroll();
}

function comicGrid(items) {
  const grid = h('div.grid', { role: 'list' });
  for (const c of items) grid.append(comicCard(c));
  return grid;
}

function comicCard(c) {
  const title = comicTitle(c);
  const cover = coverEl(c.cover_file ? c.id : null, title);
  if (c.read_status === 'reading' && c.page_count) {
    cover.append(h('div.progress', h('i', { style: { width: `${Math.round(((c.read_page + 1) / c.page_count) * 100)}%` } })));
  }
  if (c.read_status === 'unread') cover.append(h('span.unread-dot', { title: 'Unread' }));
  const badges = [];
  if (c.match_status === 'needs_review') badges.push(h('span.badge.warn', 'REVIEW'));
  else if (c.match_status === 'failed') badges.push(h('span.badge.warn', 'NO MATCH'));
  if (badges.length) cover.append(h('div.badge-corner', badges));
  cover.append(h('button.play', {
    title: c.read_status === 'reading' ? 'Continue reading' : 'Read',
    'aria-label': `Read ${title}`,
    onclick: (e) => { e.stopPropagation(); openReader(c.id); },
  }, icon('play')));

  const sub = [c.title, c.year].filter(Boolean).join(' · ') || c.publisher || c.file_name;
  const card = h('div.card', {
    role: 'listitem', tabindex: 0, draggable: true, dataset: { id: c.id },
    class: state.selected.has(c.id) ? 'selected' : '',
    title: `${title}${c.title ? ` — ${c.title}` : ''}`,
  }, cover, h('div.meta', h('div.t1', title), h('div.t2', sub)));
  bindItemEvents(card, c);
  return card;
}

function bindItemEvents(el, c) {
  el.addEventListener('click', (e) => select(c.id, e));
  el.addEventListener('dblclick', () => openReader(c.id));
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') openReader(c.id);
    if (e.key === ' ') { e.preventDefault(); select(c.id, e); }
  });
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (!state.selected.has(c.id)) select(c.id, {});
    comicMenu(e.clientX, e.clientY);
  });
  el.addEventListener('dragstart', (e) => {
    if (!state.selected.has(c.id)) select(c.id, {});
    e.dataTransfer.setData('application/x-comic-ids', JSON.stringify([...state.selected]));
    e.dataTransfer.effectAllowed = 'copy';
  });
}

function select(id, e) {
  const ids = state.items.map((c) => c.id);
  if (e.shiftKey && state.anchor != null) {
    const a = ids.indexOf(state.anchor);
    const b = ids.indexOf(id);
    if (!(e.metaKey || e.ctrlKey)) state.selected.clear();
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) state.selected.add(ids[i]);
  } else if (e.metaKey || e.ctrlKey) {
    if (state.selected.has(id)) state.selected.delete(id);
    else state.selected.add(id);
    state.anchor = id;
  } else {
    state.selected.clear();
    state.selected.add(id);
    state.anchor = id;
  }
  syncSelection();
  if (state.selected.size === 1) openInspector([...state.selected][0]);
}

function syncSelection() {
  $main.querySelectorAll('[data-id]').forEach((el) => el.classList.toggle('selected', state.selected.has(Number(el.dataset.id))));
  updateBulkbar();
}

function updateBulkbar() {
  const bar = document.getElementById('bulkbar');
  const n = state.selected.size;
  if (n < 2) { bar.hidden = true; return; }
  const ids = [...state.selected];
  bar.replaceChildren(
    h('strong', `${n} selected`),
    h('button.btn.small', { onclick: () => bulk(ids, { read_status: 'read' }) }, icon('check'), 'Mark read'),
    h('button.btn.small', { onclick: () => bulk(ids, { read_status: 'unread' }) }, 'Mark unread'),
    h('button.btn.small', { onclick: () => identify(ids) }, icon('wand'), 'Identify'),
    h('button.btn.small', { onclick: (e) => addToListMenu(ids, e) }, icon('list'), 'Add to list'),
    h('button.btn.small.danger', { onclick: () => removeComics(ids) }, icon('trash'), 'Remove'),
    h('button.icon-btn', { onclick: () => { state.selected.clear(); syncSelection(); }, 'aria-label': 'Clear selection' }, icon('x')),
  );
  bar.hidden = false;
}

function comicMenu(x, y) {
  const ids = [...state.selected];
  const one = ids.length === 1 ? state.items.find((c) => c.id === ids[0]) : null;
  const inList = state.route.name === 'list' ? state.route.parts[0] : null;
  contextMenu(x, y, [
    one && { label: one.read_status === 'reading' ? 'Continue reading' : 'Read', icon: 'play', action: () => openReader(one.id) },
    one && { label: 'Show details', icon: 'info', action: () => openInspector(one.id) },
    one && one.series && { label: 'Go to series', icon: 'stack', action: () => go(`#/series/${encodeURIComponent(one.series_key)}`) },
    '-',
    { label: 'Mark as read', icon: 'check', action: () => bulk(ids, { read_status: 'read' }) },
    { label: 'Mark as unread', icon: 'dot', action: () => bulk(ids, { read_status: 'unread' }) },
    '-',
    { label: ids.length > 1 ? `Identify ${ids.length} on ComicVine` : 'Identify on ComicVine', icon: 'wand', action: () => identify(ids) },
    one && { label: 'Match manually…', icon: 'search', action: () => openMatch(one.id) },
    one && { label: 'Edit metadata…', icon: 'pen', action: () => openEdit(one.id) },
    '-',
    { label: 'Add to reading list…', icon: 'list', action: () => addToListMenu(ids, { clientX: x, clientY: y }) },
    inList && { label: 'Remove from this list', icon: 'x', action: async () => {
      await api(`/collections/${inList}/items`, { method: 'DELETE', body: { ids } });
      await loadStats(); render();
    } },
    { label: 'Remove from library…', icon: 'trash', action: () => removeComics(ids) },
  ]);
}

function addToListMenu(ids, e) {
  const items = state.collections.map((c) => ({
    label: c.name, icon: 'list', action: async () => {
      await api(`/collections/${c.id}/items`, { method: 'POST', body: { ids } });
      toast(`Added ${ids.length} to “${c.name}”`, 'ok');
      await loadStats(); renderSidebar();
    },
  }));
  if (items.length) items.push('-');
  items.push({ label: 'New reading list…', icon: 'plus', action: async () => {
    const c = await newCollection(ids);
    if (c) toast(`Created “${c.name}”`, 'ok');
  } });
  const r = e.currentTarget && e.currentTarget.getBoundingClientRect ? e.currentTarget.getBoundingClientRect() : null;
  contextMenu(r ? r.left : e.clientX, r ? r.top - 10 - 34 * items.length : e.clientY, items);
}

async function bulk(ids, patch) {
  try {
    await api('/comics/bulk', { method: 'POST', body: { ids, patch } });
    refreshSoon();
    if (state.inspectorId && ids.includes(state.inspectorId)) openInspector(state.inspectorId, { keepScroll: true });
  } catch (e) { errorToast(e); }
}

async function removeComics(ids) {
  const del = h('input', { type: 'checkbox' });
  const ok = await confirmDialog({
    title: `Remove ${ids.length === 1 ? 'this comic' : `${ids.length} comics`}?`,
    message: 'They will be removed from the library catalogue.',
    confirm: 'Remove', danger: true,
    extra: h('label.switch', h('span', 'Also delete the files from disk'), del),
  });
  if (!ok) return;
  for (const id of ids) await api(`/comics/${id}${del.checked ? '?deleteFile=1' : ''}`, { method: 'DELETE' }).catch(errorToast);
  state.selected.clear();
  if (ids.includes(state.inspectorId)) closeInspector();
  refreshSoon();
}

// ---------------------------------------------------------------- list view

const COLUMNS = [
  { key: 'thumb', label: '', render: (c) => c.cover_file ? h('img.thumb', { src: `/api/comics/${c.id}/cover`, loading: 'lazy', alt: '' }) : h('div.thumb') },
  { key: 'series', label: 'Series', sort: 'series', render: (c) => c.series || c.file_name },
  { key: 'issue', label: '#', sort: 'issue', cls: 'num', render: (c) => c.issue_number || '' },
  { key: 'title', label: 'Title', sort: 'title', render: (c) => c.title || '' },
  { key: 'year', label: 'Year', sort: 'year', cls: 'num', render: (c) => c.year || '' },
  { key: 'publisher', label: 'Publisher', sort: 'publisher', cls: 'hide-sm', render: (c) => c.publisher || '' },
  { key: 'writers', label: 'Writer', cls: 'hide-sm', render: (c) => c.writers || '' },
  { key: 'pages', label: 'Pages', sort: 'pages', cls: 'num hide-sm', render: (c) => c.page_count },
  { key: 'progress', label: 'Read', sort: 'read', cls: 'hide-sm', render: (c) => (c.read_status === 'read' ? '✓' : c.read_status === 'reading' ? `${c.read_page + 1}/${c.page_count}` : '') },
  { key: 'status', label: 'Match', sort: 'status', cls: 'hide-sm', render: (c) => [h('span.status-dot', { class: c.match_status }), c.match_status.replace('_', ' ')] },
  { key: 'rating', label: 'Rating', sort: 'rating', cls: 'hide-sm', render: (c) => '★'.repeat(c.rating || 0) },
];

function listTable(items, key) {
  const cur = state.sort[key] || 'series';
  const thead = h('thead', h('tr', COLUMNS.map((col) => h('th', {
    class: `${col.cls || ''} ${col.sort === cur ? 'sorted' : ''}`,
    onclick: col.sort ? () => { state.sort[key] = col.sort; store('sort', state.sort); render(); } : null,
  }, col.label))));
  const tbody = h('tbody', items.map((c) => {
    const tr = h('tr', { dataset: { id: c.id }, draggable: true, class: state.selected.has(c.id) ? 'selected' : '', tabindex: 0 },
      COLUMNS.map((col) => h('td', { class: col.cls || '' }, col.render(c))));
    bindItemEvents(tr, c);
    return tr;
  }));
  return h('table.list', thead, tbody);
}

// ---------------------------------------------------------------- review queue

function reviewRow(c) {
  const row = h('div.review-row', { dataset: { id: c.id } });
  const title = comicTitle(c);
  const info = h('div',
    h('h3', title),
    h('div.file', c.file_name),
    h('div.reason', c.match_status === 'unidentified' ? 'Not identified yet' : c.match_status === 'failed' ? 'No match found' : 'Several possible matches'),
    h('div', { style: { display: 'flex', gap: '6px', marginTop: '10px', flexWrap: 'wrap' } },
      h('button.btn.small', { onclick: () => openMatch(c.id) }, icon('search'), 'Search…'),
      h('button.btn.small', { onclick: () => identify([c.id]) }, icon('wand'), 'Auto'),
      h('button.btn.small.ghost', { onclick: () => openEdit(c.id) }, icon('pen'), 'Edit'),
      h('button.btn.small.ghost', { onclick: () => openReader(c.id) }, icon('eye'), 'Peek')));
  const strip = h('div.cand-strip', h('div.hint', { style: { alignSelf: 'center' } }, 'Loading candidates…'));
  row.append(coverEl(c.cover_file ? c.id : null, title), info, strip);
  api(`/comics/${c.id}`).then((full) => {
    const cands = (full.match_candidates && full.match_candidates.candidates) || [];
    strip.replaceChildren();
    if (!cands.length) {
      strip.append(h('div.hint', { style: { alignSelf: 'center' } }, full.match_candidates && full.match_candidates.reason ? full.match_candidates.reason : 'No candidates yet — try Auto or Search.'));
      return;
    }
    for (const cand of cands.slice(0, 8)) strip.append(candidateTile(c.id, cand));
  }).catch(() => strip.replaceChildren());
  return row;
}

function candidateTile(comicId, cand) {
  if (cand.type === 'volume') {
    const v = cand.volume;
    return h('div.cand', { title: 'Series match — pick the issue', onclick: () => openMatch(comicId, { volume: v }) },
      v.image && v.image.thumb ? h('img', { src: v.image.thumb, loading: 'lazy', alt: '' }) : h('div.noimg'),
      h('div.ct', `${v.name} (${v.startYear || '?'})`),
      h('div.cs', `${v.publisher || ''} · ${v.countOfIssues ?? '?'} issues`), scoreBadge(cand.score));
  }
  return h('div.cand', {
    title: 'Click to accept this match',
    onclick: () => acceptMatch(comicId, cand.id),
  },
  cand.image && cand.image.thumb ? h('img', { src: cand.image.thumb, loading: 'lazy', alt: '' }) : h('div.noimg'),
  h('div.ct', `${cand.volumeName} #${cand.issueNumber}`),
  h('div.cs', [cand.volume && cand.volume.startYear ? `Vol. ${cand.volume.startYear}` : null, cand.coverDate ? cand.coverDate.slice(0, 4) : null].filter(Boolean).join(' · ')),
  scoreBadge(cand.score));
}

async function acceptMatch(comicId, cvIssueId) {
  try {
    toast('Applying match…');
    await api(`/comics/${comicId}/match`, { method: 'POST', body: { cv_issue_id: cvIssueId } });
    toast('Comic identified', 'ok');
    refreshSoon();
    if (state.inspectorId === comicId) openInspector(comicId, { keepScroll: true });
  } catch (e) { errorToast(e); }
}

// ================================================================ series

async function renderSeriesList() {
  const series = await api(`/series${qs({ q: state.q })}`);
  state.items = [];
  const head = header('Series', `${series.length} series`);
  const content = h('div.content');
  if (!series.length) content.append(state.q ? emptyState('search', 'No matches', `No series match “${state.q}”.`) : emptyFor('all'));
  else {
    const grid = h('div.grid');
    for (const s of series) {
      const name = s.series || 'Unknown series';
      const stack = h('div.stack');
      const cover = h('div.cover', stack, h('span.count-pill', s.count));
      const inner = coverEl(s.cover_comic_id, name);
      inner.className = '';
      inner.style.cssText = 'position:absolute;inset:0';
      stack.append(inner);
      for (const img of inner.querySelectorAll('img')) img.style.cssText = 'width:100%;height:100%;object-fit:cover';
      if (s.read_count && s.read_count < s.count) stack.append(h('div.progress', h('i', { style: { width: `${(s.read_count / s.count) * 100}%`, background: 'var(--ok)' } })));
      const years = s.volume_year || s.first_year;
      const sub = [years, s.publisher, s.count_of_issues ? `${s.count} of ${s.count_of_issues}` : `${s.count} issue${s.count === 1 ? '' : 's'}`].filter(Boolean).join(' · ');
      grid.append(h('a.card.series', { href: `#/series/${encodeURIComponent(s.series_key)}`, title: name },
        cover, h('div.meta', h('div.t1', name), h('div.t2', sub))));
    }
    content.append(grid);
  }
  $main.replaceChildren(head, content);
  watchHeaderScroll(head);
}

async function renderSeriesDetail(key) {
  const d = await api(`/series/${encodeURIComponent(key)}`);
  state.items = d.comics;
  const vol = d.volume;
  const read = d.comics.filter((c) => c.read_status === 'read').length;
  const next = d.comics.find((c) => c.read_status === 'reading') || d.comics.find((c) => c.read_status === 'unread');
  const desc = h('div.desc', vol && vol.description ? vol.description : '');
  const facts = [
    d.publisher, vol && vol.start_year ? `Started ${vol.start_year}` : d.volume_year,
    vol && vol.count_of_issues ? `${d.comics.length} of ${vol.count_of_issues} issues` : `${d.comics.length} issues`,
    `${read} read`,
  ].filter(Boolean);
  const hero = h('div.series-hero',
    coverEl(d.comics[0] && d.comics[0].cover_file ? d.comics[0].id : null, d.series),
    h('div', { style: { minWidth: 0 } },
      h('a.crumb', { href: '#/series' }, icon('chevronL'), 'Series'),
      h('h1', d.series || 'Unknown series'),
      h('div.facts', facts.map((f) => h('span', f))),
      vol && vol.description ? desc : null,
      vol && vol.description && vol.description.length > 420 ? h('button.link-btn', { onclick: (e) => { desc.classList.toggle('expanded'); e.target.textContent = desc.classList.contains('expanded') ? 'Show less' : 'Show more'; } }, 'Show more') : null,
      h('div.series-progress', h('i', { style: { width: `${(read / d.comics.length) * 100}%` } })),
      h('div.actions',
        next ? h('button.btn.primary', { onclick: () => openReader(next.id) }, icon('play'), next.read_status === 'reading' ? `Continue #${next.issue_number || ''}` : `Read #${next.issue_number || '1'}`) : null,
        h('button.btn', { onclick: () => bulk(d.comics.map((c) => c.id), { read_status: 'read' }) }, icon('check'), 'Mark all read'),
        h('button.btn', { onclick: () => addToListMenu(d.comics.map((c) => c.id), { clientX: 300, clientY: 300 }) }, icon('list'), 'Add to list'),
        vol && vol.cv_url ? h('a.btn.ghost', { href: vol.cv_url, target: '_blank', rel: 'noopener' }, icon('external'), 'ComicVine') : null)));
  const content = h('div.content');
  if (d.credits.length) {
    content.append(h('div.section-title', 'Creators'), h('div.chips', d.credits.map((c) => h('a.chip', { href: `#/browse/creators/${encodeURIComponent(c.name)}` }, c.name, h('small', c.role)))));
  }
  if (d.arcs.length) {
    content.append(h('div.section-title', 'Story arcs'), h('div.chips', d.arcs.map((a) => h('a.chip', { href: `#/browse/arcs/${encodeURIComponent(a.name)}` }, a.name, h('small', a.n)))));
  }
  content.append(h('div.section-title', 'Issues'));
  content.append(state.viewMode === 'list' ? listTable(d.comics, 'series') : comicGrid(d.comics));
  if (d.missing.length) content.append(h('p.missing', `Missing from your collection: #${d.missing.slice(0, 40).join(', #')}${d.missing.length > 40 ? '…' : ''}`));
  $main.replaceChildren(hero, content);
  $main.onscroll = null;
}

// ================================================================ browse

async function renderBrowse(kind) {
  const b = BROWSE[kind];
  if (!b) return go('#/library/all');
  let rows = await api(`/browse/${kind}`);
  if (state.q) rows = rows.filter((r) => r.name.toLowerCase().includes(state.q.toLowerCase()));
  state.items = [];
  const head = header(b.title, `${rows.length} ${b.title.toLowerCase()}`);
  const content = h('div.content');
  if (!rows.length) {
    content.append(emptyState(b.icon, `No ${b.title.toLowerCase()} yet`, 'Identify your comics on ComicVine (or import files with ComicInfo.xml) to fill this in.'));
  } else {
    content.append(h('div.tiles', rows.map((r) => h('a.tile', { href: `#/browse/${kind}/${encodeURIComponent(r.name)}` },
      h('div.avatar', { style: { background: avatarColor(r.name) } }, initials(r.name) || '?'),
      h('div', { style: { minWidth: 0 } },
        h('div.name', r.name),
        h('div.sub', [
          `${r.count} comic${r.count === 1 ? '' : 's'}`,
          r.series_count ? `${r.series_count} series` : null,
          r.roles ? r.roles.split(',').join(', ') : null,
        ].filter(Boolean).join(' · ')))))));
  }
  $main.replaceChildren(head, content);
  watchHeaderScroll(head);
}

async function renderBrowseItem(kind, name) {
  const b = BROWSE[kind];
  if (!b) return go('#/library/all');
  const filter = b.filter === 'publisher' ? { publisher: name } : b.filter === 'creator' ? { creator: name } : { kind: b.kind, tag: name };
  await renderComicView({ filter, title: name, back: { href: `#/browse/${kind}`, label: b.title } });
}

// ================================================================ inspector

async function openInspector(id, { keepScroll = false } = {}) {
  state.inspectorId = id;
  let c;
  try {
    c = await api(`/comics/${id}`);
  } catch (e) {
    closeInspector();
    return errorToast(e);
  }
  if (state.inspectorId !== id) return;
  const scroll = $inspector.scrollTop;
  const title = comicTitle(c);
  const credits = groupBy(c.credits, 'role');
  const tags = groupBy(c.tags, 'kind');
  const pct = c.page_count ? Math.round(((c.read_page + 1) / c.page_count) * 100) : 0;

  const stars = h('div.stars', [1, 2, 3, 4, 5].map((n) => h('button', {
    class: n <= c.rating ? 'on' : '', 'aria-label': `${n} star${n > 1 ? 's' : ''}`,
    onclick: () => patch(id, { rating: c.rating === n ? 0 : n }),
  }, icon('star'))));

  const readLabel = c.read_status === 'reading' ? `Continue · ${pct}%` : c.read_status === 'read' ? 'Read again' : 'Read';
  const summary = h('div.summary', c.summary || '');

  const kv = (pairs) => h('dl.kv', pairs.filter(([, v]) => v != null && v !== '').flatMap(([k, v]) => [h('dt', k), h('dd', v)]));
  const tagChips = (kind, label, browse) => (tags[kind] ? h('div.insp-section', h('h4', label),
    h('div.chips', tags[kind].map((t) => h('a.chip', { href: `#/browse/${browse}/${encodeURIComponent(t.name)}` }, t.name)))) : null);

  let banner = null;
  if (c.match_status === 'needs_review' || c.match_status === 'failed' || c.match_status === 'unidentified') {
    banner = h('div.match-banner.warn', icon('alert'),
      h('span', c.match_status === 'unidentified' ? 'Not identified on ComicVine yet' : c.match_status === 'failed' ? 'No ComicVine match found' : 'Needs your confirmation'),
      h('button.btn.small', { onclick: () => openMatch(id) }, 'Match…'));
  }

  const roleOrder = ['writer', 'penciller', 'inker', 'colorist', 'letterer', 'cover', 'editor', 'other'];
  $inspector.replaceChildren(...[ // (replaceChildren would print null as text)
    h('div.insp-head',
      h('button.icon-btn.insp-close', { onclick: closeInspector, 'aria-label': 'Close details' }, icon('x')),
      h('div.insp-cover', (() => {
        const cv = coverEl(c.cover_file ? c.id : null, title);
        cv.onclick = () => openReader(id, 0);
        cv.title = 'Open from first page';
        return cv;
      })()),
      h('h2', title),
      c.title ? h('div.subtitle', c.title) : null,
      h('div.insp-actions',
        h('button.btn.primary', { onclick: () => openReader(id), disabled: !c.file_exists }, icon('play'), c.file_exists ? readLabel : 'File missing'),
        h('button.btn', { onclick: () => patch(id, { read_status: c.read_status === 'read' ? 'unread' : 'read' }) }, icon('check'), c.read_status === 'read' ? 'Mark unread' : 'Mark read'),
        h('button.icon-btn', { class: c.favorite ? 'active' : '', title: 'Favorite', 'aria-label': 'Favorite', onclick: () => patch(id, { favorite: !c.favorite }) }, (() => { const i = icon('heart'); if (c.favorite) i.style.fill = 'currentColor'; return i; })())),
      h('div', { style: { textAlign: 'center', marginTop: '10px' } }, stars)),
    banner,
    c.summary ? h('div.insp-section', h('h4', 'Summary'), summary,
      c.summary.length > 300 ? h('button.link-btn', { onclick: (e) => { summary.classList.toggle('expanded'); e.target.textContent = summary.classList.contains('expanded') ? 'Less' : 'More'; } }, 'More') : null) : null,
    h('div.insp-section', h('h4', 'Details'), kv([
      ['Series', c.series ? h('a', { href: `#/series/${encodeURIComponent(c.series_key)}`, style: { color: 'var(--info)' } }, c.series) : null],
      ['Issue', c.issue_number ? `#${c.issue_number}${c.issue_count ? ` of ${c.issue_count}` : ''}` : null],
      ['Volume', c.volume_year],
      ['Publisher', c.publisher ? h('a', { href: `#/browse/publishers/${encodeURIComponent(c.publisher)}`, style: { color: 'var(--info)' } }, c.publisher) : null],
      ['Cover date', fmtDate(c.cover_date) || c.year],
      ['On sale', fmtDate(c.store_date)],
      ['Pages', c.page_count],
      ['Progress', c.read_status === 'read' ? 'Finished' : c.read_status === 'reading' ? `Page ${c.read_page + 1} of ${c.page_count}` : 'Unread'],
      ['Identified', c.match_status === 'identified' ? h('span', `${c.metadata_source === 'comicvine' ? 'ComicVine' : c.metadata_source} `, scoreBadge(c.match_confidence)) : c.metadata_source === 'comicinfo' ? 'From ComicInfo.xml' : 'From filename'],
      ['ComicVine', c.cv_url ? h('a', { href: c.cv_url, target: '_blank', rel: 'noopener' }, 'Open page ↗') : null],
    ])),
    c.credits.length ? h('div.insp-section', h('h4', 'Credits'),
      roleOrder.filter((r) => credits[r]).map((r) => h('div.credit-row', h('span', r === 'cover' ? 'Cover' : r),
        h('span', credits[r].map((p, i) => [i ? ', ' : '', h('a', { href: `#/browse/creators/${encodeURIComponent(p.name)}` }, p.name)]))))) : null,
    tagChips('story_arc', 'Story arcs', 'arcs'),
    tagChips('character', 'Characters', 'characters'),
    tagChips('team', 'Teams', 'teams'),
    c.collections.length ? h('div.insp-section', h('h4', 'Reading lists'), h('div.chips', c.collections.map((l) => h('a.chip', { href: `#/list/${l.id}` }, l.name)))) : null,
    h('div.insp-section', h('h4', 'File'), kv([
      ['Name', c.file_name], ['Format', `${c.format === 'rar' ? 'CBR (RAR)' : 'CBZ (ZIP)'} · ${fmtBytes(c.file_size)}`],
      ['Location', h('span', { style: { fontSize: '12px', color: 'var(--text-2)' } }, c.path)],
      ['Added', new Date(c.added_at).toLocaleDateString()],
    ])),
    h('div.insp-section', h('div.insp-tools',
      h('button.btn.small', { onclick: () => identify([id]) }, icon('wand'), 'Identify'),
      h('button.btn.small', { onclick: () => openMatch(id) }, icon('search'), 'Match…'),
      h('button.btn.small', { onclick: () => openEdit(id) }, icon('pen'), 'Edit'),
      c.managed ? h('button.btn.small', { onclick: async () => {
        try { const r = await api(`/comics/${id}/organize`, { method: 'POST' }); toast(r.moved ? 'File organised' : 'Already organised', 'ok'); openInspector(id, { keepScroll: true }); } catch (e) { errorToast(e); }
      } }, icon('folder'), 'Organise') : null,
      h('button.btn.small', { onclick: (e) => addToListMenu([id], e) }, icon('list'), 'Add to list'),
      h('button.btn.small.danger', { onclick: () => removeComics([id]) }, icon('trash'), 'Remove'))),
  ].filter(Boolean));
  $inspector.hidden = false;
  if (keepScroll) $inspector.scrollTop = scroll;
  else $inspector.scrollTop = 0;
}

function closeInspector() {
  state.inspectorId = null;
  $inspector.hidden = true;
}

async function patch(id, body) {
  try {
    await api(`/comics/${id}`, { method: 'PATCH', body });
    openInspector(id, { keepScroll: true });
    refreshSoon();
  } catch (e) { errorToast(e); }
}

function groupBy(list, key) {
  const out = {};
  for (const x of list) (out[x[key]] = out[x[key]] || []).push(x);
  return out;
}

// ================================================================ identification

async function identify(ids) {
  if (!state.stats.comicvine) {
    toast('Add your ComicVine API key in Settings first.', 'error');
    return openSettings();
  }
  try {
    if (ids.length === 1) {
      toast('Searching ComicVine…');
      const r = await api(`/comics/${ids[0]}/identify`, { method: 'POST' });
      if (r.status === 'identified') toast('Identified ✓', 'ok');
      else if (r.status === 'needs_review') toast('Found several possible matches — please pick one.', 'info');
      else toast(r.reason || 'No match found', 'error');
      if (r.status === 'needs_review') openMatch(ids[0], { initial: r });
      refreshSoon();
      if (state.inspectorId === ids[0]) openInspector(ids[0], { keepScroll: true });
    } else {
      await api('/comics/identify', { method: 'POST', body: { ids } });
      toast(`Identifying ${ids.length} comics in the background…`);
      pollJobs(true);
    }
  } catch (e) { errorToast(e); }
}

async function identifyAll(includeReview = false) {
  if (!state.stats.comicvine) { toast('Add your ComicVine API key in Settings first.', 'error'); return openSettings(); }
  try {
    const job = await api('/library/identify-all', { method: 'POST', body: { includeReview } });
    toast(`Identifying ${job.total} comics in the background…`);
    pollJobs(true);
  } catch (e) { errorToast(e); }
}

async function openMatch(id, { volume, initial } = {}) {
  if (!state.stats.comicvine) { toast('Add your ComicVine API key in Settings first.', 'error'); return openSettings(); }
  const c = await api(`/comics/${id}`);
  const q = h('input', { type: 'text', value: c.series || '', placeholder: 'Series name' });
  const issue = h('input', { type: 'text', value: c.issue_number || '', placeholder: '#' });
  const year = h('input', { type: 'number', value: c.year || '', placeholder: 'Year' });
  const results = h('div.result-list');
  const status = h('div.hint');

  const showCandidates = (r) => {
    results.replaceChildren();
    status.textContent = r.reason || (r.candidates.length ? `${r.candidates.length} candidates — click to apply` : 'No results. Try a different spelling, or clear the year.');
    for (const cand of r.candidates) results.append(cand.type === 'volume' ? volumeResult(cand.volume, cand.score) : issueResult(cand));
  };
  const issueResult = (cand) => h('div.result', { onclick: () => { m.close(); acceptMatch(id, cand.id); } },
    cand.image && cand.image.thumb ? h('img', { src: cand.image.thumb, loading: 'lazy', alt: '' }) : h('div.noimg'),
    h('div',
      h('div.rt', `${cand.volumeName} #${cand.issueNumber}${cand.name ? ` — ${cand.name}` : ''}`),
      h('div.rs', [cand.volume && cand.volume.publisher, cand.volume && cand.volume.startYear ? `Volume ${cand.volume.startYear}` : null,
        cand.coverDate ? `Cover ${fmtDate(cand.coverDate)}` : null, cand.volume && cand.volume.countOfIssues ? `${cand.volume.countOfIssues} issues` : null].filter(Boolean).join(' · '))),
    h('div', { style: { textAlign: 'right', display: 'grid', gap: '6px', justifyItems: 'end' } }, scoreBadge(cand.score),
      cand.url ? h('a.link-btn', { href: cand.url, target: '_blank', rel: 'noopener', onclick: (e) => e.stopPropagation() }, 'View ↗') : null));
  const volumeResult = (v, score) => h('div.result', { onclick: () => loadVolume(v) },
    v.image && v.image.thumb ? h('img', { src: v.image.thumb, loading: 'lazy', alt: '' }) : h('div.noimg'),
    h('div', h('div.rt', `${v.name} (${v.startYear || '?'})`), h('div.rs', `${v.publisher || 'Unknown publisher'} · ${v.countOfIssues ?? '?'} issues · click to list issues`)),
    scoreBadge(score));

  const loadVolume = async (v) => {
    status.textContent = `Loading issues of ${v.name} (${v.startYear || '?'})…`;
    results.replaceChildren();
    try {
      const issues = await api(`/comicvine/volumes/${v.id}/issues`);
      status.textContent = `${issues.length} issues in ${v.name} (${v.startYear || '?'}) — click to apply`;
      for (const i of issues) results.append(issueResult({ ...i, volume: { publisher: v.publisher, startYear: v.startYear }, volumeName: v.name }));
    } catch (e) { status.textContent = e.message; }
  };
  const search = async () => {
    status.textContent = 'Searching ComicVine…';
    results.replaceChildren();
    try {
      const r = await api(`/comics/${id}/candidates`, { method: 'POST', body: { query: q.value.trim(), issue: issue.value.trim(), year: year.value.trim() } });
      showCandidates(r);
    } catch (e) { status.textContent = e.message; }
  };
  for (const el of [q, issue, year]) el.addEventListener('keydown', (e) => { if (e.key === 'Enter') search(); });

  const m = modal({
    title: `Match “${comicTitle(c)}”`,
    wide: true,
    body: [
      h('div.hint', `File: ${c.file_name}`),
      h('div.row3', h('label.field', 'Series', q), h('label.field', 'Issue', issue), h('label.field', 'Year', year)),
      h('div', { style: { display: 'flex', gap: '10px', alignItems: 'center' } }, h('button.btn.primary', { onclick: search }, icon('search'), 'Search'), status),
      results,
    ],
  });
  if (volume) loadVolume(volume);
  else if (initial) showCandidates(initial);
  else if (c.match_candidates && c.match_candidates.candidates && c.match_candidates.candidates.length) showCandidates(c.match_candidates);
  else search();
}

async function openEdit(id) {
  const c = await api(`/comics/${id}`);
  const f = {};
  const field = (key, label, type = 'text') => {
    f[key] = type === 'textarea' ? h('textarea', { rows: 5 }, c[key] || '') : h('input', { type, value: c[key] ?? '' });
    return h('label.field', label, f[key]);
  };
  const credits = h('textarea', { rows: 4, placeholder: 'writer: Name, Name\npenciller: Name' },
    Object.entries(groupBy(c.credits, 'role')).map(([r, l]) => `${r}: ${l.map((x) => x.name).join(', ')}`).join('\n'));
  const tagsField = h('textarea', { rows: 3, placeholder: 'character: Name, Name\nstory_arc: Name' },
    Object.entries(groupBy(c.tags, 'kind')).map(([k, l]) => `${k}: ${l.map((x) => x.name).join(', ')}`).join('\n'));
  const parseLines = (text, key) => text.split('\n').flatMap((line) => {
    const m = line.match(/^\s*([\w ]+?)\s*:\s*(.+)$/);
    if (!m) return [];
    return m[2].split(',').map((n) => n.trim()).filter(Boolean).map((name) => ({ name, [key]: m[1].trim().toLowerCase().replace(/\s+/g, '_') }));
  });
  const save = async () => {
    const body = {};
    for (const [k, el] of Object.entries(f)) body[k] = el.value.trim();
    body.credits = parseLines(credits.value, 'role');
    body.tags = parseLines(tagsField.value, 'kind');
    try {
      await api(`/comics/${id}`, { method: 'PATCH', body });
      m.close();
      toast('Saved', 'ok');
      refreshSoon();
      if (state.inspectorId === id) openInspector(id, { keepScroll: true });
    } catch (e) { errorToast(e); }
  };
  const m = modal({
    title: 'Edit metadata',
    wide: true,
    body: [
      h('div.row3', field('series', 'Series'), field('issue_number', 'Issue'), field('year', 'Year', 'number')),
      h('div.row3', field('title', 'Story title'), field('publisher', 'Publisher'), field('volume_year', 'Volume start year', 'number')),
      field('summary', 'Summary', 'textarea'),
      h('div.row2', h('label.field', 'Credits', credits, h('span.hint', 'One role per line: role: name, name')),
        h('label.field', 'Characters, teams, arcs', tagsField, h('span.hint', 'character / team / location / story_arc / genre'))),
    ],
    footer: [h('button.btn', { onclick: () => m.close() }, 'Cancel'), h('button.btn.primary', { onclick: save }, 'Save')],
  });
}

// ================================================================ import

function openImport() {
  let tab = 'folder';
  const body = h('div', { style: { display: 'grid', gap: '14px' } });
  const tabs = h('div.tabs');
  const pathInput = h('input', { type: 'text', placeholder: '/path/to/your/comics', value: store('lastImportPath') || '' });
  const browser = h('div.folder-browser');
  const modeVal = state.settings ? state.settings.import_mode : 'copy';
  const modes = h('div.radio-cards', [
    ['copy', 'Copy', 'Copy into the library folder and organise. Originals untouched.'],
    ['move', 'Move', 'Move into the library folder and organise.'],
    ['reference', 'Keep in place', 'Leave files where they are. Nothing is renamed.'],
  ].map(([v, t, d]) => h('label', h('input', { type: 'radio', name: 'mode', value: v, checked: v === modeVal }), h('strong', t), d)));

  const browse = async (p) => {
    try {
      const r = await api(`/fs/list${qs({ path: p })}`);
      if (!r.drives) pathInput.value = r.path;
      browser.replaceChildren(
        r.parent ? h('div.fb-row', { onclick: () => browse(r.parent) }, icon('chevronL'), r.parent === '::drives' ? 'Drives' : '..') : '',
        ...r.dirs.map((d) => h('div.fb-row', { onclick: () => browse(d.path) }, icon('folder'), d.name)),
        r.drives ? '' : h('div.fb-row', { style: { cursor: 'default', color: 'var(--text-3)' } }, `${r.comics} comic file${r.comics === 1 ? '' : 's'} directly in this folder`));
    } catch (e) { browser.replaceChildren(h('div.fb-row', e.message)); }
  };

  const fileInput = h('input', { type: 'file', multiple: true, accept: '.cbr,.cbz,.zip,.rar', hidden: true, onchange: () => { uploadFiles([...fileInput.files]); m.close(); } });
  const drop = h('div.dropzone', { onclick: () => fileInput.click() },
    icon('upload'), h('p', { style: { margin: '10px 0 4px', fontWeight: 600 } }, 'Drop comic files here or click to choose'),
    h('div.hint', '.cbr · .cbz · .zip / .rar batches (archives containing many comics are unpacked automatically)'));
  drop.addEventListener('dragover', (e) => { e.preventDefault(); e.stopPropagation(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault(); e.stopPropagation();
    uploadFiles([...e.dataTransfer.files]);
    m.close();
  });

  const draw = () => {
    tabs.replaceChildren(
      h('button', { class: tab === 'folder' ? 'active' : '', onclick: () => { tab = 'folder'; draw(); } }, 'From a folder'),
      h('button', { class: tab === 'upload' ? 'active' : '', onclick: () => { tab = 'upload'; draw(); } }, 'Upload files'));
    body.replaceChildren(...(tab === 'folder'
      ? [h('label.field', 'Folder (or a single file) on this computer', pathInput, h('span.hint', 'Sub-folders are scanned too. Already-imported files are skipped.')), browser,
        h('label.field', 'How should files be handled?', modes)]
      : [drop, fileInput]));
    go2.hidden = tab !== 'folder';
  };
  const start = async () => {
    const p = pathInput.value.trim();
    if (!p) return pathInput.focus();
    const mode = modes.querySelector('input:checked').value;
    try {
      const job = await api('/library/import', { method: 'POST', body: { path: p, mode } });
      store('lastImportPath', p);
      m.close();
      toast(job.total ? `Importing ${job.total} file${job.total === 1 ? '' : 's'}…` : 'No comic files found in that folder.', job.total ? 'info' : 'error');
      pollJobs(true);
    } catch (e) { errorToast(e); }
  };
  const go2 = h('button.btn.primary', { onclick: start }, 'Import');
  pathInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') start(); });
  const m = modal({
    title: 'Import comics', wide: true,
    body: [tabs, body],
    footer: [
      !state.stats.comicvine ? h('span.hint.left', 'Tip: add a ComicVine API key in Settings to identify comics automatically.') : null,
      h('button.btn', { onclick: () => m.close() }, 'Cancel'), go2],
  });
  draw();
  browse(pathInput.value || '');
}

async function uploadFiles(files) {
  files = files.filter((f) => /\.(cbr|cbz|zip|rar)$/i.test(f.name));
  if (!files.length) return toast('No .cbr, .cbz or .zip files in that drop.', 'error');
  const total = files.reduce((n, f) => n + f.size, 0);
  toast(`Uploading ${files.length} file${files.length === 1 ? '' : 's'} (${fmtBytes(total)})…`);
  // Upload in chunks so huge drops don't build a single giant request
  let batch = [];
  let size = 0;
  const send = async () => {
    if (!batch.length) return;
    const form = new FormData();
    for (const f of batch) form.append('files', f, f.name);
    batch = []; size = 0;
    await api('/library/upload', { method: 'POST', form });
    pollJobs(true);
  };
  try {
    for (const f of files) {
      batch.push(f);
      size += f.size;
      if (batch.length >= 20 || size > 500 * 1024 * 1024) await send();
    }
    await send();
  } catch (e) { errorToast(e); }
}

// global drag & drop
let dragDepth = 0;
const overlay = document.getElementById('drop-overlay');
const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
window.addEventListener('dragenter', (e) => { if (hasFiles(e)) { dragDepth++; overlay.hidden = false; } });
window.addEventListener('dragleave', (e) => { if (hasFiles(e) && --dragDepth <= 0) { dragDepth = 0; overlay.hidden = true; } });
window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
window.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  overlay.hidden = true;
  uploadFiles([...e.dataTransfer.files]);
});

// ================================================================ settings

async function openSettings() {
  const s = await api('/settings');
  state.settings = s;
  const key = h('input', { type: 'password', value: s.comicvine_api_key || '', placeholder: 'Paste your 40-character API key', autocomplete: 'off' });
  const keyStatus = h('span.hint');
  const libDir = h('input', { type: 'text', value: s.library_dir });
  const template = h('input', { type: 'text', value: s.naming_template });
  const preview = h('div.preview-path');
  const threshold = h('input', { type: 'range', min: '0.5', max: '0.95', step: '0.05', value: s.auto_accept_threshold, style: { accentColor: 'var(--accent)' } });
  const thresholdLabel = h('span', `${Math.round(s.auto_accept_threshold * 100)}%`);
  const autoId = h('input', { type: 'checkbox', checked: s.auto_identify === 'true' });
  const autoOrg = h('input', { type: 'checkbox', checked: s.auto_organize === 'true' });
  const modes = h('div.radio-cards', [['copy', 'Copy', 'Originals untouched'], ['move', 'Move', 'Into library folder'], ['reference', 'Keep in place', 'Never move files']]
    .map(([v, t, d]) => h('label', h('input', { type: 'radio', name: 'smode', value: v, checked: s.import_mode === v }), h('strong', t), d)));

  const updatePreview = () => {
    const t = template.value || '{publisher}/{series} ({volumeYear})/{series} #{issue:3} ({year})';
    const sample = { publisher: 'Image', series: 'Saga', volumeYear: 2012, year: 2018, title: 'Chapter Fifty-Four', volume: '' };
    preview.textContent = `${t.replace(/\{(\w+)(?::(\d+))?\}/g, (_, k, w) => (k === 'issue' ? '54'.padStart(w ? +w : 1, '0') : sample[k] ?? ''))}.cbz`;
  };
  template.addEventListener('input', updatePreview);
  threshold.addEventListener('input', () => { thresholdLabel.textContent = `${Math.round(threshold.value * 100)}%`; });
  updatePreview();

  const testKey = async () => {
    keyStatus.textContent = 'Testing…';
    try {
      await api('/settings', { method: 'PUT', body: { comicvine_api_key: key.value.trim() } });
      const r = await api('/settings/test-comicvine', { method: 'POST' });
      keyStatus.textContent = `✓ Connected${r.sample ? ` (found “${r.sample}”)` : ''}`;
      keyStatus.style.color = 'var(--ok)';
      loadStats();
    } catch (e) {
      keyStatus.textContent = `✗ ${e.message}`;
      keyStatus.style.color = 'var(--danger)';
    }
  };

  const save = async () => {
    try {
      state.settings = await api('/settings', {
        method: 'PUT',
        body: {
          comicvine_api_key: key.value.trim(), library_dir: libDir.value.trim(), naming_template: template.value.trim(),
          auto_accept_threshold: threshold.value, auto_identify: String(autoId.checked), auto_organize: String(autoOrg.checked),
          import_mode: modes.querySelector('input:checked').value,
        },
      });
      m.close();
      toast('Settings saved', 'ok');
      await loadStats();
      renderSidebar();
    } catch (e) { errorToast(e); }
  };

  const maint = async (path, label) => {
    try {
      const r = await api(path, { method: 'POST' });
      toast(r.removed != null ? `Removed ${r.removed} missing entr${r.removed === 1 ? 'y' : 'ies'}` : `${label} started`, 'ok');
      pollJobs(true);
      refreshSoon();
    } catch (e) { errorToast(e); }
  };

  const m = modal({
    title: 'Settings', wide: true,
    body: [
      h('div.section-title', { style: { margin: '4px 0 0' } }, 'ComicVine'),
      h('div.notice', 'ComicShelf identifies comics using the free ComicVine API. Get a key at ',
        h('a', { href: 'https://comicvine.gamespot.com/api/', target: '_blank', rel: 'noopener' }, 'comicvine.gamespot.com/api'),
        ' (free account required). Requests are cached and rate-limited to stay within ComicVine’s limits (~200 per hour).'),
      h('label.field', 'API key', h('div', { style: { display: 'flex', gap: '8px' } }, key, h('button.btn', { onclick: testKey }, 'Test')), keyStatus),
      h('label.switch', h('span', 'Identify new comics automatically', h('div.hint', 'Runs in the background after import')), autoId),
      h('label.field', h('span', 'Auto-accept confidence: ', thresholdLabel), threshold,
        h('span.hint', 'Matches below this (or too close to a runner-up) go to Needs Review instead of being applied.')),
      h('div.section-title', 'Library'),
      h('label.field', 'Library folder', libDir, h('span.hint', 'Where copied/moved comics are stored and organised.')),
      h('label.field', 'Default import mode', modes),
      h('label.switch', h('span', 'Keep library folder organised', h('div.hint', 'Rename and move files after identification (library folder only)')), autoOrg),
      h('label.field', 'File naming template', template,
        h('span.hint', 'Placeholders: {publisher} {series} {volumeYear} {year} {issue} {issue:3} {title} {volume}. "/" makes folders.'), preview),
      h('div.section-title', 'Maintenance'),
      h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
        h('button.btn', { onclick: () => { m.close(); identifyAll(false); } }, icon('wand'), 'Identify unidentified'),
        h('button.btn', { onclick: () => maint('/library/organize-all', 'Organising') }, icon('folder'), 'Organise all files'),
        h('button.btn', { onclick: () => maint('/library/prune', 'Cleanup') }, icon('refresh'), 'Remove missing files')),
      state.desktop ? h('div.section-title', 'Application') : null,
      state.desktop ? h('div', { style: { display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' } },
        h('button.btn.danger', { onclick: quitApp }, icon('x'), 'Quit ComicShelf'),
        h('span.hint', 'Stops the background server. Start it again from the Start menu or desktop shortcut.')) : null,
      h('div.hint', `Cover hashing (better matching): ${state.stats.imaging ? 'enabled' : 'unavailable — install the optional "sharp" package'}`),
    ],
    footer: [h('button.btn', { onclick: () => m.close() }, 'Cancel'), h('button.btn.primary', { onclick: save }, 'Save')],
  });
}

async function quitApp() {
  const ok = await confirmDialog({ title: 'Quit ComicShelf?', message: 'The ComicShelf server will stop. Running imports or identification will be interrupted.', confirm: 'Quit', danger: true });
  if (!ok) return;
  try { await api('/app/quit', { method: 'POST' }); } catch { /* server is going away */ }
  document.body.replaceChildren(h('div.empty', { style: { height: '100vh' } }, h('div',
    h('div.art', icon('book')), h('h2', 'ComicShelf has stopped'),
    h('p', 'You can close this tab. Start ComicShelf again from the Start menu or the desktop shortcut.'))));
}

// ================================================================ jobs

let jobsTimer = null;
let lastJobsSig = '';
let jobsCache = [];
async function pollJobs(force = false) {
  clearTimeout(jobsTimer);
  try {
    const r = await api('/jobs');
    jobsCache = r.jobs;
    const running = r.jobs.filter((j) => j.status === 'running' || j.status === 'queued');
    const btn = document.getElementById('jobs-btn');
    if (running.length) {
      const j = running.find((x) => x.status === 'running') || running[0];
      document.getElementById('jobs-label').textContent = `${j.label.replace(/ \d+ .*/, '')} ${j.done}/${j.total}${running.length > 1 ? ` (+${running.length - 1})` : ''}`;
      btn.hidden = false;
    } else btn.hidden = true;
    const sig = r.jobs.map((j) => `${j.id}:${j.done}:${j.status}`).join('|');
    if (sig !== lastJobsSig && lastJobsSig) {
      // Report finished jobs once
      for (const j of r.jobs) {
        if (j.status === 'done' && !lastJobsSig.includes(`${j.id}:${j.done}:done`) && Date.now() - j.finishedAt < 8000) {
          const extra = [j.added != null ? `${j.added} added` : null, j.skipped ? `${j.skipped} already in library` : null, j.failed ? `${j.failed} failed` : null].filter(Boolean).join(', ');
          toast(`${j.label} — done${extra ? ` (${extra})` : ''}`, j.failed ? 'error' : 'ok');
        }
        if (j.status === 'failed' && j.errors.length) toast(`${j.label} stopped: ${j.errors[j.errors.length - 1].error}`, 'error', 8000);
      }
      refreshSoon();
    }
    lastJobsSig = sig;
    jobsTimer = setTimeout(pollJobs, running.length || force ? 1000 : 6000);
  } catch {
    jobsTimer = setTimeout(pollJobs, 5000);
  }
}

document.getElementById('jobs-btn').addEventListener('click', () => {
  const list = h('div.jobs-list');
  const draw = () => list.replaceChildren(...(jobsCache.length ? jobsCache : []).map((j) => h('div.job',
    h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: '10px' } }, h('strong', j.label), h('span.hint', j.status)),
    h('div.bar', h('i', { style: { width: `${j.total ? (j.done / j.total) * 100 : 100}%` } })),
    h('div.hint', `${j.done} / ${j.total}${j.failed ? ` · ${j.failed} failed` : ''}${j.skipped ? ` · ${j.skipped} skipped` : ''}${j.current ? ` · ${j.current}` : ''}`),
    j.errors.length ? h('div.errs', j.errors.map((e) => h('div', `${e.item}: ${e.error}`))) : null,
    j.status === 'running' ? h('button.btn.small', { style: { marginTop: '8px' }, onclick: () => api(`/jobs/${j.id}/cancel`, { method: 'POST' }) }, 'Cancel') : null)));
  draw();
  const t = setInterval(draw, 1000);
  modal({ title: 'Background tasks', body: list, onClose: () => clearInterval(t) });
});

// ================================================================ reader

async function openReader(id, page) {
  try {
    const c = await api(`/comics/${id}`);
    if (!c.file_exists) return toast(`File not found: ${c.path}`, 'error');
    const start = page != null ? page : c.read_status === 'read' ? 0 : c.read_page || 0;
    reader.open(c, start);
  } catch (e) { errorToast(e); }
}

// ================================================================ top bar & keyboard

function applyViewMode() {
  document.querySelectorAll('#view-toggle button').forEach((b) => b.classList.toggle('active', b.dataset.mode === state.viewMode));
  document.documentElement.style.setProperty('--cover-w', `${state.coverSize}px`);
  document.getElementById('cover-size').value = state.coverSize;
}

document.querySelectorAll('#view-toggle button').forEach((b) => b.addEventListener('click', () => {
  state.viewMode = b.dataset.mode;
  store('viewMode', state.viewMode);
  applyViewMode();
  render();
}));
document.getElementById('cover-size').addEventListener('input', (e) => {
  state.coverSize = +e.target.value;
  store('coverSize', state.coverSize);
  applyViewMode();
});
document.getElementById('import-btn').addEventListener('click', openImport);
document.getElementById('settings-btn').addEventListener('click', openSettings);
document.getElementById('sidebar-toggle').addEventListener('click', () => $sidebar.classList.toggle('open'));
function closeMobileSidebar() { $sidebar.classList.remove('open'); }

$search.addEventListener('input', debounce(() => {
  state.q = $search.value.trim();
  // Search the whole library unless we're in a view that filters sensibly
  const r = state.route;
  if (state.q && r && !['library', 'list', 'series', 'browse'].includes(r.name)) go('#/library/all');
  else render();
}, 220));

document.addEventListener('keydown', (e) => {
  if (!document.getElementById('reader').hidden || document.getElementById('modal-root').children.length) return;
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
  if (e.key === '/' && !typing) { e.preventDefault(); $search.focus(); $search.select(); return; }
  if (e.key === 'Escape') {
    if (typing) { document.activeElement.blur(); return; }
    if (state.selected.size) { state.selected.clear(); syncSelection(); }
    else if (state.inspectorId) closeInspector();
    return;
  }
  if (typing) return;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a' && state.items.length) {
    e.preventDefault();
    state.items.forEach((c) => state.selected.add(c.id));
    syncSelection();
  }
  if (e.key === 'Enter' && state.selected.size === 1) openReader([...state.selected][0]);
  if ((e.key === 'Delete' || e.key === 'Backspace') && state.selected.size) removeComics([...state.selected]);
  if (['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(e.key) && state.items.length) {
    const cards = [...$main.querySelectorAll('[data-id]')];
    if (!cards.length) return;
    const cur = cards.findIndex((el) => el === document.activeElement);
    let cols = 1;
    if (state.viewMode === 'grid' && cards.length > 1) {
      const top = cards[0].getBoundingClientRect().top;
      cols = cards.filter((el) => el.getBoundingClientRect().top === top).length || 1;
    }
    const delta = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key];
    const next = cards[Math.max(0, Math.min(cards.length - 1, cur < 0 ? 0 : cur + delta))];
    e.preventDefault();
    next.focus();
    select(Number(next.dataset.id), e.shiftKey ? { shiftKey: true } : {});
  }
});

// ================================================================ boot

(async function boot() {
  applyViewMode();
  await loadStats();
  api('/settings').then((s) => { state.settings = s; }).catch(() => {});
  api('/ping').then((p) => { state.desktop = p.desktop; }).catch(() => {});
  await render();
  pollJobs();
  const params = new URLSearchParams(location.search);
  if (params.get('read')) openReader(Number(params.get('read')));
})();
