'use strict';
/**
 * Desktop launcher (used by the Windows ComicShelf.exe, which runs this hidden, with no console).
 *
 *   node launcher.js          start ComicShelf (or, if it is already running, just open it in the browser)
 *   node launcher.js --stop   stop a running ComicShelf
 *
 * The port ComicShelf is using is remembered in <data>/desktop.json so later launches find it.
 * Output goes to <data>/comicshelf.log because there is no console window.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = path.resolve(process.env.COMICSHELF_DATA || path.join(os.homedir(), 'ComicShelf'));
const stateFile = path.join(dataDir, 'desktop.json');
const FIRST_PORT = parseInt(process.env.PORT || '4567', 10);

function readState() {
  try {
    return JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  } catch {
    return {};
  }
}

async function ping(port) {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 1500);
    const res = await fetch(`http://127.0.0.1:${port}/api/ping`, { signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) return false;
    const body = await res.json();
    return body && body.app === 'comicshelf';
  } catch {
    return false;
  }
}

async function findRunning() {
  const candidates = [readState().port, FIRST_PORT].filter(Boolean);
  for (const p of new Set(candidates)) if (await ping(p)) return p;
  return null;
}

function setupLog() {
  fs.mkdirSync(dataDir, { recursive: true });
  const logFile = path.join(dataDir, 'comicshelf.log');
  try {
    // Keep the log from growing without bound
    if (fs.statSync(logFile).size > 2 * 1024 * 1024) fs.renameSync(logFile, `${logFile}.old`);
  } catch { /* no log yet */ }
  const out = fs.createWriteStream(logFile, { flags: 'a' });
  const write = (level) => (...args) => {
    const line = args.map((a) => (a instanceof Error ? a.stack : typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
    out.write(`[${new Date().toISOString()}] ${level} ${line}\n`);
  };
  console.log = write('INFO');
  console.info = write('INFO');
  console.warn = write('WARN');
  console.error = write('ERROR');
  process.on('uncaughtException', (e) => console.error('uncaught', e));
  process.on('unhandledRejection', (e) => console.error('unhandled', e));
}

async function stop() {
  const port = await findRunning();
  if (!port) return false;
  try {
    await fetch(`http://127.0.0.1:${port}/api/app/quit`, { method: 'POST' });
  } catch { /* the server may close the connection while quitting */ }
  for (let i = 0; i < 20 && (await ping(port)); i++) await new Promise((r) => setTimeout(r, 250));
  return true;
}

async function start({ open = true, log = true } = {}) {
  const server = require('./server');
  const running = await findRunning();
  if (running) {
    if (open) server.openBrowser(`http://localhost:${running}`);
    return { port: running, alreadyRunning: true };
  }
  if (log) setupLog();
  // Use the first free port starting at 4567
  for (let port = FIRST_PORT; port < FIRST_PORT + 20; port++) {
    try {
      const r = await server.main({ port, open, desktop: true });
      fs.writeFileSync(stateFile, JSON.stringify({ port, pid: process.pid, startedAt: new Date().toISOString() }));
      return { port: r.port, alreadyRunning: false };
    } catch (e) {
      if (e.code !== 'EADDRINUSE') throw e;
    }
  }
  throw new Error('No free port found for ComicShelf');
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const run = args.includes('--stop') ? stop().then(() => process.exit(0)) : start({ open: !args.includes('--no-open') });
  run.catch((e) => {
    console.error(e);
    process.exit(1);
  });
}

module.exports = { start, stop, findRunning };
