// Borderfall server: static file host + WebSocket lobby/turn relay.
// The game runs as deterministic lockstep on every client; the server only
// gathers intents and broadcasts one numbered turn every TICK_MS.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { TICK_MS, MAX_PLAYERS } from '../shared/sim.js';
import { MAP_TYPES } from '../shared/mapgen.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STATIC = { '/': path.join(ROOT, 'public'), '/shared/': path.join(ROOT, 'shared') };
const PORT = Number(process.env.PORT) || 3000;
const MAX_GAME_MS = 3 * 60 * 60 * 1000;
const MAX_INTENTS_PER_TURN = 10;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
};

function serveStatic(req, res) {
  let url;
  try {
    url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, lobbies: lobbies.size, clients: wss.clients.size }));
    return;
  }
  const base = url.startsWith('/shared/') ? STATIC['/shared/'] : STATIC['/'];
  const rel = url.startsWith('/shared/') ? url.slice('/shared/'.length) : url.slice(1);
  let file = path.resolve(base, rel || 'index.html');
  if (!file.startsWith(base)) {
    res.writeHead(403).end();
    return;
  }
  fs.stat(file, (err, st) => {
    if (!err && st.isDirectory()) file = path.join(file, 'index.html');
    fs.readFile(file, (err2, data) => {
      if (err2) {
        res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
        return;
      }
      res.writeHead(200, {
        'content-type': MIME[path.extname(file)] || 'application/octet-stream',
        'cache-control': 'no-cache',
      });
      res.end(data);
    });
  });
}

const server = http.createServer(serveStatic);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });

/** code -> lobby */
const lobbies = new Map();
let nextClientId = 1;

function cleanName(s) {
  const n = String(s || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 16);
  return n || 'Player';
}

function makeCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (;;) {
    let c = '';
    for (let i = 0; i < 5; i++) c += alphabet[crypto.randomInt(alphabet.length)];
    if (!lobbies.has(c)) return c;
  }
}

function send(ws, msg) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

function broadcast(lobby, msg) {
  const data = JSON.stringify(msg);
  for (const c of lobby.clients.values()) if (c.ws.readyState === c.ws.OPEN) c.ws.send(data);
}

function lobbySummary(l) {
  return {
    code: l.code,
    name: l.name,
    players: l.clients.size,
    settings: l.settings,
    started: l.started,
  };
}

function publicLobbies() {
  return [...lobbies.values()].filter((l) => l.isPublic && !l.started).map(lobbySummary);
}

function sendLobbyState(lobby) {
  const players = [...lobby.clients.values()].map((c) => ({ id: c.id, name: c.name, host: c.id === lobby.hostId }));
  for (const c of lobby.clients.values()) {
    send(c.ws, { t: 'lobby', code: lobby.code, you: c.id, hostId: lobby.hostId, players, settings: lobby.settings, isPublic: lobby.isPublic });
  }
}

function sanitizeSettings(s, prev) {
  const out = { ...(prev || { bots: 10, difficulty: 'normal', mapType: 'continents' }) };
  if (s && Number.isInteger(s.bots)) out.bots = Math.max(0, Math.min(40, s.bots));
  if (s && ['easy', 'normal', 'hard'].includes(s.difficulty)) out.difficulty = s.difficulty;
  if (s && MAP_TYPES[s.mapType]) out.mapType = s.mapType;
  return out;
}

function leaveLobby(client) {
  const lobby = client.lobby;
  if (!lobby) return;
  client.lobby = null;
  lobby.clients.delete(client.id);
  if (lobby.clients.size === 0) {
    clearInterval(lobby.timer);
    lobbies.delete(lobby.code);
    return;
  }
  if (lobby.hostId === client.id) lobby.hostId = lobby.clients.keys().next().value;
  if (lobby.started) broadcast(lobby, { t: 'left', pid: client.pid, name: client.name });
  else sendLobbyState(lobby);
}

function startGame(lobby) {
  lobby.started = true;
  const humans = [...lobby.clients.values()];
  const players = humans.map((c) => ({ name: c.name, kind: 'human' }));
  const botCount = Math.min(lobby.settings.bots, MAX_PLAYERS - players.length);
  for (let i = 0; i < botCount; i++) players.push({ name: '', kind: 'bot' });
  const config = {
    seed: crypto.randomInt(1, 2 ** 31),
    mapType: lobby.settings.mapType,
    difficulty: lobby.settings.difficulty,
    players,
  };
  humans.forEach((c, i) => {
    c.pid = i + 1;
  });
  for (const c of humans) send(c.ws, { t: 'start', config, pid: c.pid });
  lobby.turn = 0;
  lobby.pending = [];
  lobby.startedAt = Date.now();
  lobby.hashes = new Map();
  lobby.timer = setInterval(() => runTurn(lobby), TICK_MS);
}

