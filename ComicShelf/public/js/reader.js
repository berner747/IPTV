import { api, h, icon, store, comicTitle } from './ui.js';

/**
 * Comic reader.
 *  - Single page, two-page spreads (cover alone, wide pages alone) or automatic by window shape
 *  - Fit: page / width / height / original, plus zoom and drag-to-pan
 *  - Left-to-right or right-to-left (manga) reading
 *  - Keyboard, click zones, swipe, mouse wheel; Space scrolls tall pages before turning
 *  - Preloads upcoming pages, saves progress, offers the next issue at the end
 */

const FITS = [
  ['page', 'Fit page', 'P'],
  ['width', 'Fit width', 'W'],
  ['height', 'Fit height', 'H'],
  ['original', 'Original size', '1:1'],
];
const LAYOUTS = [['single', 'Single page', '1'], ['double', 'Two-page spread', '2'], ['auto', 'Automatic', 'A']];

export class Reader {
  constructor({ onClose, onOpenComic }) {
    this.el = document.getElementById('reader');
    this.onClose = onClose;
    this.onOpenComic = onOpenComic;
    this.prefs = {
      fit: 'page', layout: 'auto', direction: 'ltr', bg: 'black', thumbs: false,
      ...(store('readerPrefs') || {}),
    };
    this.cache = new Map(); // page index -> { img, promise, w, h }
    this.onKey = this.onKey.bind(this);
    this.onResize = () => this.layout();
    this.onFs = () => this.syncButtons();
    this.onPointerMove = (e) => this.pointerMove(e);
    this.onPointerUp = (e) => this.pointerUp(e);
    this.attached = false;
  }

  attach() {
    if (this.attached) return;
    this.attached = true;
    document.addEventListener('keydown', this.onKey, true);
    window.addEventListener('resize', this.onResize);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    document.addEventListener('fullscreenchange', this.onFs);
  }

  detach() {
    if (!this.attached) return;
    this.attached = false;
    document.removeEventListener('keydown', this.onKey, true);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    document.removeEventListener('fullscreenchange', this.onFs);
  }

  // ---------------------------------------------------------------- lifecycle

  async open(comic, startPage = 0) {
    if (this.comic && !this.el.hidden) this.saveProgress(true); // switching issues inside the reader
    this.comic = comic;
    this.count = comic.page_count || 0;
    this.page = Math.max(0, Math.min(startPage, Math.max(0, this.count - 1)));
    this.zoom = 1;
    this.cache.clear();
    this.shown = [];
    this.direction = store(`dir:${comic.id}`) || (comic.manga ? 'rtl' : this.prefs.direction);
    this.build();
    this.el.hidden = false;
    this.attach();
    this.stage.focus();
    this.showUi(true);

    try {
      const r = await api(`/comics/${comic.id}/pages`);
      this.count = r.count;
    } catch (e) {
      this.loading.replaceChildren(h('div', { style: { color: '#f88' } }, e.message));
      return;
    }
    if (!this.count) {
      this.loading.replaceChildren(h('div', 'This archive has no pages.'));
      return;
    }
    this.page = Math.min(this.page, this.count - 1);
    this.slider.max = String(this.count - 1);
    this.buildThumbs();
    await this.go(this.page);
  }

  close() {
    this.saveProgress(true);
    this.detach();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    clearTimeout(this.hideTimer);
    this.el.hidden = true;
    this.el.replaceChildren();
    this.cache.clear();
    if (this.onClose) this.onClose();
  }

  // ---------------------------------------------------------------- DOM

