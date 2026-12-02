import { WATER, PLAINS, HILLS, MOUNTAIN } from '/shared/mapgen.js';
import { hash2 } from '/shared/rng.js';

function hslToRgb(h, s, l) {
  s /= 100;
  l /= 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}

export function playerColor(id) {
  const h = (id * 137.508 + 20) % 360;
  const s = 62 + ((id * 7) % 4) * 8;
  const l = 48 + ((id * 3) % 3) * 7;
  return hslToRgb(h, s, l);
}

export function cssColor(rgb, a = 1) {
  return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;
}

export function shortNum(n) {
  n = Math.floor(n);
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e4 ? 0 : 1) + 'k';
  return String(n);
}

const TERRAIN_RGB = {
  [PLAINS]: [126, 170, 98],
  [HILLS]: [168, 160, 108],
  [MOUNTAIN]: [150, 142, 134],
};
const SHALLOW = [64, 124, 170];
const DEEP = [22, 46, 82];

export class Renderer {
  constructor(canvas, game, myPid) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.game = game;
    this.myPid = myPid;
    const { W, H } = game;
    this.off = document.createElement('canvas');
    this.off.width = W;
    this.off.height = H;
    this.offCtx = this.off.getContext('2d');
    this.img = this.offCtx.createImageData(W, H);
    this.colors = [[0, 0, 0]];
    for (const p of game.players) this.colors.push(playerColor(p.id));
    this.base = this.buildTerrain();
    this.cam = { x: W / 2, y: H / 2, zoom: 4 };
    this.lastVersion = -1;
    this.labels = [];
    this.labelTick = -999;
    this.hover = -1;
    this.dpr = 1;
    this.resize();
    this.fit();
  }

  buildTerrain() {
    const { W, H, terrain } = this.game;
    const N = W * H;
    // Distance to land for water shading.
    const dist = new Int32Array(N).fill(-1);
    const q = new Int32Array(N);
    let head = 0;
    let tail = 0;
    for (let i = 0; i < N; i++) if (terrain[i] !== WATER) { dist[i] = 0; q[tail++] = i; }
    while (head < tail) {
      const i = q[head++];
      const x = i % W;
      const y = (i / W) | 0;
      const nb = [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1];
      for (const n of nb) if (n >= 0 && dist[n] === -1) { dist[n] = dist[i] + 1; q[tail++] = n; }
    }
    const base = new Uint8ClampedArray(N * 3);
    for (let i = 0; i < N; i++) {
      const jitter = (hash2(i, 77) % 15) - 7;
      let c;
      if (terrain[i] === WATER) {
        const t = Math.min(1, (dist[i] - 1) / 10);
        c = [0, 1, 2].map((k) => SHALLOW[k] + (DEEP[k] - SHALLOW[k]) * t + jitter * 0.3);
      } else {
        c = TERRAIN_RGB[terrain[i]].map((v) => v + jitter);
      }
      base[i * 3] = c[0];
      base[i * 3 + 1] = c[1];
      base[i * 3 + 2] = c[2];
    }
    return base;
  }

  resize() {
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
  }

  fit() {
    const { W, H } = this.game;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    this.cam.zoom = Math.max(1, Math.min(w / W, h / H) * 0.95);
    this.cam.x = W / 2;
    this.cam.y = H / 2;
  }

  screenToTile(sx, sy) {
    const { W, H } = this.game;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const x = Math.floor((sx - w / 2) / this.cam.zoom + this.cam.x);
    const y = Math.floor((sy - h / 2) / this.cam.zoom + this.cam.y);
    if (x < 0 || y < 0 || x >= W || y >= H) return -1;
    return y * W + x;
  }

  tileToScreen(tx, ty) {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    return [(tx - this.cam.x) * this.cam.zoom + w / 2, (ty - this.cam.y) * this.cam.zoom + h / 2];
  }

  zoomAt(sx, sy, factor) {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const wx = (sx - w / 2) / this.cam.zoom + this.cam.x;
    const wy = (sy - h / 2) / this.cam.zoom + this.cam.y;
    this.cam.zoom = Math.max(1, Math.min(40, this.cam.zoom * factor));
    this.cam.x = wx - (sx - w / 2) / this.cam.zoom;
    this.cam.y = wy - (sy - h / 2) / this.cam.zoom;
    this.clamp();
  }

  pan(dx, dy) {
    this.cam.x -= dx / this.cam.zoom;
    this.cam.y -= dy / this.cam.zoom;
    this.clamp();
  }

  clamp() {
    this.cam.x = Math.max(0, Math.min(this.game.W, this.cam.x));
    this.cam.y = Math.max(0, Math.min(this.game.H, this.cam.y));
  }

  centerOn(tile, zoom) {
    const { W } = this.game;
    this.cam.x = (tile % W) + 0.5;
    this.cam.y = ((tile / W) | 0) + 0.5;
    if (zoom) this.cam.zoom = zoom;
  }

  updateImage() {
    const g = this.game;
    if (g.version === this.lastVersion) return;
    this.lastVersion = g.version;
    const { W, H, owner } = g;
    const d = this.img.data;
    const base = this.base;
    const me = this.myPid;
    for (let i = 0, N = W * H; i < N; i++) {
      const o = owner[i];
      const p = i * 4;
      const b = i * 3;
      if (!o) {
        d[p] = base[b];
        d[p + 1] = base[b + 1];
        d[p + 2] = base[b + 2];
        d[p + 3] = 255;
        continue;
      }
      const x = i % W;
      const y = (i / W) | 0;
      const border = (x > 0 && owner[i - 1] !== o) || (x < W - 1 && owner[i + 1] !== o) ||
        (y > 0 && owner[i - W] !== o) || (y < H - 1 && owner[i + W] !== o);
      const c = this.colors[o];
      if (border) {
        if (o === me) {
          d[p] = 255; d[p + 1] = 244; d[p + 2] = 200;
        } else {
          d[p] = c[0] * 0.55; d[p + 1] = c[1] * 0.55; d[p + 2] = c[2] * 0.55;
        }
      } else {
        d[p] = base[b] * 0.35 + c[0] * 0.65;
        d[p + 1] = base[b + 1] * 0.35 + c[1] * 0.65;
        d[p + 2] = base[b + 2] * 0.35 + c[2] * 0.65;
      }
      d[p + 3] = 255;
    }
    this.offCtx.putImageData(this.img, 0, 0);
  }

  computeLabels() {
    const g = this.game;
    const { W, owner } = g;
    const n = g.players.length + 1;
    const sx = new Float64Array(n);
    const sy = new Float64Array(n);
    const cnt = new Int32Array(n);
    for (let i = 0; i < owner.length; i++) {
      const o = owner[i];
      if (!o) continue;
      sx[o] += i % W;
      sy[o] += (i / W) | 0;
      cnt[o]++;
    }
    this.labels = [];
    for (let id = 1; id < n; id++) {
      if (!cnt[id]) continue;
      let cx = sx[id] / cnt[id];
      let cy = sy[id] / cnt[id];
      // If the centroid falls outside the territory, snap to the nearest owned tile.
      const ci = Math.floor(cy) * W + Math.floor(cx);
      if (owner[ci] !== id) {
        let best = Infinity;
        let bx = cx;
        let by = cy;
        for (let i = 0; i < owner.length; i++) {
          if (owner[i] !== id) continue;
          const dx = (i % W) - cx;
          const dy = ((i / W) | 0) - cy;
          const dd = dx * dx + dy * dy;
          if (dd < best) { best = dd; bx = i % W; by = (i / W) | 0; }
        }
        cx = bx;
        cy = by;
      }
      this.labels.push({ id, x: cx + 0.5, y: cy + 0.5, size: Math.sqrt(cnt[id]) });
    }
  }

  draw(now) {
    const g = this.game;
    const ctx = this.ctx;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    this.updateImage();
    if (g.tick - this.labelTick >= 5 || g.tick < this.labelTick) {
      this.computeLabels();
      this.labelTick = g.tick;
    }
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = '#132a48';
    ctx.fillRect(0, 0, w, h);
    const z = this.cam.zoom;
    const [ox, oy] = this.tileToScreen(0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.off, ox, oy, g.W * z, g.H * z);

    // Spawn markers
    if (g.inSpawnPhase) {
      const pulse = 0.5 + 0.5 * Math.sin(now / 200);
      for (const p of g.players) {
        if (p.spawnTile < 0) continue;
        const [sx, sy] = this.tileToScreen((p.spawnTile % g.W) + 0.5, ((p.spawnTile / g.W) | 0) + 0.5);
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(8, z * 4) + pulse * 4, 0, Math.PI * 2);
        ctx.strokeStyle = p.id === this.myPid ? '#fff' : cssColor(this.colors[p.id], 0.9);
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }

    // Structures
    for (const [t, s] of g.structures) {
      const [sx, sy] = this.tileToScreen((t % g.W) + 0.5, ((t / g.W) | 0) + 0.5);
      if (sx < -20 || sy < -20 || sx > w + 20 || sy > h + 20) continue;
      const r = Math.max(4, Math.min(16, z * 1.6));
      const c = this.colors[s.owner];
      ctx.lineWidth = Math.max(1, r / 5);
      ctx.strokeStyle = '#1b1b1b';
      ctx.fillStyle = cssColor(c.map((v) => Math.min(255, v + 60)));
      ctx.beginPath();
      if (s.kind === 'city') {
        ctx.moveTo(sx - r, sy + r * 0.7);
        ctx.lineTo(sx - r, sy - r * 0.1);
        ctx.lineTo(sx, sy - r);
        ctx.lineTo(sx + r, sy - r * 0.1);
        ctx.lineTo(sx + r, sy + r * 0.7);
        ctx.closePath();
      } else {
        ctx.moveTo(sx, sy - r);
        ctx.lineTo(sx + r, sy);
        ctx.lineTo(sx, sy + r);
        ctx.lineTo(sx - r, sy);
        ctx.closePath();
      }
      ctx.fill();
      ctx.stroke();
    }

    // Boats
    for (const b of g.boats) {
      const idx = b.path[Math.min(b.path.length - 1, b.step)];
      const [sx, sy] = this.tileToScreen((idx % g.W) + 0.5, ((idx / g.W) | 0) + 0.5);
      const r = Math.max(4, Math.min(12, z * 1.3));
      ctx.beginPath();
      ctx.moveTo(sx - r, sy - r * 0.2);
      ctx.lineTo(sx + r, sy - r * 0.2);
      ctx.lineTo(sx + r * 0.6, sy + r * 0.6);
      ctx.lineTo(sx - r * 0.6, sy + r * 0.6);
      ctx.closePath();
      ctx.fillStyle = cssColor(this.colors[b.owner]);
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.fill();
      ctx.stroke();
      if (z >= 3) {
        ctx.font = '600 11px system-ui, sans-serif';
        ctx.fillStyle = '#fff';
        ctx.textAlign = 'center';
        ctx.fillText(shortNum(b.troops), sx, sy - r - 3);
      }
    }

    // Names
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const l of this.labels) {
      const p = g.players[l.id - 1];
      const size = Math.max(0, Math.min(42, l.size * z * 0.28));
      if (size < 8) continue;
      const [sx, sy] = this.tileToScreen(l.x, l.y);
      if (sx < -200 || sy < -50 || sx > w + 200 || sy > h + 50) continue;
      ctx.font = `700 ${size}px system-ui, sans-serif`;
      ctx.lineWidth = Math.max(2, size / 6);
      ctx.strokeStyle = 'rgba(0,0,0,0.6)';
      ctx.fillStyle = l.id === this.myPid ? '#fff6d0' : '#fff';
      ctx.strokeText(p.name, sx, sy - size * 0.45);
      ctx.fillText(p.name, sx, sy - size * 0.45);
      if (!g.inSpawnPhase) {
        ctx.font = `600 ${size * 0.75}px system-ui, sans-serif`;
        const t = shortNum(p.troops);
        ctx.strokeText(t, sx, sy + size * 0.5);
        ctx.fillText(t, sx, sy + size * 0.5);
      }
    }
    ctx.textBaseline = 'alphabetic';

    // Hover outline
    if (this.hover >= 0) {
      const [sx, sy] = this.tileToScreen(this.hover % g.W, (this.hover / g.W) | 0);
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 1;
      ctx.strokeRect(sx, sy, z, z);
    }
  }
}