function runTurn(lobby) {
  const intents = lobby.pending;
  lobby.pending = [];
  for (const c of lobby.clients.values()) c.turnIntents = 0;
  broadcast(lobby, { t: 'turn', n: lobby.turn, i: intents });
  lobby.turn++;
  if (Date.now() - lobby.startedAt > MAX_GAME_MS) {
    broadcast(lobby, { t: 'error', message: 'Game time limit reached.' });
    clearInterval(lobby.timer);
    for (const c of lobby.clients.values()) c.ws.close();
    lobbies.delete(lobby.code);
  }
}

function validIntent(it) {
  if (!it || typeof it !== 'object') return null;
  const type = it.type;
  if (!['spawn', 'attack', 'build', 'retreat'].includes(type)) return null;
  const out = { type };
  if (Number.isInteger(it.tile)) out.tile = it.tile;
  if (Number.isInteger(it.ratio)) out.ratio = it.ratio;
  if (it.boat) out.boat = true;
  if (it.kind === 'city' || it.kind === 'fort') out.kind = it.kind;
  return out;
}

wss.on('connection', (ws) => {
  const client = { id: nextClientId++, ws, name: 'Player', lobby: null, pid: 0, turnIntents: 0 };
  ws.client = client;
  send(ws, { t: 'hello', id: client.id });

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    const lobby = client.lobby;
    switch (msg.t) {
      case 'list':
        send(ws, { t: 'list', lobbies: publicLobbies() });
        break;
      case 'create': {
        if (lobby) leaveLobby(client);
        client.name = cleanName(msg.name);
        const code = makeCode();
        const l = {
          code,
          name: `${client.name}'s game`,
          hostId: client.id,
          clients: new Map([[client.id, client]]),
          settings: sanitizeSettings(msg.settings),
          isPublic: msg.isPublic !== false,
          started: false,
          timer: null,
        };
        lobbies.set(code, l);
        client.lobby = l;
        sendLobbyState(l);
        break;
      }
      case 'join': {
        const code = String(msg.code || '').toUpperCase().trim();
        const l = lobbies.get(code);
        if (!l) return send(ws, { t: 'error', message: 'Lobby not found.' });
        if (l.started) return send(ws, { t: 'error', message: 'That game has already started.' });
        if (l.clients.size >= MAX_PLAYERS) return send(ws, { t: 'error', message: 'Lobby is full.' });
        if (lobby) leaveLobby(client);
        client.name = cleanName(msg.name);
        l.clients.set(client.id, client);
        client.lobby = l;
        sendLobbyState(l);
        break;
      }
      case 'leave':
        leaveLobby(client);
        break;
      case 'settings':
        if (lobby && !lobby.started && lobby.hostId === client.id) {
          lobby.settings = sanitizeSettings(msg.settings, lobby.settings);
          if (typeof msg.isPublic === 'boolean') lobby.isPublic = msg.isPublic;
          sendLobbyState(lobby);
        }
        break;
      case 'start':
        if (lobby && !lobby.started && lobby.hostId === client.id) startGame(lobby);
        break;
      case 'intent': {
        if (!lobby || !lobby.started || !client.pid) return;
        if (client.turnIntents >= MAX_INTENTS_PER_TURN) return;
        const it = validIntent(msg.intent);
        if (!it) return;
        client.turnIntents++;
        it.pid = client.pid;
        lobby.pending.push(it);
        break;
      }
      case 'chat':
        if (lobby) {
          const text = String(msg.text || '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 140);
          if (text) broadcast(lobby, { t: 'chat', from: client.name, text });
        }
        break;
      case 'hash': {
        if (!lobby || !lobby.started || !Number.isInteger(msg.n)) return;
        const prev = lobby.hashes.get(msg.n);
        if (prev === undefined) {
          lobby.hashes.set(msg.n, msg.h);
          if (lobby.hashes.size > 50) lobby.hashes.delete(lobby.hashes.keys().next().value);
        } else if (prev !== msg.h) {
          console.warn(`[${lobby.code}] desync detected at tick ${msg.n}`);
          broadcast(lobby, { t: 'desync', n: msg.n });
        }
        break;
      }
      default:
        break;
    }
  });

  ws.on('close', () => leaveLobby(client));
  ws.on('error', () => {});
});

// Keep the public lobby list fresh for clients on the multiplayer screen.
setInterval(() => {
  const list = JSON.stringify({ t: 'list', lobbies: publicLobbies() });
  for (const ws of wss.clients) {
    const inGame = ws.client && ws.client.lobby && ws.client.lobby.started;
    if (ws.readyState === ws.OPEN && !inGame) ws.send(list);
  }
}, 3000).unref();

server.listen(PORT, () => {
  console.log(`Borderfall running at http://localhost:${PORT}`);
});

export { server };
