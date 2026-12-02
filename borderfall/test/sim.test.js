import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, SPAWN_TICKS } from '../shared/sim.js';
import { generateMap, WATER } from '../shared/mapgen.js';

const cfg = (extra = {}) => ({
  seed: 4242,
  mapType: 'continents',
  difficulty: 'normal',
  players: [{ name: 'Alice', kind: 'human' }, { name: 'Bob', kind: 'human' },
    ...Array.from({ length: 8 }, () => ({ name: '', kind: 'bot' }))],
  ...extra,
});

function firstLand(g, from = 0) {
  for (let i = from; i < g.terrain.length; i++) if (g.terrain[i] !== WATER && g.owner[i] === 0) return i;
  return -1;
}

test('map generation is deterministic and has land and water', () => {
  for (const type of ['continents', 'pangaea', 'archipelago']) {
    const a = generateMap(99, 240, 150, type);
    const b = generateMap(99, 240, 150, type);
    assert.deepEqual(a.terrain, b.terrain);
    assert.ok(a.landCount > 240 * 150 * 0.25, `${type} has enough land`);
    assert.ok(a.landCount < 240 * 150 * 0.7, `${type} has enough water`);
  }
});

test('two games fed the same intents stay identical (lockstep)', () => {
  const a = new Game(cfg());
  const b = new Game(cfg());
  const script = new Map();
  script.set(5, [{ pid: 1, type: 'spawn', tile: firstLand(a, 8000) }]);
  script.set(9, [{ pid: 2, type: 'spawn', tile: firstLand(a, 20000) }]);
  for (let t = 0; t < 2500; t++) {
    let intents = script.get(t) || [];
    if (t > SPAWN_TICKS && t % 40 === 0) {
      // Each human repeatedly attacks a pseudo-random land tile.
      const tile = (t * 7919) % a.terrain.length;
      intents = [{ pid: 1, type: 'attack', tile, ratio: 30 }, { pid: 2, type: 'attack', tile: (tile + 5000) % a.terrain.length, ratio: 50, boat: t % 80 === 0 },
        { pid: 1, type: 'build', kind: 'city', tile: a.player(1).spawnTile }];
    }
    a.step(intents);
    b.step(intents.map((x) => ({ ...x })));
    if (t % 250 === 0) assert.equal(a.hash(), b.hash(), `hash mismatch at tick ${t}`);
  }
  assert.equal(a.hash(), b.hash());
  assert.ok(a.player(1).tiles > 0 || !a.player(1).alive);
});

test('spawn phase claims land and everyone gets a start', () => {
  const g = new Game(cfg());
  const tile = firstLand(g, 15000);
  g.step([{ pid: 1, type: 'spawn', tile }]);
  assert.equal(g.owner[tile], 1);
  for (let t = 1; t < SPAWN_TICKS; t++) g.step([]);
  for (const p of g.players) {
    assert.ok(p.tiles > 0, `${p.name} spawned`);
    assert.equal(p.troops, 2500);
  }
});

test('attacking neutral land expands territory', () => {
  const g = new Game(cfg({ players: [{ name: 'Solo', kind: 'human' }, { name: 'Rival', kind: 'human' }] }));
  g.step([{ pid: 1, type: 'spawn', tile: firstLand(g, 15000) }]);
  for (let t = 1; t < SPAWN_TICKS; t++) g.step([]);
  const before = g.player(1).tiles;
  const neutral = g.owner.findIndex((o, i) => o === 0 && g.terrain[i] !== WATER &&
    g.landmass[i] === g.landmass[g.player(1).spawnTile]);
  g.step([{ pid: 1, type: 'attack', tile: neutral, ratio: 80 }]);
  for (let t = 0; t < 60; t++) g.step([]);
  assert.ok(g.player(1).tiles > before + 50, `expanded from ${before} to ${g.player(1).tiles}`);
});

test('invalid intents are ignored', () => {
  const g = new Game(cfg());
  const h = g.hash();
  g.step([null, 5, { pid: 99, type: 'spawn', tile: 1 }, { pid: 1, type: 'spawn', tile: -5 }, { pid: 1, type: 'nuke' }]);
  const ref = new Game(cfg());
  ref.step([]);
  assert.equal(g.hash(), ref.hash());
  assert.notEqual(h, undefined);
});

test('a bot-only game finishes with a winner', () => {
  const g = new Game({ seed: 7, mapType: 'pangaea', difficulty: 'hard',
    players: Array.from({ length: 6 }, () => ({ name: '', kind: 'bot' })) });
  for (let t = 0; t < 40000 && !g.over; t++) g.step([]);
  assert.ok(g.over, 'game should end');
  assert.ok(g.winner > 0);
});
