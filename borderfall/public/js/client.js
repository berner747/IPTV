import { Game, TICK_MS, SPAWN_TICKS, STRUCTURES, structureCost, maxTroops } from '/shared/sim.js';
import { Renderer, cssColor, shortNum } from './render.js';

const $ = (id) => document.getElementById(id);

/** Drives turns locally for single player. */
export class LocalTurnSource {
  constructor() {
    this.queue = [];
    this.speed = 1;
    this.paused = false;
    this.onTurn = null;
    this.timer = null;
  }
  start(onTurn) {
    this.onTurn = onTurn;
    this.schedule();
  }
  schedule() {
    clearInterval(this.timer);
    this.timer = setInterval(() => {
      if (this.paused) return;
      const intents = this.queue;
      this.queue = [];
      this.onTurn(intents);
    }, TICK_MS / this.speed);
  }
  setSpeed(s) {
    this.speed = s;
    this.schedule();
  }
  send(intent) {
    this.queue.push({ ...intent, pid: 1 });
  }
  stop() {
    clearInterval(this.timer);
  }
}

/** Relays intents through the server for multiplayer. */
export class RemoteTurnSource {
  constructor(net) {
    this.net = net;
    this.onTurn = null;
    this.expected = 0;
  }
  start(onTurn) {
    this.onTurn = onTurn;
    this.off = this.net.on('turn', (m) => {
      if (m.n !== this.expected) console.warn('turn gap', m.n, this.expected);
      this.expected = m.n + 1;
      this.onTurn(m.i);
    });
  }
  send(intent) {
    this.net.send({ t: 'intent', intent });
  }
  stop() {
    if (this.off) this.off();
  }
}

export class GameClient {
  constructor({ config, pid, source, net, onExit }) {
    this.game = new Game(config);
    this.pid = pid;
    this.source = source;
    this.net = net;
    this.onExit = onExit;
    this.pending = [];
    this.ratio = 40;
    this.buildMode = null;
    this.eventIndex = 0;
    this.ended = false;
    this.lastHud = 0;
    this.canvas = $('map');
    this.renderer = new Renderer(this.canvas, this.game, pid);
    this.running = true;
    this.multiplayer = !!net;
    this.bindInput();
    this.setupHud();
    source.start((intents) => this.pending.push(intents));
    this.frame = this.frame.bind(this);
    requestAnimationFrame(this.frame);
  }

  get me() {
    return this.game.player(this.pid);
  }

  destroy() {
    this.running = false;
    this.source.stop();
    for (const [el, ev, fn, opt] of this.listeners) el.removeEventListener(ev, fn, opt);
    if (this.offChat) this.offChat();
    if (this.offLeft) this.offLeft();
    if (this.offDesync) this.offDesync();
  }

  // ------------------------------------------------------------------ loop
  frame(now) {
    if (!this.running) return;
    const g = this.game;
    // Catch up quickly if we fell behind (e.g. after the tab was hidden).
    const behind = this.pending.length > 20;
    const start = performance.now();
    for (let n = 0; this.pending.length && (n < 2 || (behind && performance.now() - start < 40)); n++) {
      g.step(this.pending.shift());
      if (this.multiplayer && g.tick % 100 === 0) this.net.send({ t: 'hash', n: g.tick, h: g.hash() });
    }
    this.handleEvents();
    this.renderer.draw(now);
    if (now - this.lastHud > 150) {
      this.updateHud();
      this.lastHud = now;
    }
    requestAnimationFrame(this.frame);
  }

  send(intent) {
    this.source.send(intent);
  }