  build() {
    const c = this.comic;
    const seg = (items, cur, onPick, cls = '') => h('div.r-seg', { class: cls }, items.map(([v, label, short]) => h('button', {
      class: v === cur ? 'active' : '', title: label, 'aria-label': label, dataset: { v }, onclick: () => onPick(v),
    }, short)));

    this.titleEl = h('div.r-title', h('b', comicTitle(c)), h('span', c.title || c.publisher || ''));
    this.fitSeg = seg(FITS, this.prefs.fit, (v) => this.setPref('fit', v), 'hide-sm');
    this.layoutSeg = seg(LAYOUTS, this.prefs.layout, (v) => this.setPref('layout', v), 'hide-sm');
    this.dirBtn = h('div.r-seg', h('button', { title: 'Reading direction (M)', onclick: () => this.toggleDirection() }, ''));
    this.fsBtn = h('button.icon-btn', { title: 'Full screen (F)', 'aria-label': 'Full screen', onclick: () => this.toggleFullscreen() }, icon('expand'));
    this.thumbBtn = h('button.icon-btn', { title: 'Page thumbnails (T)', 'aria-label': 'Page thumbnails', onclick: () => this.setPref('thumbs', !this.prefs.thumbs) }, icon('thumbs'));

    const top = h('div.r-top',
      h('button.icon-btn', { title: 'Back to library (Esc)', 'aria-label': 'Close reader', onclick: () => this.close() }, icon('back')),
      this.titleEl,
      this.layoutSeg, this.fitSeg, this.dirBtn,
      h('span.r-sep.hide-sm'),
      h('button.icon-btn.hide-sm', { title: 'Zoom out (−)', 'aria-label': 'Zoom out', onclick: () => this.setZoom(this.zoom / 1.25) }, icon('zoomOut')),
      h('button.icon-btn.hide-sm', { title: 'Zoom in (+)', 'aria-label': 'Zoom in', onclick: () => this.setZoom(this.zoom * 1.25) }, icon('zoomIn')),
      this.thumbBtn,
      h('button.icon-btn', { title: 'Reader settings', 'aria-label': 'Reader settings', onclick: () => this.toggleMenu() }, icon('sliders')),
      h('button.icon-btn.hide-sm', { title: 'Keyboard shortcuts (?)', 'aria-label': 'Keyboard shortcuts', onclick: () => this.toggleHelp() }, icon('help')),
      this.fsBtn);

    this.spread = h('div.spread');
    this.loading = h('div.r-loading', h('div.spinner'));
    this.stage = h('div.stage', { tabindex: 0 }, this.spread);
    this.hintL = h('div.r-hint.left', icon('chevronL'));
    this.hintR = h('div.r-hint.right', icon('chevronR'));
    this.rtoast = h('div.r-toast');

    this.slider = h('input', { type: 'range', min: '0', max: String(Math.max(0, this.count - 1)), value: String(this.page), 'aria-label': 'Page' });
    this.pn = h('span.pn', '');
    this.slider.addEventListener('input', () => {
      const v = this.sliderToPage(+this.slider.value);
      this.pn.textContent = `${v + 1} / ${this.count}`;
    });
    this.slider.addEventListener('change', () => this.go(this.sliderToPage(+this.slider.value)));
    this.thumbs = h('div.thumbs');
    const bottom = h('div.r-bottom', this.thumbs, h('div.scrub', this.pn, this.slider,
      h('span.pn.hide-sm', { style: { minWidth: '0' } }, '')));

    this.el.replaceChildren(top, this.stage, this.loading, this.hintL, this.hintR, this.rtoast, bottom);
    this.el.dataset.bg = this.prefs.bg;
    this.bindStage();
    this.syncButtons();
  }

  buildThumbs() {
    this.thumbs.replaceChildren();
    for (let i = 0; i < this.count; i++) {
      this.thumbs.append(h('button', { onclick: () => this.go(i), title: `Page ${i + 1}`, dataset: { i } },
        h('img', { loading: 'lazy', src: this.pageUrl(i), alt: '' }), h('span', i + 1)));
    }
    this.thumbs.hidden = !this.prefs.thumbs;
  }

