'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const launcher = path.join(__dirname, '..', 'src', 'launcher.js');

test('desktop launcher: start, reuse running instance, stop', async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-launch-'));
  const env = { ...process.env, COMICSHELF_DATA: data, PORT: '4731' };
  const child = spawn(process.execPath, [launcher, '--no-open'], { env, stdio: 'ignore' });
  try {
    let state;
    for (let i = 0; i < 40 && !state; i++) {
      await new Promise((r) => setTimeout(r, 150));
      try { state = JSON.parse(fs.readFileSync(path.join(data, 'desktop.json'), 'utf8')); } catch { /* not yet */ }
    }
    assert.ok(state, 'launcher wrote desktop.json');
    const ping = await (await fetch(`http://127.0.0.1:${state.port}/api/ping`)).json();
    assert.equal(ping.desktop, true);

    // Second launch: finds the running server and exits without starting another
    execFileSync(process.execPath, [launcher, '--no-open'], { env, timeout: 10000 });
    assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'desktop.json'), 'utf8')).pid, state.pid);

    execFileSync(process.execPath, [launcher, '--stop'], { env, timeout: 15000 });
    const code = await new Promise((r) => (child.exitCode !== null ? r(child.exitCode) : child.on('exit', r)));
    assert.equal(code, 0);
    assert.match(fs.readFileSync(path.join(data, 'comicshelf.log'), 'utf8'), /ComicShelf is running/);
  } finally {
    child.kill();
    fs.rmSync(data, { recursive: true, force: true });
  }
});
