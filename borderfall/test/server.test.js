import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';

process.env.PORT = '0';
const { server } = await import('../server/server.js');
await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
const port = server.address().port;
after(() => server.close());

function client() {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const inbox = [];
  const waiters = [];
  ws.on('message', (d) => {
    const m = JSON.parse(d);
    const w = waiters.findIndex((x) => x.t === m.t && x.pred(m));
    if (w >= 0) waiters.splice(w, 1)[0].resolve(m);
    else inbox.push(m);
  });
  return {
    ws,
    open: new Promise((r) => ws.once('open', r)),
    send: (m) => ws.send(JSON.stringify(m)),
    next: (t, pred = () => true) => {
      const i = inbox.findIndex((m) => m.t === t && pred(m));
      if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
      return new Promise((resolve) => waiters.push({ t, pred, resolve }));
    },
  };
}

test('static files are served', async () => {
  const res = await fetch(`http://127.0.0.1:${port}/`);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Borderfall/);
  const shared = await fetch(`http://127.0.0.1:${port}/shared/sim.js`);
  assert.equal(shared.status, 200);
  const escape = await fetch(`http://127.0.0.1:${port}/shared/..%2f..%2fpackage.json`);
  assert.notEqual(escape.status, 200);
});

test('create, join, start and relay intents in turns', async () => {
  const a = client();
  const b = client();
  await Promise.all([a.open, b.open]);
  a.send({ t: 'create', name: 'Host<script>', settings: { bots: 3, mapType: 'pangaea', difficulty: 'hard' } });
  const lobby = await a.next('lobby');
  assert.equal(lobby.players[0].name, 'Hostscript');
  b.send({ t: 'join', code: lobby.code, name: 'Guest' });
  const lb = await b.next('lobby', (m) => m.players.length === 2);
  assert.equal(lb.code, lobby.code);

  b.send({ t: 'start' }); // non-host cannot start
  a.send({ t: 'start' });
  const [sa, sb] = await Promise.all([a.next('start'), b.next('start')]);
  assert.deepEqual(sa.config, sb.config);
  assert.equal(sa.config.players.length, 5);
  assert.equal(sa.pid, 1);
  assert.equal(sb.pid, 2);

  b.send({ t: 'intent', intent: { type: 'spawn', tile: 1234, pid: 1 } });
  const turn = await a.next('turn', (m) => m.i.length > 0);
  assert.deepEqual(turn.i, [{ type: 'spawn', tile: 1234, pid: 2 }], 'server stamps the real pid');
  a.ws.close();
  b.ws.close();
});

test('joining an unknown lobby fails cleanly', async () => {
  const c = client();
  await c.open;
  c.send({ t: 'join', code: 'ZZZZZ', name: 'x' });
  const err = await c.next('error');
  assert.match(err.message, /not found/i);
  c.ws.close();
});
