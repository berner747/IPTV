#!/usr/bin/env node
'use strict';
/**
 * Builds the Windows installer: dist/ComicShelf-Setup-<version>.exe
 *
 * Runs on Linux, macOS or Windows. Needs NSIS's `makensis` on the PATH
 * (Debian/Ubuntu: `apt install nsis`, macOS: `brew install makensis`, Windows: https://nsis.sourceforge.io).
 *
 * Steps:
 *  1. download the official Node.js Windows x64 runtime (checksum verified) and keep only node.exe
 *  2. copy the app and install its production dependencies for win32/x64
 *     (pulls the Windows build of the optional `sharp` image library)
 *  3. generate the icon, compile the ComicShelf.exe launcher, then the installer
 *
 *   node installer/build-windows.js [--node 22.23.5] [--skip-download]
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const pkg = require(path.join(ROOT, 'package.json'));
const args = process.argv.slice(2);
const arg = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};

const NODE_VERSION = arg('node', '22.23.5'); // must be >= 22.13 (node:sqlite)
const VERSION = pkg.version;
const BUILD = path.join(ROOT, 'build');
const STAGE = path.join(BUILD, 'win');
const CACHE = path.join(BUILD, 'cache');
const DIST = path.join(ROOT, 'dist');

function log(msg) {
  console.log(`\x1b[36m▸\x1b[0m ${msg}`);
}

function run(cmd, cmdArgs, opts = {}) {
  execFileSync(cmd, cmdArgs, { stdio: 'inherit', shell: process.platform === 'win32', ...opts });
}

async function download(url, dest) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (${res.status}): ${url}`);
  fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
}

async function getNode() {
  fs.mkdirSync(CACHE, { recursive: true });
  const name = `node-v${NODE_VERSION}-win-x64`;
  const zip = path.join(CACHE, `${name}.zip`);
  const base = `https://nodejs.org/dist/v${NODE_VERSION}`;
  if (!fs.existsSync(zip)) {
    log(`Downloading Node.js ${NODE_VERSION} for Windows x64`);
    await download(`${base}/${name}.zip`, `${zip}.part`);
    fs.renameSync(`${zip}.part`, zip);
  }
  const sums = await (await fetch(`${base}/SHASUMS256.txt`)).text();
  const expected = (sums.split('\n').find((l) => l.endsWith(`  ${name}.zip`)) || '').split(/\s+/)[0];
  const actual = crypto.createHash('sha256').update(fs.readFileSync(zip)).digest('hex');
  if (!expected || expected !== actual) {
    fs.rmSync(zip, { force: true });
    throw new Error(`Checksum mismatch for ${name}.zip (expected ${expected}, got ${actual}). Run again to re-download.`);
  }
  log('Node.js checksum verified');

  const out = path.join(STAGE, 'node');
  fs.mkdirSync(out, { recursive: true });
  await extractFromZip(zip, {
    [`${name}/node.exe`]: path.join(out, 'node.exe'),
    [`${name}/LICENSE`]: path.join(out, 'LICENSE.txt'),
  });
}

function extractFromZip(zipFile, wanted) {
  const yauzl = require('yauzl');
  return new Promise((resolve, reject) => {
    yauzl.open(zipFile, { lazyEntries: true }, (err, zip) => {
      if (err) return reject(err);
      let left = Object.keys(wanted).length;
      zip.on('entry', (e) => {
        const dest = wanted[e.fileName];
        if (!dest) return zip.readEntry();
        zip.openReadStream(e, (err2, stream) => {
          if (err2) return reject(err2);
          stream.pipe(fs.createWriteStream(dest)).on('finish', () => {
            if (--left === 0) {
              zip.close();
              resolve();
            } else zip.readEntry();
          });
        });
      });
      zip.on('end', () => (left ? reject(new Error(`Missing in zip: ${Object.keys(wanted).join(', ')}`)) : resolve()));
      zip.readEntry();
    });
  });
}

function copyApp() {
  log('Copying application files');
  const app = path.join(STAGE, 'app');
  fs.mkdirSync(app, { recursive: true });
  for (const item of ['src', 'public', 'bin', 'package.json', 'package-lock.json', 'README.md', 'LICENSE']) {
    fs.cpSync(path.join(ROOT, item), path.join(app, item), { recursive: true });
  }
  log('Installing production dependencies for win32-x64');
  run('npm', ['ci', '--omit=dev', '--os=win32', '--cpu=x64', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: app });
  // node-unrar-js (WASM) and sharp's Windows binaries must be present
  for (const dep of ['node-unrar-js', 'express', '@img/sharp-win32-x64']) {
    if (!fs.existsSync(path.join(app, 'node_modules', dep))) throw new Error(`Dependency missing after install: ${dep}`);
  }
  // Drop binaries for other platforms if npm installed any
  const img = path.join(app, 'node_modules', '@img');
  for (const d of fs.existsSync(img) ? fs.readdirSync(img) : []) {
    if (/^sharp-(libvips-)?(?!win32-x64)/.test(d) && !d.startsWith('sharp-win32')) fs.rmSync(path.join(img, d), { recursive: true, force: true });
  }
}

/** ICO file with PNG-compressed images (supported since Windows Vista). */
async function makeIcon() {
  log('Generating icon');
  const sharp = require(path.join(ROOT, 'node_modules', 'sharp'));
  const svg = fs.readFileSync(path.join(__dirname, 'icon.svg'));
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const pngs = await Promise.all(sizes.map((s) => sharp(svg, { density: 384 }).resize(s, s).png().toBuffer()));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = 6 + 16 * sizes.length;
  const entries = sizes.map((s, i) => {
    const e = Buffer.alloc(16);
    e[0] = s >= 256 ? 0 : s;
    e[1] = s >= 256 ? 0 : s;
    e.writeUInt16LE(1, 4); // planes
    e.writeUInt16LE(32, 6); // bpp
    e.writeUInt32LE(pngs[i].length, 8);
    e.writeUInt32LE(offset, 12);
    offset += pngs[i].length;
    return e;
  });
  fs.writeFileSync(path.join(STAGE, 'comicshelf.ico'), Buffer.concat([header, ...entries, ...pngs]));
}

