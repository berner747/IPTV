'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { createApp } = require('../src/server');
const { Library } = require('../src/library');
const fx = require('./helpers/fixtures');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-srv-'));
let server, base, lib;

test.before(async () => {
  lib = new Library({ dataDir: path.join(root, 'data') });
  server = http.createServer(createApp(lib));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => {
  server.close();
  lib.close();
  fs.rmSync(root, { recursive: true, force: true });
});

const j = async (p, opts = {}) => {
  const res = await fetch(base + p, { ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  return { status: res.status, body: (res.headers.get('content-type') || '').includes('json') ? await res.json() : await res.arrayBuffer() };
};

test('serves the UI', async () => {
  const res = await fetch(base + '/');
  assert.equal(res.status, 200);
  assert.match(await res.text(), /ComicShelf/);
});

test('import via API, list, pages, progress, upload', async () => {
  const src = path.join(root, 'src');
  fs.mkdirSync(src);
  await fx.writeZip(path.join(src, 'Saga 001 (2012).cbz'), fx.pages(3));
  let r = await j('/api/library/import', { method: 'POST', body: JSON.stringify({ path: src, mode: 'reference' }) });
  assert.equal(r.status, 200);
  assert.equal(r.body.total, 1);
  for (const job of lib.jobs.jobs.values()) await job.promise;

  r = await j('/api/comics');
  assert.equal(r.body.total, 1);
  const id = r.body.items[0].id;
  assert.equal(r.body.items[0].series, 'Saga');

  r = await j(`/api/comics/${id}/pages`);
  assert.equal(r.body.count, 3);
  const page = await fetch(`${base}/api/comics/${id}/pages/1`);
  assert.equal(page.headers.get('content-type'), 'image/png');
  assert.equal((await fetch(`${base}/api/comics/${id}/cover`)).status, 200);

  r = await j(`/api/comics/${id}/progress`, { method: 'PUT', body: JSON.stringify({ page: 2 }) });
  assert.equal(r.body.read_status, 'read');

  // multipart upload of a CBR
  const cbr = path.join(root, 'up.cbr');
  fx.writeRar(cbr, { ...fx.pages(2), 'p9.png': fx.png(9, 9) });
  const form = new FormData();
  form.append('files', new Blob([fs.readFileSync(cbr)]), 'Batman 050 (2018).cbr');
  const up = await fetch(`${base}/api/library/upload`, { method: 'POST', body: form });
  assert.equal(up.status, 200);
  for (const job of lib.jobs.jobs.values()) await job.promise;
  r = await j('/api/comics?q=batman');
  assert.equal(r.body.total, 1);
  assert.equal(r.body.items[0].issue_number, '50');

  r = await j('/api/series');
  assert.equal(r.body.length, 2);
  r = await j('/api/stats');
  assert.equal(r.body.total, 2);
});

test('identify without API key gives a clear 400', async () => {
  const { body } = await j('/api/comics');
  const r = await j(`/api/comics/${body.items[0].id}/identify`, { method: 'POST' });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /API key/);
});

test('settings redact the API key', async () => {
  await j('/api/settings', { method: 'PUT', body: JSON.stringify({ comicvine_api_key: 'abcdef1234567890' }) });
  const r = await j('/api/settings');
  assert.ok(!JSON.stringify(r.body).includes('abcdef'));
  assert.equal(r.body.comicvine_api_key_set, true);
  // saving the redacted value back must not overwrite the real key
  await j('/api/settings', { method: 'PUT', body: JSON.stringify(r.body) });
  assert.equal(lib.settings.get('comicvine_api_key'), 'abcdef1234567890');
});

test('rejects requests for foreign Host headers (DNS rebinding)', async () => {
  const status = await new Promise((resolve) => {
    http.get({ host: '127.0.0.1', port: server.address().port, path: '/api/stats', headers: { Host: 'evil.example.com' } }, (res) => resolve(res.statusCode));
  });
  assert.equal(status, 403);
});