  // ------------------------------------------------------------------ input
  bindInput() {
    this.listeners = [];
    const on = (el, ev, fn, opt) => {
      el.addEventListener(ev, fn, opt);
      this.listeners.push([el, ev, fn, opt]);
    };
    const c = this.canvas;
    const pointers = new Map();
    let drag = null;
    let pinch = null;

    on(c, 'contextmenu', (e) => e.preventDefault());
    on(c, 'pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      if (pointers.size === 1) {
        drag = { x: e.offsetX, y: e.offsetY, sx: e.offsetX, sy: e.offsetY, moved: false, button: e.button, shift: e.shiftKey };
      } else if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) };
        drag = null;
      }
    });
    on(c, 'pointermove', (e) => {
      this.renderer.hover = this.renderer.screenToTile(e.offsetX, e.offsetY);
      this.updateTooltip(e.offsetX, e.offsetY);
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      if (pinch && pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch.d > 0) this.renderer.zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, d / pinch.d);
        pinch.d = d;
        return;
      }
      if (!drag) return;
      const dx = e.offsetX - drag.x;
      const dy = e.offsetY - drag.y;
      if (!drag.moved && Math.hypot(e.offsetX - drag.sx, e.offsetY - drag.sy) > 6) drag.moved = true;
      if (drag.moved) this.renderer.pan(dx, dy);
      drag.x = e.offsetX;
      drag.y = e.offsetY;
    });
    const up = (e) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (drag && !drag.moved && e.type === 'pointerup') {
        const tile = this.renderer.screenToTile(e.offsetX, e.offsetY);
        this.clickTile(tile, drag.button === 2 || drag.shift);
      }
      drag = null;
    };
    on(c, 'pointerup', up);
    on(c, 'pointercancel', up);
    on(c, 'pointerleave', () => {
      this.renderer.hover = -1;
      $('tooltip').hidden = true;
    });
    on(c, 'wheel', (e) => {
      e.preventDefault();
      if (e.shiftKey) {
        this.setRatio(this.ratio + (e.deltaY < 0 ? 5 : -5));
        return;
      }
      this.renderer.zoomAt(e.offsetX, e.offsetY, e.deltaY < 0 ? 1.15 : 1 / 1.15);
    }, { passive: false });
    on(window, 'resize', () => this.renderer.resize());
    on(window, 'keydown', (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
      const k = e.key.toLowerCase();
      if (k === 'q') this.setRatio(this.ratio - 10);
      else if (k === 'e') this.setRatio(this.ratio + 10);
      else if (k === 'c') this.toggleBuild('city');
      else if (k === 'f') this.toggleBuild('fort');
      else if (k === 'r') this.send({ type: 'retreat' });
      else if (k === ' ') { e.preventDefault(); this.centerOnMe(); }
      else if (k === 'escape') this.toggleBuild(null);
      else if (k === 'p' && !this.multiplayer) this.togglePause();
      else if (k >= '1' && k <= '9') this.setRatio(Number(k) * 10);
      else if (k === '0') this.setRatio(100);
    });
  }

  clickTile(tile, boat) {
    if (tile < 0) return;
    const g = this.game;
    if (g.inSpawnPhase) {
      this.send({ type: 'spawn', tile });
      return;
    }
    if (!this.me || !this.me.alive) return;
    if (this.buildMode) {
      this.send({ type: 'build', kind: this.buildMode, tile });
      this.toggleBuild(null);
      return;
    }
    if (!g.isLand(tile)) return;
    this.send({ type: 'attack', tile, ratio: this.ratio, boat });
  }

  centerOnMe() {
    const me = this.me;
    if (!me) return;
    const g = this.game;
    const label = this.renderer.labels.find((l) => l.id === me.id);
    if (label) this.renderer.centerOn(Math.floor(label.y) * g.W + Math.floor(label.x), Math.max(this.renderer.cam.zoom, 6));
    else if (me.spawnTile >= 0) this.renderer.centerOn(me.spawnTile, 8);
  }

  setRatio(r) {
    this.ratio = Math.max(5, Math.min(100, Math.round(r)));
    $('ratio').value = this.ratio;
    $('ratio-val').textContent = this.ratio + '%';
  }

  toggleBuild(kind) {
    this.buildMode = this.buildMode === kind ? null : kind;
    for (const b of document.querySelectorAll('[data-build]')) b.classList.toggle('active', b.dataset.build === this.buildMode);
    this.canvas.classList.toggle('building', !!this.buildMode);
  }

  togglePause() {
    this.source.paused = !this.source.paused;
    $('btn-pause').textContent = this.source.paused ? '▶ Resume' : '❚❚ Pause';
    $('paused').hidden = !this.source.paused;
  }

  // ------------------------------------------------------------------ HUD
  setupHud() {
    const bind = (el, ev, fn) => {
      el.addEventListener(ev, fn);
      this.listeners.push([el, ev, fn]);
    };
    $('hud').hidden = false;
    $('gameover').hidden = true;
    $('paused').hidden = true;
    $('log').innerHTML = '';
    this.setRatio(this.ratio);
    bind($('ratio'), 'input', (e) => this.setRatio(Number(e.target.value)));
    for (const b of document.querySelectorAll('[data-build]')) bind(b, 'click', () => this.toggleBuild(b.dataset.build));
    bind($('btn-retreat'), 'click', () => this.send({ type: 'retreat' }));
    bind($('btn-center'), 'click', () => this.centerOnMe());
    bind($('btn-quit'), 'click', () => this.quit());
    bind($('btn-menu'), 'click', () => this.quit());
    bind($('btn-watch'), 'click', () => { $('gameover').hidden = true; });
    $('sp-controls').hidden = this.multiplayer;
    $('chat-form').hidden = !this.multiplayer;
    if (!this.multiplayer) {
      bind($('btn-pause'), 'click', () => this.togglePause());
      for (const b of document.querySelectorAll('[data-speed]')) {
        bind(b, 'click', () => {
          this.source.setSpeed(Number(b.dataset.speed));
          for (const o of document.querySelectorAll('[data-speed]')) o.classList.toggle('active', o === b);
        });
      }
    } else {
      bind($('chat-form'), 'submit', (e) => {
        e.preventDefault();
        const input = $('chat-input');
        const text = input.value.trim();
        if (text) this.net.send({ t: 'chat', text });
        input.value = '';
        input.blur();
      });
      this.offChat = this.net.on('chat', (m) => this.log(`<b>${esc(m.from)}:</b> ${esc(m.text)}`, 'chat'));
      this.offLeft = this.net.on('left', (m) => this.log(`${esc(m.name)} disconnected.`));
      this.offDesync = this.net.on('desync', () => this.log('Warning: game state out of sync with other players.', 'bad'));
    }
  }

  quit() {
    // Ask for a second click rather than confirm(): sandboxed frames block dialogs.
    const btn = document.getElementById('btn-quit');
    const reset = () => {
      clearTimeout(this.quitTimer);
      this.quitArmed = false;
      btn.textContent = '✕ Quit';
      btn.classList.remove('danger');
    };
    const inProgress = !this.ended && this.me && this.me.alive && !this.game.over;
    if (inProgress && !this.quitArmed) {
      this.quitArmed = true;
      btn.textContent = 'Click again to quit';
      btn.classList.add('danger');
      this.quitTimer = setTimeout(reset, 3000);
      return;
    }
    reset();
    this.onExit();
  }

  log(html, cls = '') {
    const el = document.createElement('div');
    el.className = 'log-line ' + cls;
    el.innerHTML = html;
    const box = $('log');
    box.appendChild(el);
    while (box.children.length > 8) box.firstChild.remove();
    setTimeout(() => el.classList.add('fade'), 9000);
  }

  nameHtml(id) {
    const p = this.game.player(id);
    if (!p) return '?';
    const col = cssColor(this.renderer.colors[id]);
    return `<span class="pname" style="color:${col}">${esc(p.name)}</span>`;
  }

  handleEvents() {
    const g = this.game;
    while (this.eventIndex < g.events.length) {
      const ev = g.events[this.eventIndex++];
      if (ev.type === 'start') {
        this.log('The war has begun. Click neutral land to expand.');
        this.centerOnMe();
      } else if (ev.type === 'eliminated') {
        if (ev.pid === this.pid) {
          this.log('You have been eliminated.', 'bad');
          this.showGameOver(false);
        } else {
          this.log(`${this.nameHtml(ev.pid)} was eliminated.`);
        }
      } else if (ev.type === 'attacked' && ev.target === this.pid) {
        this.log(`${this.nameHtml(ev.by)} is attacking you!`, 'bad');
      } else if (ev.type === 'built' && ev.pid === this.pid) {
        this.log(`${STRUCTURES[ev.kind].label} built.`, 'good');
      } else if (ev.type === 'victory') {
        if (ev.pid === this.pid) this.showGameOver(true);
        else {
          this.log(`${this.nameHtml(ev.pid)} has conquered the world.`);
          if (this.me && this.me.alive) this.showGameOver(false);
        }
      }
    }
  }

  showGameOver(won) {
    if (this.ended) return;
    this.ended = true;
    const g = this.game;
    $('gameover').hidden = false;
    $('go-title').textContent = won ? 'Victory' : 'Defeat';
    $('go-title').className = won ? 'good' : 'bad';
    const w = g.winner ? g.player(g.winner) : null;
    $('go-text').innerHTML = won
      ? `You control ${pct(this.me.tiles, g.landCount)} of the world after ${fmtTime(g.tick)}.`
      : w ? `${this.nameHtml(w.id)} won the game.` : `You lasted ${fmtTime(g.tick)}. You can keep watching the rest of the war.`;
  }

  updateTooltip(sx, sy) {
    const tip = $('tooltip');
    const t = this.renderer.hover;
    const g = this.game;
    if (t < 0 || !g.isLand(t) || g.owner[t] === 0) {
      tip.hidden = true;
      return;
    }
    const p = g.player(g.owner[t]);
    const s = g.structures.get(t);
    tip.hidden = false;
    tip.style.left = sx + 14 + 'px';
    tip.style.top = sy + 14 + 'px';
    tip.innerHTML = `${this.nameHtml(p.id)}${p.kind === 'bot' ? ' <small>(bot)</small>' : ''}<br>` +
      `Troops ${shortNum(p.troops)} · Land ${pct(p.tiles, g.landCount)}` +
      (s ? `<br>${STRUCTURES[s.kind].label}` : '');
  }

  updateHud() {
    const g = this.game;
    const me = this.me;
    const banner = $('banner');
    if (g.inSpawnPhase) {
      banner.hidden = false;
      const secs = Math.ceil(((SPAWN_TICKS - g.tick) * TICK_MS) / 1000);
      banner.textContent = me && me.spawned ? `Starting in ${secs}s — click elsewhere to move` : `Choose your starting land — ${secs}s`;
    } else {
      banner.hidden = true;
    }
    if (me) {
      const max = maxTroops(me);
      $('troops').textContent = `${shortNum(me.troops)} / ${shortNum(max)}`;
      $('troops-bar').style.width = Math.min(100, (me.troops / max) * 100) + '%';
      $('gold').textContent = shortNum(me.gold);
      $('land').textContent = pct(me.tiles, g.landCount);
      $('send').textContent = shortNum((me.troops * this.ratio) / 100);
      const attacking = g.attacks.filter((a) => a.a === me.id).reduce((s, a) => s + a.troops, 0) +
        g.boats.filter((b) => b.owner === me.id).reduce((s, b) => s + b.troops, 0);
      $('attacking').textContent = attacking ? shortNum(attacking) : '—';
      for (const b of document.querySelectorAll('[data-build]')) {
        const kind = b.dataset.build;
        const cost = structureCost(kind, kind === 'city' ? me.cities : me.forts);
        b.querySelector('.cost').textContent = shortNum(cost);
        b.disabled = me.gold < cost || !me.alive || g.inSpawnPhase;
      }
    }
    $('clock').textContent = fmtTime(Math.max(0, g.tick - SPAWN_TICKS));
    // Leaderboard
    const ranked = g.players.filter((p) => p.alive && p.tiles > 0).sort((a, b) => b.tiles - a.tiles);
    const rows = ranked.slice(0, 8);
    if (me && me.alive && me.tiles > 0 && !rows.includes(me)) rows.push(me);
    $('leaders').innerHTML = rows.map((p) => `<tr class="${p.id === this.pid ? 'me' : ''}"><td>${ranked.indexOf(p) + 1}</td>` +
      `<td>${this.nameHtml(p.id)}</td><td>${pct(p.tiles, g.landCount)}</td><td>${shortNum(p.troops)}</td></tr>`).join('');
    $('alive').textContent = `${ranked.length} alive`;
  }
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function pct(a, b) {
  const v = (a / Math.max(1, b)) * 100;
  return (v < 10 ? v.toFixed(1) : v.toFixed(0)) + '%';
}

function fmtTime(ticks) {
  const s = Math.floor((ticks * TICK_MS) / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