function dirSizeKb(dir) {
  let total = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    total += e.isDirectory() ? dirSizeKb(p) * 1024 : fs.statSync(p).size;
  }
  return Math.ceil(total / 1024);
}

function makensis(script, defines) {
  const flags = Object.entries(defines).map(([k, v]) => `-D${k}=${v}`);
  run('makensis', ['-V2', '-INPUTCHARSET', 'UTF8', ...flags, path.join(__dirname, script)]);
}

(async () => {
  try {
    execFileSync('makensis', ['-VERSION'], { stdio: 'ignore', shell: process.platform === 'win32' });
  } catch {
    console.error('makensis (NSIS) was not found. Install it: apt install nsis | brew install makensis | https://nsis.sourceforge.io');
    process.exit(1);
  }
  fs.rmSync(STAGE, { recursive: true, force: true });
  fs.mkdirSync(STAGE, { recursive: true });
  fs.mkdirSync(DIST, { recursive: true });

  await getNode();
  copyApp();
  await makeIcon();
  fs.writeFileSync(path.join(STAGE, 'LICENSE.txt'), fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8').replace(/\r?\n/g, '\r\n'));

  log('Compiling ComicShelf.exe launcher');
  makensis('launcher.nsi', { VERSION, STAGE });
  log('Compiling installer');
  makensis('installer.nsi', { VERSION, STAGE, OUTDIR: DIST, SIZE_KB: dirSizeKb(STAGE) });

  const out = path.join(DIST, `ComicShelf-Setup-${VERSION}.exe`);
  const mb = (fs.statSync(out).size / 1048576).toFixed(1);
  log(`Done → ${path.relative(process.cwd(), out)} (${mb} MB)`);
})().catch((e) => {
  console.error(`\n✗ ${e.message}`);
  process.exit(1);
});
