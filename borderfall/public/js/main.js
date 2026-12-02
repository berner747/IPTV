import { Net } from './net.js';
import { GameClient, LocalTurnSource, RemoteTurnSource } from './client.js';

const $ = (id) => document.getElementById(id);
const net = new Net();
const OFFLINE = !!window.BORDERFALL_OFFLINE;
const joinParam = OFFLINE ? null : new URLSearchParams(location.search).get('join');
let current = null; // active GameClient
let lobbyState = null;

// ---------------------------------------------------------------- helpers
function store(key, value) {
  try {
    if (value === undefined) return localStorage.getItem(key);
    localStorage.setItem(key, value);
  } catch {
    /* storage unavailable */
  }
  return null;
}

function playerName() {
  const n = $('name').value.trim().slice(0, 16) || 'Commander';
  store('bf-name', n);
  return n;
}

function showScreen(id) {
  for (const s of ['menu', 'lobby']) $(s).hidden = s !== id;
  $('hud').hidden = id !== 'game';
}

function showError(msg) {
  const el = $('menu-error');
  el.textContent = msg;
  el.hidden = !msg;
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------------------------------------------------------------- menu
$('name').value = store('bf-name') || '';
$('sp-bots').addEventListener('input', (e) => { $('sp-bots-val').textContent = e.target.value; });

$('btn-sp').addEventListener('click', () => {
  const bots = Number($('sp-bots').value);
  const players = [{ name: playerName(), kind: 'human' }];
  for (let i = 0; i < bots; i++) players.push({ name: '', kind: 'bot' });
  const config = {
    seed: (Math.random() * 2 ** 31) | 0,
    mapType: $('sp-map').value,
    difficulty: $('sp-diff').value,
    players,
  };
  startGame({ config, pid: 1, source: new LocalTurnSource(), net: null });
});

function startGame(opts) {
  showScreen('game');
  current = new GameClient({
    ...opts,
    onExit: () => {
      current.destroy();
      current = null;
      if (opts.net) net.send({ t: 'leave' });
      showScreen('menu');
      if (OFFLINE) return;
      refreshLobbies();
      history.replaceState(null, '', location.pathname);
    },
  });
}

// ---------------------------------------------------------------- multiplayer
async function ensureNet() {
  try {
    await net.connect();
    return true;
  } catch (e) {
    showError(e.message);
    $('lobby-list').innerHTML = '<li class="muted">Server unavailable — single player still works.</li>';
    return false;
  }
}

function refreshLobbies() {
  ensureNet().then((ok) => ok && net.send({ t: 'list' }));
}

net.on('list', (m) => {
  const ul = $('lobby-list');
  if (!m.lobbies.length) {
    ul.innerHTML = '<li class="muted">No open games — create one!</li>';
    return;
  }
  ul.innerHTML = m.lobbies.map((l) => `<li><span><b>${esc(l.name)}</b><br><small class="muted">${l.players} player${l.players === 1 ? '' : 's'} · ${esc(l.settings.mapType)} · ${l.settings.bots} bots</small></span>` +
    `<button data-join="${esc(l.code)}">Join</button></li>`).join('');
});

$('lobby-list').addEventListener('click', (e) => {
  const code = e.target.dataset && e.target.dataset.join;
  if (code) joinLobby(code);
});

$('btn-create').addEventListener('click', async () => {
  showError('');
  if (!(await ensureNet())) return;
  net.send({
    t: 'create',
    name: playerName(),
    isPublic: $('mp-public').checked,
    settings: { bots: 10, difficulty: 'normal', mapType: 'continents' },
  });
});

$('join-form').addEventListener('submit', (e) => {
  e.preventDefault();
  joinLobby($('join-code').value);
});

async function joinLobby(code) {
  showError('');
  code = String(code || '').trim().toUpperCase();
  if (!code) return showError('Enter a lobby code.');
  if (!(await ensureNet())) return;
  net.send({ t: 'join', code, name: playerName() });
}

net.on('error', (m) => {
  if (current) return;
  showError(m.message);
  showScreen('menu');
});

net.on('close', () => {
  if (current && current.multiplayer) {
    alert('Lost connection to the server.');
    current.onExit();
  } else if (!$('lobby').hidden) {
    showScreen('menu');
    showError('Lost connection to the server.');
  }
});

net.on('lobby', (m) => {
  lobbyState = m;
  showScreen('lobby');
  const isHost = m.you === m.hostId;
  $('lobby-code').textContent = m.code;
  const link = `${location.origin}${location.pathname}?join=${m.code}`;
  $('lobby-link').value = link;
  history.replaceState(null, '', `?join=${m.code}`);
  $('lobby-count').textContent = `(${m.players.length})`;
  $('lobby-players').innerHTML = m.players.map((p) => `<li>${esc(p.name)}${p.host ? '<span class="tag">host</span>' : ''}${p.id === m.you ? '<span class="tag">you</span>' : ''}</li>`).join('');
  $('mp-map').value = m.settings.mapType;
  $('mp-diff').value = m.settings.difficulty;
  $('mp-bots').value = m.settings.bots;
  $('mp-bots-val').textContent = m.settings.bots;
  $('mp-public-2').checked = m.isPublic;
  for (const id of ['mp-map', 'mp-diff', 'mp-bots', 'mp-public-2']) $(id).disabled = !isHost;
  $('btn-start').hidden = !isHost;
  $('lobby-wait').hidden = isHost;
});

function pushSettings() {
  net.send({
    t: 'settings',
    settings: { mapType: $('mp-map').value, difficulty: $('mp-diff').value, bots: Number($('mp-bots').value) },
    isPublic: $('mp-public-2').checked,
  });
}
$('mp-bots').addEventListener('input', (e) => { $('mp-bots-val').textContent = e.target.value; });
for (const id of ['mp-map', 'mp-diff', 'mp-bots', 'mp-public-2']) $(id).addEventListener('change', pushSettings);

$('btn-copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('lobby-link').value);
    $('btn-copy').textContent = 'Copied!';
  } catch {
    $('lobby-link').select();
  }
  setTimeout(() => { $('btn-copy').textContent = 'Copy invite'; }, 1500);
});

$('btn-leave').addEventListener('click', () => {
  net.send({ t: 'leave' });
  lobbyState = null;
  history.replaceState(null, '', location.pathname);
  showScreen('menu');
  refreshLobbies();
});

$('btn-start').addEventListener('click', () => net.send({ t: 'start' }));

net.on('start', (m) => {
  lobbyState = null;
  startGame({ config: m.config, pid: m.pid, source: new RemoteTurnSource(net), net });
});

// ---------------------------------------------------------------- boot
showScreen('menu');
if (OFFLINE) {
  // Standalone single-player build: there is no game server to talk to.
  $('mp-card').hidden = true;
} else if (joinParam) {
  $('join-code').value = joinParam.toUpperCase();
  if ($('name').value) joinLobby(joinParam);
  else refreshLobbies();
} else {
  refreshLobbies();
}
