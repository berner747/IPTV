'use strict';
/**
 * End-to-end check of an installed ComicShelf on Windows (used by CI after a silent install).
 * Run from a checkout of the repository with a separate Node.js 22+ (not the installed node.exe, which
 * Windows would lock, so the uninstaller could not remove it):
 *
 *   set NODE_PATH=%LOCALAPPDATA%\Programs\ComicShelf\app\node_modules
 *   node ComicShelf\installer\smoke-test.js
 *
 * Launches ComicShelf.exe, imports a CBZ, a CBR and a batch ZIP, reads pages, checks the library was
 * organised, stops the app with "ComicShelf.exe --stop", then runs the uninstaller and checks it cleaned up.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const assert = require('assert/strict');
const fx = require('../test/helpers/fixtures');

const INSTALL = process.env.COMICSHELF_INSTALL || path.join(process.env.LOCALAPPDATA || '', 'Programs', 'ComicShelf');
const DATA = path.join(os.homedir(), 'ComicShelf');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function step(msg) {
  console.log(`\n== ${msg}`);
}

async function ping(port) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/ping`);
    return r.ok && (await r.json()).app === 'comicshelf';
  } catch {
    return false;
  }
}

async function waitFor(fn, what, ms = 60000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(500);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

function runExe(file, args = []) {
  return new Promise((resolve, reject) => {
    const p = spawn(file, args, { stdio: 'inherit', windowsHide: true });
    p.on('error', reject);
    p.on('exit', (code) => resolve(code));
  });
}

(async () => {
  step(`Installed files in ${INSTALL}`);
  for (const f of ['ComicShelf.exe', 'Uninstall.exe', 'node/node.exe', 'app/src/launcher.js', 'app/node_modules/@img/sharp-win32-x64']) {
    assert.ok(fs.existsSync(path.join(INSTALL, f)), `missing ${f}`);
    console.log(`ok  ${f}`);
  }
  const startMenu = path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'ComicShelf');
  assert.ok(fs.existsSync(path.join(startMenu, 'ComicShelf.lnk')), 'Start menu shortcut missing');
  assert.ok(fs.existsSync(path.join(startMenu, 'Stop ComicShelf.lnk')), 'Stop shortcut missing');
  console.log('ok  Start menu shortcuts');

  step('Launch ComicShelf.exe');
  await runExe(path.join(INSTALL, 'ComicShelf.exe'), ['--no-open']);
  const state = await waitFor(() => {
    try { return JSON.parse(fs.readFileSync(path.join(DATA, 'desktop.json'), 'utf8')); } catch { return null; }
  }, 'desktop.json');
  const port = state.port;
  await waitFor(() => ping(port), 'server ping');
  const base = `http://127.0.0.1:${port}/api`;
  const api = async (p, opts = {}) => {
    const r = await fetch(base + p, { ...opts, headers: { 'Content-Type': 'application/json' } });
    if (!r.ok) throw new Error(`${p} → HTTP ${r.status} ${await r.text()}`);
    return (r.headers.get('content-type') || '').includes('json') ? r.json() : Buffer.from(await r.arrayBuffer());
  };
  console.log(`ok  running on port ${port}`);
  assert.equal((await api('/ping')).desktop, true);
  const stats = await api('/stats');
  console.log(`ok  sharp available: ${stats.imaging}`);
  assert.equal(stats.imaging, true, 'sharp (Windows build) failed to load');

  step('A second launch reuses the running instance');
  await runExe(path.join(INSTALL, 'ComicShelf.exe'), ['--no-open']);
  await sleep(3000);
  assert.equal(JSON.parse(fs.readFileSync(path.join(DATA, 'desktop.json'), 'utf8')).pid, state.pid);
  console.log('ok  same server');

  step('Import CBZ, CBR and a batch ZIP');
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-smoke-'));
  await fx.writeZip(path.join(src, 'Saga 001 (2012).cbz'), fx.pages(4));
  fx.writeRar(path.join(src, 'Batman 050 (2018).cbr'), { ...fx.pages(3), 'zz.png': fx.png(7, 7) });
  const inner = path.join(os.tmpdir(), `inner-${Date.now()}.cbz`);
  await fx.writeZip(inner, { ...fx.pages(2), 'z.png': fx.png(9, 9) });
  await fx.writeZip(path.join(src, 'Invincible pack.zip'), { 'Invincible 001 (2003).cbz': fs.readFileSync(inner) });
  const job = await api('/library/import', { method: 'POST', body: JSON.stringify({ path: src, mode: 'copy' }) });
  assert.equal(job.total, 3);
  await waitFor(async () => !(await api('/jobs')).active, 'import job');
  const { total, items } = await api('/comics');
  console.log(items.map((c) => `    ${c.series} #${c.issue_number} (${c.format})`).join('\n'));
  assert.equal(total, 3);

  step('Read pages (ZIP and RAR)');
  const batman = items.find((c) => c.series === 'Batman');
  assert.equal(batman.format, 'rar');
  const page = await api(`/comics/${batman.id}/pages/3`);
  assert.ok(page.equals(fx.png(7, 7)), 'RAR page bytes differ');
  assert.ok((await api(`/comics/${items[0].id}/pages/0`)).length > 0);
  assert.ok((await api(`/comics/${batman.id}/cover`)).length > 0);
  console.log('ok  pages and covers');

  step('Library folder on disk');
  const lib = path.join(DATA, 'Library');
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  const files = walk(lib).map((f) => path.relative(lib, f));
  console.log(files.map((f) => `    ${f}`).join('\n'));
  assert.ok(files.some((f) => f.endsWith('Batman #050 (2018).cbr')));
  assert.ok(fs.existsSync(path.join(src, 'Saga 001 (2012).cbz')), 'copy mode must keep the original');

  step('Folder browser lists drives');
  const drives = await api('/fs/list?path=::drives');
  console.log(`    ${drives.dirs.map((d) => d.name).join(' ')}`);
  assert.ok(drives.dirs.some((d) => d.name === 'C:'));
  const root = await api(`/fs/list?path=${encodeURIComponent('C:\\')}`);
  assert.equal(root.parent, '::drives');

  step('Stop with "ComicShelf.exe --stop"');
  await runExe(path.join(INSTALL, 'ComicShelf.exe'), ['--stop']);
  await waitFor(async () => !(await ping(port)), 'server to stop', 30000);
  console.log('ok  stopped');

  step('Uninstall');
  await runExe(path.join(INSTALL, 'Uninstall.exe'), ['/S']);
  await waitFor(() => !fs.existsSync(path.join(INSTALL, 'node')) && !fs.existsSync(path.join(INSTALL, 'app')), 'uninstaller', 60000);
  assert.ok(!fs.existsSync(path.join(INSTALL, 'ComicShelf.exe')), 'launcher should be removed');
  assert.ok(!fs.existsSync(startMenu), 'Start menu folder should be removed');
  assert.ok(fs.existsSync(path.join(DATA, 'library.db')), 'user data must be kept');
  console.log('ok  program removed, library data kept');

  console.log('\nSMOKE TEST PASSED');
})().catch((e) => {
  console.error(`\nSMOKE TEST FAILED: ${e.stack || e.message}`);
  try {
    console.error('\n--- comicshelf.log ---\n' + fs.readFileSync(path.join(DATA, 'comicshelf.log'), 'utf8').slice(-4000));
  } catch { /* no log */ }
  process.exit(1);
});
