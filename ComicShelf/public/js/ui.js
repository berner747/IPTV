// Small UI toolkit: API client, element builder, icons, modals, toasts, context menu.

export async function api(path, { method = 'GET', body, form, signal, keepalive } = {}) {
  const opts = { method, signal, keepalive, headers: {} };
  if (form) opts.body = form;
  else if (body !== undefined) {
    opts.body = JSON.stringify(body);
    opts.headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`/api${path}`, opts);
  const isJson = (res.headers.get('content-type') || '').includes('json');
  const data = isJson ? await res.json() : await res.text();
  if (!res.ok) {
    const err = new Error((data && data.error) || `Request failed (${res.status})`);
    err.status = res.status;
    err.code = data && data.code;
    throw err;
  }
  return data;
}

export const qs = (o) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
};

/** h('div.card#id', { onclick, dataset, style }, ...children) */
export function h(tag, attrs, ...children) {
  if (attrs == null || typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs)) {
    children.unshift(attrs);
    attrs = {};
  }
  const m = tag.match(/^([a-z0-9-]+)?((?:[.#][\w-]+)*)$/i);
  const el = document.createElement(m[1] || 'div');
  for (const part of (m[2] || '').match(/[.#][\w-]+/g) || []) {
    if (part[0] === '.') el.classList.add(part.slice(1));
    else el.id = part.slice(1);
  }
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'class') el.className += ` ${v}`;
    else if (k === 'html') el.innerHTML = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

const ICONS = {
  play: '<path d="M7 4.5v15l13-7.5z" fill="currentColor" stroke="none"/>',
  book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2V5z"/><path d="M4 19a2 2 0 0 1 2-2h13"/>',
  grid: '<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/>',
  stack: '<path d="m12 3 9 5-9 5-9-5 9-5z"/><path d="m3 13 9 5 9-5"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  bookmark: '<path d="M6 3h12v18l-6-4.5L6 21z"/>',
  dot: '<circle cx="12" cy="12" r="4" fill="currentColor"/>',
  star: '<path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>',
  alert: '<path d="M12 3 2 20h20L12 3z"/><path d="M12 10v4M12 17h.01"/>',
  building: '<path d="M4 21V5l8-2v18M12 8h8v13M8 8h.01M8 12h.01M8 16h.01M16 12h.01M16 16h.01"/>',
  arc: '<path d="M4 18c2-8 14-8 16 0"/><circle cx="4" cy="18" r="1.5"/><circle cx="20" cy="18" r="1.5"/><circle cx="12" cy="10" r="1.5"/>',
  mask: '<path d="M3 7c3-2 15-2 18 0 0 6-3 11-9 11S3 13 3 7z"/><path d="M8 11h2M14 11h2"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6"/>',
  pen: '<path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="m13.5 6.5 4 4"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  wand: '<path d="m4 20 10-10M14 4v3M12.5 5.5h3M19 9v3M17.5 10.5h3M18 3l.01.01M9 3l.01.01"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  heart: '<path d="M12 20s-7.5-4.6-9-9.5C2 6.8 4.6 4 7.5 4c2 0 3.5 1.1 4.5 2.6C13 5.1 14.5 4 16.5 4 19.4 4 22 6.8 21 10.5 19.5 15.4 12 20 12 20z"/>',
  chevronL: '<path d="m15 5-7 7 7 7"/>',
  chevronR: '<path d="m9 5 7 7-7 7"/>',
  back: '<path d="M19 12H5m6-6-6 6 6 6"/>',
  expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  shrink: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
  sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01"/>',
  thumbs: '<rect x="3" y="14" width="5" height="7" rx="1"/><rect x="10" y="14" width="5" height="7" rx="1"/><rect x="17" y="14" width="4" height="7" rx="1"/><rect x="3" y="3" width="18" height="8" rx="1"/>',
  zoomIn: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M11 8v6M8 11h6"/>',
  zoomOut: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M8 11h6"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.8-4M4 4v4h4M4 13a8 8 0 0 0 14.8 4M20 20v-4h-4"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5h.01"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.6 9.6 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  upload: '<path d="M12 16V4m0 0-5 5m5-5 5 5M5 20h14"/>',
  move: '<path d="M5 9 2 12l3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20"/>',
};

export function icon(name, cls) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  if (cls) s.setAttribute('class', cls);
  s.innerHTML = ICONS[name] || '';
  return s;
}

// ---------------------------------------------------------------- toasts

export function toast(message, type = 'info', ms = 3800) {
  const el = h('div.toast', { class: type }, message);
  document.getElementById('toasts').append(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity .3s';
    setTimeout(() => el.remove(), 320);
  }, ms);
}

export function errorToast(e) {
  toast(e.message || String(e), 'error', 6000);
}

// ---------------------------------------------------------------- modal

/**
 * modal({ title, body, footer, wide, onClose }) → { close, el }
 * body/footer can be nodes or arrays of nodes.
 */
export function modal({ title, body, footer, wide = false, onClose }) {
  const root = document.getElementById('modal-root');
  const prevFocus = document.activeElement;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    backdrop.remove();
    document.removeEventListener('keydown', onKey, true);
    if (onClose) onClose();
    if (prevFocus && prevFocus.focus) prevFocus.focus();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  };
  const box = h('div.modal', { class: wide ? 'wide' : '', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('header', h('h3', title), h('button.icon-btn', { onclick: close, 'aria-label': 'Close' }, icon('x'))),
    h('div.body', body),
    footer ? h('footer', footer) : null);
  const backdrop = h('div.modal-backdrop', {
    onmousedown: (e) => {
      if (e.target === backdrop) close();
    },
  }, box);
  root.append(backdrop);
  document.addEventListener('keydown', onKey, true);
  setTimeout(() => {
    const f = box.querySelector('[autofocus], input, select, textarea, .btn.primary');
    if (f) f.focus();
  }, 30);
  return { close, el: box };
}

export function confirmDialog({ title, message, confirm = 'OK', danger = false, extra }) {
  return new Promise((resolve) => {
    let result = false;
    const m = modal({
      title,
      body: [h('p', { style: { margin: 0, color: 'var(--text-2)' } }, message), extra || null],
      footer: [
        h('button.btn', { onclick: () => m.close() }, 'Cancel'),
        h('button.btn', { class: danger ? 'danger' : 'primary', onclick: () => { result = true; m.close(); } }, confirm),
      ],
      onClose: () => resolve(result),
    });
  });
}

export function promptDialog({ title, label, value = '', confirm = 'Save' }) {
  return new Promise((resolve) => {
    let result = null;
    const input = h('input', { type: 'text', value, autofocus: true });
    const submit = () => { result = input.value.trim(); m.close(); };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
    const m = modal({
      title,
      body: h('label.field', label, input),
      footer: [h('button.btn', { onclick: () => m.close() }, 'Cancel'), h('button.btn.primary', { onclick: submit }, confirm)],
      onClose: () => resolve(result || null),
    });
  });
}

// ---------------------------------------------------------------- context menu

export function contextMenu(x, y, items) {
  const menu = document.getElementById('ctxmenu');
  menu.innerHTML = '';
  for (const it of items) {
    if (!it) continue;
    if (it === '-') menu.append(h('hr'));
    else {
      menu.append(h('button', {
        onclick: () => { hide(); it.action(); },
      }, it.icon ? icon(it.icon) : null, it.label));
    }
  }
  menu.hidden = false;
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.min(x, innerWidth - r.width - 8)}px`;
  menu.style.top = `${Math.min(y, innerHeight - r.height - 8)}px`;
  const hide = () => {
    menu.hidden = true;
    document.removeEventListener('mousedown', outside, true);
    document.removeEventListener('keydown', esc, true);
  };
  const outside = (e) => { if (!menu.contains(e.target)) hide(); };
  const esc = (e) => { if (e.key === 'Escape') hide(); };
  setTimeout(() => {
    document.addEventListener('mousedown', outside, true);
    document.addEventListener('keydown', esc, true);
  });
}

// ---------------------------------------------------------------- misc

export function store(key, value) {
  try {
    if (value === undefined) {
      const v = localStorage.getItem(`comicshelf:${key}`);
      return v == null ? undefined : JSON.parse(v);
    }
    localStorage.setItem(`comicshelf:${key}`, JSON.stringify(value));
  } catch {
    /* storage unavailable */
  }
  return value;
}

export function debounce(fn, ms) {
  let t;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}

export function comicTitle(c) {
  const s = c.series || c.file_name || 'Untitled';
  return c.issue_number != null && c.issue_number !== '' ? `${s} #${c.issue_number}` : s;
}

export function fmtDate(d) {
  if (!d) return '';
  const dt = new Date(d.length === 10 ? `${d}T12:00:00` : d);
  if (Number.isNaN(dt.getTime())) return d;
  return dt.toLocaleDateString(undefined, { year: 'numeric', month: 'short', ...(d.endsWith('-01') ? {} : { day: 'numeric' }) });
}

export function fmtBytes(n) {
  if (!n) return '';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i ? 1 : 0)} ${u[i]}`;
}

export function scoreBadge(score) {
  if (score == null) return null;
  const pct = Math.round(score * 100);
  return h('span.score', { class: pct >= 75 ? 'hi' : pct >= 50 ? 'mid' : 'lo' }, `${pct}%`);
}

const AVATAR_COLORS = ['#ff5a4e', '#ffb547', '#4ea8ff', '#3ccf8e', '#b07cff', '#ff7ab6', '#33c2c2', '#e8915a'];
export function avatarColor(name) {
  let x = 0;
  for (const ch of name) x = (x * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[x % AVATAR_COLORS.length];
}

export function initials(name) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
}

/** Lazy cover image with fade-in and text placeholder. */
export function coverEl(comicId, title, { src } = {}) {
  const wrap = h('div.cover');
  const ph = h('div.placeholder', title || '');
  wrap.append(ph);
  if (comicId || src) {
    const img = h('img', { loading: 'lazy', decoding: 'async', alt: '', draggable: false });
    img.onload = () => { img.classList.add('loaded'); ph.remove(); };
    img.onerror = () => img.remove();
    img.src = src || `/api/comics/${comicId}/cover`;
    wrap.prepend(img);
  }
  return wrap;
}