  syncButtons() {
    const mark = (seg, v) => seg.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.v === v));
    mark(this.fitSeg, this.prefs.fit);
    mark(this.layoutSeg, this.prefs.layout);
    const b = this.dirBtn.querySelector('button');
    b.textContent = this.direction === 'rtl' ? '← RTL' : 'LTR →';
    b.title = this.direction === 'rtl' ? 'Right-to-left (manga). Press M to switch.' : 'Left-to-right. Press M to switch.';
    b.classList.toggle('active', this.direction === 'rtl');
    this.thumbBtn.classList.toggle('active', this.prefs.thumbs);
    if (this.thumbs) this.thumbs.hidden = !this.prefs.thumbs;
    this.fsBtn.replaceChildren(icon(document.fullscreenElement ? 'shrink' : 'expand'));
    // RTL: slider reads right to left too
    this.slider.style.direction = this.direction === 'rtl' ? 'rtl' : 'ltr';
  }

  setPref(key, value) {
    this.prefs[key] = value;
    store('readerPrefs', this.prefs);
    if (key === 'bg') this.el.dataset.bg = value;
    if (key === 'fit') { this.zoom = 1; this.flash(FITS.find((f) => f[0] === value)[1]); }
    if (key === 'layout') { this.flash(LAYOUTS.find((f) => f[0] === value)[1]); this.syncButtons(); this.go(this.page); return; }
    this.syncButtons();
    this.layout();
  }

  toggleDirection() {
    this.direction = this.direction === 'rtl' ? 'ltr' : 'rtl';
    store(`dir:${this.comic.id}`, this.direction);
    this.flash(this.direction === 'rtl' ? 'Right-to-left (manga)' : 'Left-to-right');
    this.syncButtons();
    this.render();
  }

  toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else this.el.requestFullscreen().catch(() => {});
  }

  toggleMenu() {
    const existing = this.el.querySelector('.r-menu');
    if (existing) return existing.remove();
    const bgSeg = h('div.r-seg', [['black', 'Black'], ['gray', 'Gray'], ['white', 'White']].map(([v, l]) => h('button', {
      class: this.prefs.bg === v ? 'active' : '', onclick: (e) => {
        this.setPref('bg', v);
        e.target.parentNode.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === e.target));
      },
    }, l)));
    const menu = h('div.r-menu',
      h('label', 'Page layout', h('div.r-seg', LAYOUTS.map(([v, l]) => h('button', { class: this.prefs.layout === v ? 'active' : '', onclick: () => { this.setPref('layout', v); menu.remove(); } }, l.replace('Two-page spread', 'Spread'))))),
      h('label', 'Fit', h('div.r-seg', FITS.map(([v, , s]) => h('button', { class: this.prefs.fit === v ? 'active' : '', onclick: () => { this.setPref('fit', v); menu.remove(); } }, s)))),
      h('label', 'Background', bgSeg),
      h('label', 'Direction', h('div.r-seg',
        h('button', { class: this.direction === 'ltr' ? 'active' : '', onclick: () => { if (this.direction !== 'ltr') this.toggleDirection(); menu.remove(); } }, 'Left → right'),
        h('button', { class: this.direction === 'rtl' ? 'active' : '', onclick: () => { if (this.direction !== 'rtl') this.toggleDirection(); menu.remove(); } }, 'Manga ←'))));
    this.el.append(menu);
  }

  toggleHelp() {
    const existing = this.el.querySelector('.help');
    if (existing) return existing.remove();
    const rows = [
      ['→ / ←', 'Next / previous page (reversed in manga mode)'], ['Space / ⇧Space', 'Scroll down, then next page / back'],
      ['Home / End', 'First / last page'], ['F', 'Full screen'], ['D', 'Cycle single / spread / auto'],
      ['M', 'Toggle manga (right-to-left)'], ['W H P O', 'Fit width / height / page / original'],
      ['+ / − / 0', 'Zoom in / out / reset'], ['T', 'Page thumbnails'], ['N', 'Next issue'],
      ['Click', 'Left/right edges turn pages, middle shows controls'], ['Esc', 'Close'],
    ];
    const help = h('div.help', { onclick: () => help.remove() },
      h('div', h('h3', 'Keyboard shortcuts'), h('dl', rows.flatMap(([k, d]) => [h('dt', k.split(' ').map((x) => (x === '/' ? ' / ' : h('kbd', x)))), h('dd', d)]))));
    this.el.append(help);
  }

  flash(text) {
    this.rtoast.textContent = text;
    this.rtoast.classList.add('show');
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => this.rtoast.classList.remove('show'), 1100);
  }

  // ---------------------------------------------------------------- page loading

  pageUrl(i) {
    return `/api/comics/${this.comic.id}/pages/${i}`;
  }

  load(i) {
    if (i < 0 || i >= this.count) return Promise.resolve(null);
    let e = this.cache.get(i);
    if (!e) {
      const img = new Image();
      img.decoding = 'async';
      img.draggable = false;
      e = { img, w: 0, h: 0 };
      e.promise = new Promise((resolve) => {
        img.onload = () => { e.w = img.naturalWidth; e.h = img.naturalHeight; resolve(e); };
        img.onerror = () => { e.error = true; resolve(e); };
      });
      img.src = this.pageUrl(i);
      this.cache.set(i, e);
      // Bound memory: drop far-away pages
      if (this.cache.size > 24) {
        for (const k of this.cache.keys()) {
          if (Math.abs(k - this.page) > 10) this.cache.delete(k);
          if (this.cache.size <= 16) break;
        }
      }
    }
    return e.promise;
  }

  isWide(e) {
    return e && e.w > e.h * 1.05;
  }

  useSpreads() {
    if (this.prefs.layout === 'double') return true;
    if (this.prefs.layout === 'single') return false;
    return window.innerWidth > window.innerHeight * 1.15 && window.innerWidth >= 900;
  }

  /** Which pages are shown together starting at `p`. */
  async pagesAt(p) {
    const cur = await this.load(p);
    if (!this.useSpreads() || p === 0 || p >= this.count - 1 || this.isWide(cur)) return [p];
    const next = await this.load(p + 1);
    if (this.isWide(next) || !next || next.error) return [p];
    return [p, p + 1];
  }

  /** Start of the spread that ends just before `p`. */
  async prevStart(p) {
    const q = p - 1;
    if (q <= 0) return 0;
    if (!this.useSpreads()) return q;
    const e = await this.load(q);
    if (this.isWide(e)) return q;
    const e2 = await this.load(q - 1);
    if (q - 1 === 0 || this.isWide(e2)) return q;
    // q-1 and q pair up only if q-1 isn't itself the second half of an earlier pair: walk from a
    // known anchor (the cover or last wide page) to keep pairing consistent in both directions.
    let start = 1;
    for (let i = q - 1; i >= 1; i--) {
      const c = this.cache.get(i);
      if (c && this.isWide(c)) { start = i + 1; break; }
    }
    return (q - start) % 2 === 1 ? q - 1 : q;
  }

  // ---------------------------------------------------------------- navigation

  async go(p, { fromEnd = false } = {}) {
    p = Math.max(0, Math.min(this.count - 1, p));
    // Align to spread pairing (so a saved/slider page that is the right half of a spread shows the whole spread)
    if (this.useSpreads() && p > 0) {
      const aligned = await this.prevStart(p + 1);
      if (aligned <= p) p = aligned;
    }
    const token = (this.navToken = (this.navToken || 0) + 1);
    this.loading.hidden = this.cache.get(p) && this.cache.get(p).w > 0;
    if (!this.loading.hidden) this.loading.replaceChildren(h('div.spinner'));
    const pages = await this.pagesAt(p);
    if (token !== this.navToken) return;
    this.page = p;
    this.shown = pages;
    this.zoom = this.prefs.fit === 'width' ? this.zoom : 1;
    this.render();
    this.stage.scrollTop = fromEnd ? this.stage.scrollHeight : 0;
    this.stage.scrollLeft = this.direction === 'rtl' ? this.stage.scrollWidth : 0;
    this.loading.hidden = true;
    this.updateChrome();
    this.saveProgress();
    // Preload ahead (and one behind)
    for (let i = 1; i <= 4; i++) this.load(p + pages.length - 1 + i);
    this.load(p - 1);
  }

  async next() {
    const end = this.page + this.shown.length;
    if (end >= this.count) return this.showEnd();
    this.go(end);
  }

  async prev({ fromEnd = false } = {}) {
    if (this.page <= 0) return this.flash('First page');
    this.go(await this.prevStart(this.page), { fromEnd });
  }

  /** Visual left/right → logical direction. */
  left() { return this.direction === 'rtl' ? this.next() : this.prev(); }
  right() { return this.direction === 'rtl' ? this.prev() : this.next(); }

  updateChrome() {
    const last = this.page + this.shown.length - 1;
    const label = this.shown.length > 1 ? `${this.page + 1}–${last + 1} / ${this.count}` : `${this.page + 1} / ${this.count}`;
    this.pn.textContent = label;
    this.slider.value = String(this.page);
    this.thumbs.querySelectorAll('button.current').forEach((b) => b.classList.remove('current'));
    for (const i of this.shown) {
      const b = this.thumbs.children[i];
      if (b) {
        b.classList.add('current');
        if (!this.thumbs.hidden) b.scrollIntoView({ block: 'nearest', inline: 'center' });
      }
    }
  }

  sliderToPage(v) {
    return Math.max(0, Math.min(this.count - 1, v));
  }

  // ---------------------------------------------------------------- rendering

  render() {
    const entries = this.shown.map((i) => this.cache.get(i)).filter(Boolean);
    const ordered = this.direction === 'rtl' ? [...entries].reverse() : entries;
    this.spread.replaceChildren(...ordered.map((e) => {
      if (e.error) return h('div', { style: { color: '#f88', padding: '40px' } }, 'Could not load this page');
      return e.img;
    }));
    this.layout();
  }

  layout() {
    const entries = this.shown.map((i) => this.cache.get(i)).filter((e) => e && e.w);
    if (!entries.length) return;
    const W = this.stage.clientWidth;
    const H = this.stage.clientHeight;
    // Scale every page of the spread to a common height, then fit the whole spread.
    const refH = Math.max(...entries.map((e) => e.h));
    const widths = entries.map((e) => e.w * (refH / e.h));
    const totalW = widths.reduce((a, b) => a + b, 0);
    let scale;
    switch (this.prefs.fit) {
      case 'width': scale = W / totalW; break;
      case 'height': scale = H / refH; break;
      case 'original': scale = 1; break;
      default: scale = Math.min(W / totalW, H / refH);
    }
    scale *= this.zoom;
    entries.forEach((e, i) => {
      e.img.style.width = `${Math.round(widths[i] * scale)}px`;
      e.img.style.height = `${Math.round(refH * scale)}px`;
    });
    const overflow = totalW * scale > W + 1 || refH * scale > H + 1;
    this.stage.classList.toggle('grab', overflow);
  }

  setZoom(z) {
    const old = this.zoom;
    this.zoom = Math.max(0.25, Math.min(6, z));
    // Keep the centre of the view in place
    const s = this.stage;
    const cx = (s.scrollLeft + s.clientWidth / 2) / (s.scrollWidth || 1);
    const cy = (s.scrollTop + s.clientHeight / 2) / (s.scrollHeight || 1);
    this.layout();
    s.scrollLeft = cx * s.scrollWidth - s.clientWidth / 2;
    s.scrollTop = cy * s.scrollHeight - s.clientHeight / 2;
    if (Math.abs(old - this.zoom) > 0.001) this.flash(`${Math.round(this.zoom * 100)}%`);
  }

  // ---------------------------------------------------------------- input

  bindStage() {
    const s = this.stage;
    this.drag = null;
    s.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      this.drag = { x: e.clientX, y: e.clientY, sl: s.scrollLeft, st: s.scrollTop, moved: false, t: Date.now(), touch: e.pointerType === 'touch' };
    });
    s.addEventListener('wheel', (e) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        this.setZoom(this.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
        return;
      }
      // When the page fits, the wheel turns pages
      const fits = s.scrollHeight <= s.clientHeight + 2 && s.scrollWidth <= s.clientWidth + 2;
      if (fits && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        const now = Date.now();
        if (now - (this.lastWheel || 0) < 350) return;
        this.lastWheel = now;
        if (e.deltaY > 0) this.next(); else this.prev();
      }
    }, { passive: false });
    s.addEventListener('dblclick', (e) => {
      const x = e.clientX / window.innerWidth;
      if (x >= 0.3 && x <= 0.7) this.setZoom(this.zoom > 1.01 ? 1 : 2);
    });
  }

  pointerMove(e) {
    const drag = this.drag;
    if (!drag) { this.pokeUi(e); return; }
    const s = this.stage;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 6) drag.moved = true;
    if (drag.moved && s.classList.contains('grab') && !drag.touch) {
      s.classList.add('grabbing');
      s.scrollLeft = drag.sl - dx;
      s.scrollTop = drag.st - dy;
    }
  }

  pointerUp(e) {
    const d = this.drag;
    this.drag = null;
    if (!d || this.el.hidden) return;
    const s = this.stage;
    s.classList.remove('grabbing');
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    // Swipe (touch): a horizontal flick turns pages when not zoomed in
    if (d.touch && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5 && Date.now() - d.t < 600 && s.scrollWidth <= s.clientWidth + 2) {
      if (dx < 0) this.right(); else this.left();
      return;
    }
    if (d.moved) return;
    if (e.target.closest && e.target.closest('.r-top, .r-bottom, .r-menu, .r-end, .help')) return;
    const x = e.clientX / window.innerWidth;
    if (x < 0.3) { this.hint('left'); this.left(); }
    else if (x > 0.7) { this.hint('right'); this.right(); }
    else this.showUi(this.el.classList.contains('ui-hidden'));
  }

  hint(side) {
    const el = side === 'left' ? this.hintL : this.hintR;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('show'), 260);
  }

  pokeUi(e) {
    if (this.el.hidden) return;
    const nearEdge = e.clientY < 90 || e.clientY > window.innerHeight - 130;
    if (nearEdge) this.showUi(true);
  }

  showUi(visible) {
    this.el.classList.toggle('ui-hidden', !visible);
    clearTimeout(this.hideTimer);
    if (visible) {
      this.hideTimer = setTimeout(() => {
        const busy = this.el.querySelector('.r-menu, .help, .r-end, .r-top:hover, .r-bottom:hover');
        if (!busy) this.el.classList.add('ui-hidden');
        else this.showUi(true);
      }, 2600);
    }
  }

  onKey(e) {
    if (this.el.hidden) return;
    const k = e.key;
    const overlay = this.el.querySelector('.help, .r-menu');
    if (k === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (overlay) return overlay.remove();
      const end = this.el.querySelector('.r-end');
      if (end) return end.remove();
      if (document.fullscreenElement) return document.exitFullscreen();
      return this.close();
    }
    if (e.metaKey || e.ctrlKey || e.altKey) {
      if (k === '=' || k === '+') { e.preventDefault(); this.setZoom(this.zoom * 1.25); }
      if (k === '-') { e.preventDefault(); this.setZoom(this.zoom / 1.25); }
      if (k === '0') { e.preventDefault(); this.setZoom(1); }
      return;
    }
    const s = this.stage;
    const handled = () => { e.preventDefault(); e.stopPropagation(); };
    switch (k) {
      case 'ArrowRight': handled(); this.hint('right'); this.right(); break;
      case 'ArrowLeft': handled(); this.hint('left'); this.left(); break;
      case 'PageDown': handled(); this.next(); break;
      case 'PageUp': handled(); this.prev(); break;
      case 'ArrowDown':
        if (s.scrollTop + s.clientHeight < s.scrollHeight - 2) return; // let the stage scroll
        handled(); this.next(); break;
      case 'ArrowUp':
        if (s.scrollTop > 2) return;
        handled(); this.prev(); break;
      case ' ': {
        handled();
        const step = s.clientHeight * 0.85;
        if (e.shiftKey) {
          if (s.scrollTop > 2) s.scrollBy({ top: -step, behavior: 'smooth' });
          else this.prev({ fromEnd: true });
        } else if (s.scrollTop + s.clientHeight < s.scrollHeight - 2) s.scrollBy({ top: step, behavior: 'smooth' });
        else this.next();
        break;
      }
      case 'Home': handled(); this.go(0); break;
      case 'End': handled(); this.go(this.count - 1); break;
      case 'f': case 'F': handled(); this.toggleFullscreen(); break;
      case 'm': case 'M': handled(); this.toggleDirection(); break;
      case 't': case 'T': handled(); this.setPref('thumbs', !this.prefs.thumbs); this.showUi(true); break;
      case 'd': case 'D': {
        handled();
        const order = ['single', 'double', 'auto'];
        this.setPref('layout', order[(order.indexOf(this.prefs.layout) + 1) % 3]);
        break;
      }
      case 'w': case 'W': handled(); this.setPref('fit', 'width'); break;
      case 'h': case 'H': handled(); this.setPref('fit', 'height'); break;
      case 'p': case 'P': handled(); this.setPref('fit', 'page'); break;
      case 'o': case 'O': handled(); this.setPref('fit', 'original'); break;
      case '+': case '=': handled(); this.setZoom(this.zoom * 1.25); break;
      case '-': case '_': handled(); this.setZoom(this.zoom / 1.25); break;
      case '0': handled(); this.setZoom(1); break;
      case 'n': case 'N': handled(); this.openNext(); break;
      case '?': handled(); this.toggleHelp(); break;
      default: break;
    }
  }

  // ---------------------------------------------------------------- progress & end

  saveProgress(immediate = false) {
    clearTimeout(this.saveTimer);
    const page = this.page + this.shown.length - 1;
    const send = () => api(`/comics/${this.comic.id}/progress`, { method: 'PUT', body: { page }, keepalive: true }).catch(() => {});
    if (immediate) send();
    else this.saveTimer = setTimeout(send, 700);
  }

  async nextComic() {
    try {
      const r = await api(`/comics/${this.comic.id}/next`);
      return r.next;
    } catch {
      return null;
    }
  }

  async openNext() {
    const n = await this.nextComic();
    if (!n) return this.flash('No next issue in your library');
    this.saveProgress(true);
    this.onOpenComic(n.id);
  }

  async showEnd() {
    this.saveProgress(true);
    if (this.el.querySelector('.r-end')) return;
    const n = await this.nextComic();
    const end = h('div.r-end', { onclick: (e) => { if (e.target === end) end.remove(); } },
      h('div.r-end-box',
        h('h2', 'Finished!'),
        h('p', `You’ve reached the end of ${comicTitle(this.comic)}.`),
        n ? h('div.next-card', { onclick: () => this.onOpenComic(n.id) },
          n.cover_file ? h('img', { src: `/api/comics/${n.id}/cover`, alt: '' }) : h('div', { style: { width: '60px' } }),
          h('div', h('div', { style: { fontSize: '12px', color: '#999' } }, 'Up next'), h('b', comicTitle(n)))) : null,
        h('div.btns',
          n ? h('button.btn.primary', { onclick: () => this.onOpenComic(n.id) }, icon('play'), 'Read next issue') : null,
          h('button.btn', { onclick: () => { end.remove(); this.go(0); } }, 'Start over'),
          h('button.btn', { onclick: () => this.close() }, 'Back to library'))));
    this.el.append(end);
    this.showUi(true);
  }
}
