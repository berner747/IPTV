// Deterministic lockstep simulation. Every client runs this with the same
// seed and the same per-turn intents, so all of them stay in sync. The
// server only relays intents; it never needs to run the game.
import { mulberry32, hash2, randInt } from './rng.js';
import { generateMap, WATER } from './mapgen.js';

export const TICK_MS = 100;
export const SPAWN_TICKS = 120; // 12 seconds to pick a start
export const MAP_W = 240;
export const MAP_H = 150;
export const WIN_SHARE = 80; // percent of land needed to win outright
export const MAX_BOATS = 3;
export const BOAT_SPEED = 2; // water tiles per tick
export const TERRAIN_MUL = [0, 10, 15, 24]; // tenths: plains, hills, mountains
export const STRUCTURES = {
  city: { label: 'City', base: 15000, troops: 8000, gold: 12 },
  fort: { label: 'Fort', base: 10000, radius: 6 },
};
export const MAX_PLAYERS = 64;

const DIFFICULTY = {
  easy: { interval: 32, minFrac: 0.6, ratio: 30, aggr: 0.1, edge: 1.4, build: 0.25 },
  normal: { interval: 20, minFrac: 0.45, ratio: 40, aggr: 0.25, edge: 0.9, build: 0.5 },
  hard: { interval: 12, minFrac: 0.35, ratio: 55, aggr: 0.45, edge: 0.6, build: 0.8 },
};

const BOT_PREFIX = ['North', 'Iron', 'Red', 'Gold', 'Stone', 'Ash', 'Frost', 'Storm', 'Silver', 'Black',
  'Sun', 'Oak', 'Raven', 'Wolf', 'High', 'Deep', 'East', 'West', 'Amber', 'Thorn'];
const BOT_SUFFIX = ['mark', 'hold', 'vale', 'reach', 'haven', 'gard', 'moor', 'crest', 'fell', 'ford',
  'wick', 'shire', 'land', 'march', 'keep', 'port', 'stead', 'wall'];

export function botName(rng) {
  return BOT_PREFIX[randInt(rng, BOT_PREFIX.length)] + BOT_SUFFIX[randInt(rng, BOT_SUFFIX.length)];
}

export function structureCost(kind, owned) {
  const s = STRUCTURES[kind];
  return s ? s.base * (owned + 1) : Infinity;
}

export function maxTroops(p) {
  return 2000 + p.tiles * 20 + p.cities * STRUCTURES.city.troops;
}

export class Game {
  /**
   * cfg: { seed, mapType, difficulty, players: [{ name, kind: 'human'|'bot' }] }
   */
  constructor(cfg) {
    this.cfg = cfg;
    this.rng = mulberry32((cfg.seed ^ 0x5bd1e995) >>> 0);
    const map = generateMap(cfg.seed, MAP_W, MAP_H, cfg.mapType);
    this.W = map.W;
    this.H = map.H;
    this.terrain = map.terrain;
    this.landmass = map.landmass;
    this.coastal = map.coastal;
    this.landCount = map.landCount;
    this.owner = new Uint16Array(this.W * this.H);
    this.diff = DIFFICULTY[cfg.difficulty] || DIFFICULTY.normal;
    this.players = cfg.players.slice(0, MAX_PLAYERS).map((p, i) => ({
      id: i + 1,
      name: p.name || botName(this.rng),
      kind: p.kind === 'bot' ? 'bot' : 'human',
      alive: true,
      spawned: false,
      spawnTile: -1,
      troops: 0,
      gold: 0,
      tiles: 0,
      cities: 0,
      forts: 0,
      eliminatedTick: -1,
    }));
    this.tick = 0;
    this.attacks = [];
    this.boats = [];
    this.structures = new Map(); // tile -> { kind, owner }
    this.nextId = 1;
    this.events = [];
    this.over = false;
    this.winner = 0;
    this.version = 0; // bumps whenever ownership changes (renderer hint)
  }

  get inSpawnPhase() {
    return this.tick < SPAWN_TICKS;
  }

  player(id) {
    return id >= 1 && id <= this.players.length ? this.players[id - 1] : null;
  }

  isLand(i) {
    return i >= 0 && i < this.terrain.length && this.terrain[i] !== WATER;
  }

  // ---------------------------------------------------------------- ownership
  setOwner(i, id) {
    const old = this.owner[i];
    if (old === id) return;
    if (old) this.players[old - 1].tiles--;
    if (id) this.players[id - 1].tiles++;
    this.owner[i] = id;
    this.version++;
    const s = this.structures.get(i);
    if (s) {
      const key = s.kind === 'city' ? 'cities' : 'forts';
      if (old) this.players[old - 1][key]--;
      if (id) {
        this.players[id - 1][key]++;
        s.owner = id;
      } else {
        this.structures.delete(i);
      }
    }
  }

