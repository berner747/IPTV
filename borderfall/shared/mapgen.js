import { mulberry32 } from './rng.js';

export const WATER = 0;
export const PLAINS = 1;
export const HILLS = 2;
export const MOUNTAIN = 3;

export const MAP_TYPES = {
  continents: { label: 'Continents', land: 0.46 },
  pangaea: { label: 'Pangaea', land: 0.5 },
  archipelago: { label: 'Archipelago', land: 0.38 },
};

function makeNoise(rng, W, H, cell) {
  const gw = Math.ceil(W / cell) + 2;
  const gh = Math.ceil(H / cell) + 2;
  const g = new Float64Array(gw * gh);
  for (let i = 0; i < g.length; i++) g[i] = rng();
  return (x, y) => {
    const fx = x / cell;
    const fy = y / cell;
    const ix = Math.floor(fx);
    const iy = Math.floor(fy);
    let tx = fx - ix;
    let ty = fy - iy;
    tx = tx * tx * (3 - 2 * tx);
    ty = ty * ty * (3 - 2 * ty);
    const a = g[iy * gw + ix];
    const b = g[iy * gw + ix + 1];
    const c = g[(iy + 1) * gw + ix];
    const d = g[(iy + 1) * gw + ix + 1];
    return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
  };
}

function percentile(values, frac) {
  const sorted = Float64Array.from(values).sort();
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * frac)));
  return sorted[idx];
}

// Label connected regions where pred(i) is true. Returns {labels, sizes}.
function labelRegions(W, H, pred) {
  const N = W * H;
  const labels = new Int32Array(N).fill(-1);
  const sizes = [];
  const queue = new Int32Array(N);
  for (let s = 0; s < N; s++) {
    if (labels[s] !== -1 || !pred(s)) continue;
    const id = sizes.length;
    let head = 0;
    let tail = 0;
    queue[tail++] = s;
    labels[s] = id;
    while (head < tail) {
      const i = queue[head++];
      const x = i % W;
      const y = (i / W) | 0;
      if (x > 0 && labels[i - 1] === -1 && pred(i - 1)) { labels[i - 1] = id; queue[tail++] = i - 1; }
      if (x < W - 1 && labels[i + 1] === -1 && pred(i + 1)) { labels[i + 1] = id; queue[tail++] = i + 1; }
      if (y > 0 && labels[i - W] === -1 && pred(i - W)) { labels[i - W] = id; queue[tail++] = i - W; }
      if (y < H - 1 && labels[i + W] === -1 && pred(i + W)) { labels[i + W] = id; queue[tail++] = i + W; }
    }
    sizes.push(tail);
  }
  return { labels, sizes };
}

export function generateMap(seed, W, H, type = 'continents') {
  const rng = mulberry32(seed);
  const spec = MAP_TYPES[type] || MAP_TYPES.continents;
  const scales = type === 'archipelago' ? [22, 11, 6, 3] : [48, 24, 12, 6, 3];
  const weights = type === 'archipelago' ? [0.5, 0.28, 0.14, 0.08] : [0.48, 0.24, 0.14, 0.09, 0.05];
  const octaves = scales.map((s) => makeNoise(rng, W, H, s));
  const ridge = makeNoise(rng, W, H, 9);
  const N = W * H;
  const elev = new Float64Array(N);
  const cx = W / 2;
  const cy = H / 2;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let e = 0;
      for (let k = 0; k < octaves.length; k++) e += octaves[k](x, y) * weights[k];
      // Edge falloff keeps the map surrounded by ocean.
      const ex = Math.min(x, W - 1 - x) / (W * 0.12);
      const ey = Math.min(y, H - 1 - y) / (H * 0.12);
      const edge = Math.min(1, Math.min(ex, ey));
      e -= (1 - edge) * 0.35;
      if (type === 'pangaea') {
        const dx = (x - cx) / cx;
        const dy = (y - cy) / cy;
        e -= Math.sqrt(dx * dx + dy * dy) * 0.28;
      }
      elev[y * W + x] = e;
    }
  }
  const sea = percentile(elev, 1 - spec.land);
  let maxE = -Infinity;
  for (let i = 0; i < N; i++) if (elev[i] > maxE) maxE = elev[i];
  const terrain = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const e = elev[i];
    if (e <= sea) { terrain[i] = WATER; continue; }
    const h = (e - sea) / (maxE - sea);
    const x = i % W;
    const y = (i / W) | 0;
    const r = ridge(x, y);
    if (h > 0.62 || (h > 0.42 && r > 0.72)) terrain[i] = MOUNTAIN;
    else if (h > 0.36 || (h > 0.2 && r > 0.66)) terrain[i] = HILLS;
    else terrain[i] = PLAINS;
  }
  // Fill tiny lakes, then drop tiny islands.
  const water = labelRegions(W, H, (i) => terrain[i] === WATER);
  for (let i = 0; i < N; i++) {
    if (terrain[i] === WATER && water.sizes[water.labels[i]] < 24) terrain[i] = PLAINS;
  }
  let land = labelRegions(W, H, (i) => terrain[i] !== WATER);
  for (let i = 0; i < N; i++) {
    if (terrain[i] !== WATER && land.sizes[land.labels[i]] < 40) terrain[i] = WATER;
  }
  land = labelRegions(W, H, (i) => terrain[i] !== WATER);

  const coastal = new Uint8Array(N);
  let landCount = 0;
  for (let i = 0; i < N; i++) {
    if (terrain[i] === WATER) continue;
    landCount++;
    const x = i % W;
    const y = (i / W) | 0;
    if ((x > 0 && terrain[i - 1] === WATER) || (x < W - 1 && terrain[i + 1] === WATER) ||
        (y > 0 && terrain[i - W] === WATER) || (y < H - 1 && terrain[i + W] === WATER)) coastal[i] = 1;
  }
  return { W, H, terrain, landmass: land.labels, coastal, landCount };
}
