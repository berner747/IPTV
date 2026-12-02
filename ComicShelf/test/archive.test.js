'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const archive = require('../src/archive');
const fx = require('./helpers/fixtures');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-archive-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('cbz: natural page order, ComicInfo, junk ignored', async () => {
  const f = path.join(dir, 'a.cbz');
  await fx.writeZip(f, {
    'page10.png': fx.png(), 'page2.png': fx.png(), 'page1.png': fx.png(),
    '__MACOSX/._page1.png': 'junk', '.DS_Store': 'x',
    'ComicInfo.xml': fx.comicInfo({ Series: 'Saga', Number: '7', Year: '2012', Writer: 'Brian K. Vaughan', Characters: 'Alana, Marko' }),
  });
  const info = await archive.inspect(f);
  assert.equal(info.format, 'zip');
  assert.equal(info.kind, 'comic');
  assert.deepEqual(info.pages, ['page1.png', 'page2.png', 'page10.png']);
  const { [info.comicInfoName]: xml } = await archive.readEntries(f, [info.comicInfoName]);
  const ci = archive.parseComicInfo(xml);
  assert.equal(ci.series, 'Saga');
  assert.equal(ci.issue, '7');
  assert.deepEqual(ci.credits, [{ name: 'Brian K. Vaughan', role: 'writer' }]);
  assert.equal(ci.tags.length, 2);
});

test('cbr: RAR listing and extraction', async () => {
  const f = path.join(dir, 'b.cbr');
  fx.writeRar(f, { 'Issue/p02.png': fx.png(3, 3), 'Issue/p01.png': fx.png(5, 5) });
  const info = await archive.inspect(f);
  assert.equal(info.format, 'rar');
  assert.equal(info.kind, 'comic');
  assert.deepEqual(info.pages, ['Issue/p01.png', 'Issue/p02.png']);
  const data = await archive.readEntries(f, ['Issue/p01.png']);
  assert.ok(data['Issue/p01.png'].equals(fx.png(5, 5)));
  const out = path.join(dir, 'x');
  await archive.extractTo(f, out);
  assert.ok(fs.existsSync(path.join(out, 'Issue', 'p02.png')));
});

test('format comes from magic bytes, not the extension', async () => {
  const f = path.join(dir, 'actually-rar.cbz');
  fx.writeRar(f, { 'p1.png': fx.png() });
  assert.equal(await archive.detectFormat(f), 'rar');
  assert.equal((await archive.inspect(f)).pages.length, 1);
});

test('batch zip of comics is detected', async () => {
  const inner = path.join(dir, 'inner.cbz');
  await fx.writeZip(inner, fx.pages(3));
  const f = path.join(dir, 'batch.zip');
  await fx.writeZip(f, { 'Saga 001.cbz': fs.readFileSync(inner), 'Saga 002.cbr': 'x', 'readme.txt': 'hi' });
  const info = await archive.inspect(f);
  assert.equal(info.kind, 'batch');
  assert.deepEqual(info.innerComics, ['Saga 001.cbz', 'Saga 002.cbr']);
});

test('zip of loose issue folders is detected', async () => {
  const f = path.join(dir, 'folders.zip');
  await fx.writeZip(f, { ...fx.pages(10, 'Saga 01/'), ...fx.pages(10, 'Saga 02/') });
  const info = await archive.inspect(f);
  assert.equal(info.kind, 'folders');
  assert.deepEqual(Object.keys(info.folders), ['Saga 01', 'Saga 02']);
});

test('zip-slip entries are not written outside the target', async () => {
  const f = path.join(dir, 'evil.zip');
  // yazl refuses "../" names, so patch the bytes after writing a same-length name
  await fx.writeZip(f, { 'xx/evil.png': fx.png() });
  const buf = fs.readFileSync(f);
  fs.writeFileSync(f, Buffer.from(buf.toString('latin1').split('xx/evil.png').join('../evil.png'), 'latin1'));
  const out = path.join(dir, 'slip', 'inside');
  await archive.extractTo(f, out).catch(() => {});
  assert.ok(!fs.existsSync(path.join(dir, 'slip', 'evil.png')));
});