  claimArea(p, center, radius) {
    const { W, H } = this;
    const cx = center % W;
    const cy = (center / W) | 0;
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (dx * dx + dy * dy > radius * radius + 1) continue;
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const i = y * W + x;
        if (this.terrain[i] !== WATER && this.owner[i] === 0) this.setOwner(i, p.id);
      }
    }
  }

  clearOwned(p) {
    for (let i = 0; i < this.owner.length; i++) if (this.owner[i] === p.id) this.setOwner(i, 0);
  }

  spawnTooClose(tile, exceptId, minDist) {
    const { W } = this;
    const x = tile % W;
    const y = (tile / W) | 0;
    for (const q of this.players) {
      if (q.id === exceptId || q.spawnTile < 0) continue;
      const qx = q.spawnTile % W;
      const qy = (q.spawnTile / W) | 0;
      if (Math.abs(qx - x) < minDist && Math.abs(qy - y) < minDist) return true;
    }
    return false;
  }

  doSpawn(p, tile) {
    if (!this.isLand(tile) || this.owner[tile] !== 0) return false;
    if (this.spawnTooClose(tile, p.id, 7)) return false;
    if (p.spawnTile >= 0) this.clearOwned(p);
    p.spawnTile = tile;
    p.spawned = true;
    this.claimArea(p, tile, 3);
    return true;
  }

  randomSpawn(p) {
    for (let attempt = 0; attempt < 600; attempt++) {
      const tile = randInt(this.rng, this.owner.length);
      if (!this.isLand(tile) || this.owner[tile] !== 0) continue;
      const minDist = attempt < 400 ? 14 : 7;
      if (this.spawnTooClose(tile, p.id, minDist)) continue;
      if (this.doSpawn(p, tile)) return;
    }
    p.alive = false; // no room at all
  }

  beginMainPhase() {
    for (const p of this.players) {
      if (!p.spawned) this.randomSpawn(p);
      p.troops = 2500;
      p.gold = 0;
    }
    this.events.push({ tick: this.tick, type: 'start' });
  }

  // ---------------------------------------------------------------- intents
  applyIntent(it) {
    if (!it || typeof it !== 'object') return;
    const p = this.player(it.pid | 0);
    if (!p) return;
    const tile = Number.isInteger(it.tile) ? it.tile : -1;
    if (it.type === 'spawn') {
      if (this.inSpawnPhase && p.kind === 'human') this.doSpawn(p, tile);
      return;
    }
    if (this.inSpawnPhase || !p.alive) return;
    const ratio = Math.max(1, Math.min(100, Number.isInteger(it.ratio) ? it.ratio : 50));
    switch (it.type) {
      case 'attack':
        this.playerAttack(p, tile, ratio, !!it.boat);
        break;
      case 'build':
        this.build(p, it.kind, tile);
        break;
      case 'retreat':
        this.retreat(p);
        break;
      default:
        break;
    }
  }

  playerAttack(p, tile, ratio, forceBoat) {
    if (!this.isLand(tile)) return;
    const target = this.owner[tile];
    if (target === p.id) return;
    const troops = Math.floor((p.troops * ratio) / 100);
    if (troops < 1) return;
    if (!forceBoat && this.canLandAttack(p.id, target, this.landmass[tile])) {
      this.launchAttack(p, target, troops, true);
    } else {
      this.launchBoat(p, tile, troops);
    }
  }

  // Land attack is allowed when we border the target, and (for neutral land)
  // when the border is on the landmass that was clicked.
  canLandAttack(pid, target, landmassId) {
    const { W, H, owner, terrain, landmass } = this;
    for (let i = 0; i < owner.length; i++) {
      if (owner[i] !== pid) continue;
      if (target === 0 && landmass[i] !== landmassId) continue;
      const x = i % W;
      const y = (i / W) | 0;
      if (x > 0 && owner[i - 1] === target && terrain[i - 1] !== WATER) return true;
      if (x < W - 1 && owner[i + 1] === target && terrain[i + 1] !== WATER) return true;
      if (y > 0 && owner[i - W] === target && terrain[i - W] !== WATER) return true;
      if (y < H - 1 && owner[i + W] === target && terrain[i + W] !== WATER) return true;
    }
    return false;
  }

  launchAttack(p, target, troops, deduct) {
    if (troops < 1) return;
    if (deduct) p.troops -= troops;
    if (target !== 0) {
      const opp = this.attacks.find((a) => a.a === target && a.t === p.id);
      if (opp) {
        const m = Math.min(opp.troops, troops);
        opp.troops -= m;
        troops -= m;
        if (opp.troops <= 0) this.attacks.splice(this.attacks.indexOf(opp), 1);
        if (troops <= 0) return;
      }
      const tp = this.player(target);
      if (tp && tp.kind === 'human') this.events.push({ tick: this.tick, type: 'attacked', by: p.id, target });
    }
    const existing = this.attacks.find((a) => a.a === p.id && a.t === target);
    if (existing) existing.troops += troops;
    else this.attacks.push({ id: this.nextId++, a: p.id, t: target, troops, frontier: null });
  }

  retreat(p) {
    for (let k = this.attacks.length - 1; k >= 0; k--) {
      const a = this.attacks[k];
      if (a.a !== p.id) continue;
      p.troops += Math.floor(a.troops / 2); // a hasty retreat loses half
      this.attacks.splice(k, 1);
    }
  }

  nearestCoast(tile) {
    if (this.coastal[tile]) return tile;
    const { W, H, terrain } = this;
    const seen = new Uint8Array(this.owner.length);
    const queue = [tile];
    seen[tile] = 1;
    for (let head = 0; head < queue.length && head < 4000; head++) {
      const i = queue[head];
      if (this.coastal[i]) return i;
      const x = i % W;
      const y = (i / W) | 0;
      const nb = [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1];
      for (const n of nb) {
        if (n >= 0 && !seen[n] && terrain[n] !== WATER) { seen[n] = 1; queue.push(n); }
      }
    }
    return -1;
  }

  // BFS across water from the target's shore to any water tile touching our land.
  findSeaPath(pid, landTile) {
    const { W, H, terrain, owner } = this;
    const N = owner.length;
    const prev = new Int32Array(N).fill(-2);
    const queue = new Int32Array(N);
    let head = 0;
    let tail = 0;
    const x0 = landTile % W;
    const y0 = (landTile / W) | 0;
    const starts = [x0 > 0 ? landTile - 1 : -1, x0 < W - 1 ? landTile + 1 : -1, y0 > 0 ? landTile - W : -1, y0 < H - 1 ? landTile + W : -1];
    for (const s of starts) {
      if (s >= 0 && terrain[s] === WATER && prev[s] === -2) { prev[s] = -1; queue[tail++] = s; }
    }
    while (head < tail) {
      const i = queue[head++];
      const x = i % W;
      const y = (i / W) | 0;
      const nb = [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1];
      for (const n of nb) {
        if (n < 0) continue;
        if (terrain[n] !== WATER) {
          if (owner[n] === pid) {
            const path = [];
            for (let c = i; c !== -1; c = prev[c]) path.push(c);
            return path; // from our shore toward the target
          }
          continue;
        }
        if (prev[n] !== -2) continue;
        prev[n] = i;
        queue[tail++] = n;
      }
    }
    return null;
  }

  launchBoat(p, tile, troops) {
    if (this.boats.filter((b) => b.owner === p.id).length >= MAX_BOATS) return false;
    const landing = this.nearestCoast(tile);
    if (landing < 0 || this.owner[landing] === p.id) return false;
    const path = this.findSeaPath(p.id, landing);
    if (!path) return false;
    p.troops -= troops;
    this.boats.push({ id: this.nextId++, owner: p.id, troops, path, step: 0, target: landing });
    return true;
  }

  build(p, kind, tile) {
    if (!STRUCTURES[kind] || !this.isLand(tile) || this.owner[tile] !== p.id) return false;
    const { W } = this;
    const x = tile % W;
    const y = (tile / W) | 0;
    for (const t of this.structures.keys()) {
      if (Math.abs((t % W) - x) <= 3 && Math.abs(((t / W) | 0) - y) <= 3) return false;
    }
    const cost = structureCost(kind, kind === 'city' ? p.cities : p.forts);
    if (p.gold < cost) return false;
    p.gold -= cost;
    this.structures.set(tile, { kind, owner: p.id });
    if (kind === 'city') p.cities++;
    else p.forts++;
    this.events.push({ tick: this.tick, type: 'built', pid: p.id, kind });
    return true;
  }

  // ---------------------------------------------------------------- combat
  density(p) {
    return Math.floor(p.troops / Math.max(1, p.tiles));
  }

  fortCovers(defender, i) {
    if (!defender.forts) return false;
    const { W } = this;
    const x = i % W;
    const y = (i / W) | 0;
    const r = STRUCTURES.fort.radius;
    for (const [t, s] of this.structures) {
      if (s.kind !== 'fort' || s.owner !== defender.id) continue;
      if (Math.abs((t % W) - x) <= r && Math.abs(((t / W) | 0) - y) <= r) return true;
    }
    return false;
  }

  tileCost(target, i) {
    const mul = TERRAIN_MUL[this.terrain[i]];
    if (target === 0) return Math.max(1, Math.floor((8 * mul) / 10));
    const d = this.players[target - 1];
    let c = Math.floor(((10 + Math.floor((this.density(d) * 3) / 2)) * mul) / 10);
    if (this.fortCovers(d, i)) c *= 2;
    return Math.max(1, c);
  }

  endAttack(k) {
    const a = this.attacks[k];
    const p = this.players[a.a - 1];
    if (p.alive) p.troops += a.troops;
    this.attacks.splice(k, 1);
  }

  processAttacks() {
    if (!this.attacks.length) return;
    const { W, H, owner, terrain } = this;
    const nP = this.players.length + 1;
    const index = new Map();
    const targeted = new Uint8Array(nP);
    for (const a of this.attacks) {
      a.frontier = [];
      a.weight = [];
      index.set(a.a * nP + a.t, a);
      targeted[a.t] = 1;
    }
    const qs = [0, 0, 0, 0];
    for (let i = 0; i < owner.length; i++) {
      if (terrain[i] === WATER) continue;
      const o = owner[i];
      if (!targeted[o]) continue;
      const x = i % W;
      const y = (i / W) | 0;
      qs[0] = x > 0 ? owner[i - 1] : 0;
      qs[1] = x < W - 1 ? owner[i + 1] : 0;
      qs[2] = y > 0 ? owner[i - W] : 0;
      qs[3] = y < H - 1 ? owner[i + W] : 0;
      for (let k = 0; k < 4; k++) {
        const q = qs[k];
        if (q === 0 || q === o) continue;
        let dup = false;
        let count = 0;
        for (let m = 0; m < 4; m++) {
          if (qs[m] === q) { count++; if (m < k) dup = true; }
        }
        if (dup) continue;
        const a = index.get(q * nP + o);
        if (!a) continue;
        a.frontier.push(i);
        a.weight.push(count * 0x1000000 + (hash2(i, this.tick) & 0xffffff));
      }
    }
    for (let k = 0; k < this.attacks.length; k++) {
      const a = this.attacks[k];
      const fr = a.frontier;
      if (!fr.length || a.troops <= 0) { this.endAttack(k); k--; continue; }
      const order = fr.map((_, j) => j).sort((u, v) => a.weight[v] - a.weight[u] || fr[u] - fr[v]);
      const rate = a.t === 0 ? 2 + Math.floor(fr.length / 4) : 1 + Math.floor(fr.length / 7);
      const defender = a.t ? this.players[a.t - 1] : null;
      let done = false;
      for (let n = 0; n < rate && n < order.length; n++) {
        const i = fr[order[n]];
        if (owner[i] !== a.t) continue;
        const cost = this.tileCost(a.t, i);
        if (a.troops < cost) { done = true; break; }
        a.troops -= cost;
        if (defender) defender.troops = Math.max(0, defender.troops - this.density(defender));
        this.setOwner(i, a.a);
      }
      if (done) { this.endAttack(k); k--; }
    }
  }

  moveBoats() {
    for (let k = this.boats.length - 1; k >= 0; k--) {
      const b = this.boats[k];
      const p = this.players[b.owner - 1];
      if (!p.alive) { this.boats.splice(k, 1); continue; }
      b.step += BOAT_SPEED;
      if (b.step < b.path.length - 1) continue;
      this.boats.splice(k, 1);
      const tile = b.target;
      const target = this.owner[tile];
      if (target === b.owner) { p.troops += b.troops; continue; }
      const cost = this.tileCost(target, tile);
      if (b.troops < cost) continue; // landing repelled
      b.troops -= cost;
      if (target) {
        const d = this.players[target - 1];
        d.troops = Math.max(0, d.troops - this.density(d));
      }
      this.setOwner(tile, b.owner);
      this.launchAttack(p, target, b.troops, false);
    }
  }

  // ---------------------------------------------------------------- economy
  growth() {
    for (const p of this.players) {
      if (!p.alive) continue;
      const max = maxTroops(p);
      if (p.troops < max) {
        const g = Math.floor(((10 + p.troops / 250) * (max - p.troops)) / max);
        p.troops = Math.min(max, p.troops + Math.max(1, g));
      } else if (p.troops > max) {
        p.troops -= Math.ceil((p.troops - max) / 40);
      }
      p.gold += 5 + Math.floor(p.tiles / 25) + p.cities * STRUCTURES.city.gold;
    }
  }

  // ---------------------------------------------------------------- bots
  borderInfo(pid) {
    const { W, H, owner, terrain } = this;
    let neutral = 0;
    let coastal = false;
    const enemies = new Map();
    const interior = [];
    for (let i = 0; i < owner.length; i++) {
      if (owner[i] !== pid) continue;
      if (this.coastal[i]) coastal = true;
      const x = i % W;
      const y = (i / W) | 0;
      let edge = false;
      const nb = [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1];
      for (const n of nb) {
        if (n < 0 || terrain[n] === WATER) continue;
        const o = owner[n];
        if (o === pid) continue;
        edge = true;
        if (o === 0) neutral++;
        else enemies.set(o, (enemies.get(o) || 0) + 1);
      }
      if (!edge && (i & 7) === 0) interior.push(i);
    }
    return { neutral, enemies, coastal, interior };
  }

  botThink(p) {
    const d = this.diff;
    if ((this.tick + p.id * 7) % d.interval !== 0) return;
    const max = maxTroops(p);
    const rng = this.rng;
    const info = this.borderInfo(p.id);

    if (info.interior.length && rng() < d.build) {
      const kind = rng() < 0.8 ? 'city' : 'fort';
      const cost = structureCost(kind, kind === 'city' ? p.cities : p.forts);
      if (p.gold >= cost) this.build(p, kind, info.interior[randInt(rng, info.interior.length)]);
    }

    if (p.troops < max * d.minFrac) return;
    const troops = Math.floor((p.troops * d.ratio) / 100);

    let best = 0;
    let bestScore = Infinity;
    for (const [id] of info.enemies) {
      const e = this.players[id - 1];
      const score = this.density(e) * (e.kind === 'human' ? 0.9 : 1);
      if (score < bestScore) { bestScore = score; best = id; }
    }
    const preferEnemy = best && (info.neutral === 0 || rng() < d.aggr);
    if (preferEnemy) {
      const e = this.players[best - 1];
      if (troops > e.troops * d.edge * 0.5 || info.neutral === 0) {
        this.launchAttack(p, best, troops, true);
        return;
      }
    }
    if (info.neutral > 0) {
      this.launchAttack(p, 0, troops, true);
      return;
    }
    if (info.coastal && info.enemies.size === 0 && rng() < 0.6) {
      // Nothing left to take by land: invade across the sea, weakest shore first.
      let pick = -1;
      let pickScore = Infinity;
      for (let tries = 0; tries < 60; tries++) {
        const t = randInt(rng, this.owner.length);
        if (!this.coastal[t] || this.owner[t] === p.id) continue;
        const o = this.owner[t];
        const score = o ? this.tileCost(o, t) : 0;
        if (score < pickScore) { pickScore = score; pick = t; }
      }
      if (pick >= 0) this.launchBoat(p, pick, troops);
    }
  }

  // ---------------------------------------------------------------- main loop
  step(intents) {
    if (intents) for (const it of intents) this.applyIntent(it);
    if (this.inSpawnPhase) {
      this.tick++;
      if (this.tick === SPAWN_TICKS) this.beginMainPhase();
      return;
    }
    this.growth();
    for (const p of this.players) if (p.alive && p.kind === 'bot') this.botThink(p);
    this.moveBoats();
    this.processAttacks();
    this.checkEliminations();
    this.tick++;
  }

  checkEliminations() {
    let alive = 0;
    let last = 0;
    for (const p of this.players) {
      if (!p.alive) continue;
      if (p.tiles === 0) {
        p.alive = false;
        p.troops = 0;
        p.eliminatedTick = this.tick;
        this.attacks = this.attacks.filter((a) => a.a !== p.id);
        this.events.push({ tick: this.tick, type: 'eliminated', pid: p.id });
        continue;
      }
      alive++;
      last = p.id;
      if (!this.over && p.tiles * 100 >= this.landCount * WIN_SHARE) this.declareWinner(p.id);
    }
    if (!this.over && alive <= 1 && this.players.length > 1) this.declareWinner(last);
  }

  declareWinner(id) {
    this.over = true;
    this.winner = id;
    this.events.push({ tick: this.tick, type: 'victory', pid: id });
  }

  hash() {
    let h = 2166136261;
    for (let i = 0; i < this.owner.length; i++) h = Math.imul(h ^ this.owner[i], 16777619);
    for (const p of this.players) {
      h = Math.imul(h ^ p.troops, 16777619);
      h = Math.imul(h ^ p.gold, 16777619);
    }
    return (h ^ this.tick) >>> 0;
  }
}
