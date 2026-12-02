'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Library } = require('../src/library');
const fx = require('./helpers/fixtures');
const { fakeComicVine, vol, iss } = require('./helpers/fakecv');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-lib-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

const saga = vol(51633, 'Saga', 2012, 66, 'Image');
const batman16 = vol(91273, 'Batman', 2016, 125, 'DC Comics');
const world = {
  volumes: [saga, batman16],
  issues: [iss(101, saga, '1', '2012-03-01'), iss(102, saga, '2', '2012-04-01'), iss(103, saga, '3', '2012-05-01'), iss(250, batman16, '50', '2018-09-01')],
  details: {
    101: { id: 101, issue_number: '1', name: 'Chapter One', cover_date: '2012-03-01', volume: { id: 51633, name: 'Saga' }, image: {}, description: 'Space opera.',
      person_credits: [{ id: 1, name: 'Brian K. Vaughan', role: 'writer' }, { id: 2, name: 'Fiona Staples', role: 'artist, cover' }], character_credits: [{ id: 5, name: 'Alana' }] },
    102: { id: 102, issue_number: '2', name: 'Chapter Two', cover_date: '2012-04-01', volume: { id: 51633, name: 'Saga' }, image: {} },
    103: { id: 103, issue_number: '3', name: 'Chapter Three', cover_date: '2012-05-01', volume: { id: 51633, name: 'Saga' }, image: {} },
    250: { id: 250, issue_number: '50', name: 'The Wedding', cover_date: '2018-09-01', volume: { id: 91273, name: 'Batman' }, image: {},
      story_arc_credits: [{ id: 9, name: 'The Wedding' }] },
  },
};

function newLibrary(name) {
  const fake = fakeComicVine(world);
  const lib = new Library({ dataDir: path.join(root, name), fetch: fake.fetch, cvMinInterval: 0, fetchImage: async () => fx.png() });
  return { lib, fake };
}

async function makeSources(dir) {
  fs.mkdirSync(dir, { recursive: true });
  await fx.writeZip(path.join(dir, 'Saga 001 (2012) (digital).cbz'), fx.pages(5));
  fx.writeRar(path.join(dir, 'Batman 050 (2018).cbr'), fx.pages(4));
  const inner2 = path.join(root, 'saga2.cbz');
  await fx.writeZip(inner2, { ...fx.pages(3), extra: '' });
  const inner3 = path.join(root, 'saga3.cbr');
  fx.writeRar(inner3, { ...fx.pages(3), x: 'y' });
  await fx.writeZip(path.join(dir, 'Saga pack.zip'), {
    'Saga 002 (2012).cbz': fs.readFileSync(inner2),
    'Saga 003 (2012).cbr': fs.readFileSync(inner3),
  });
  return dir;
}

test('import, batch expansion, auto-identify, organise, read', async () => {
  const { lib } = newLibrary('one');
  lib.settings.set({ comicvine_api_key: 'KEY' });
  const src = await makeSources(path.join(root, 'src1'));

  const job = await lib.startImport(src);
  await job.promise;
  assert.deepEqual(job.errors, []);
  // wait for identify jobs
  for (const j of lib.jobs.jobs.values()) await j.promise;

  const { total, items } = lib.listComics();
  assert.equal(total, 4);
  assert.ok(items.every((c) => c.match_status === 'identified'), JSON.stringify(items.map((c) => [c.file_name, c.match_status])));

  const s1 = items.find((c) => c.series === 'Saga' && c.issue_number === '1');
  const full = lib.getComic(s1.id);
  assert.equal(full.title, 'Chapter One');
  assert.equal(full.publisher, 'Image');
  assert.equal(full.volume.name, 'Saga');
  assert.ok(full.credits.some((c) => c.name === 'Fiona Staples' && c.role === 'cover'));
  assert.ok(full.tags.some((t) => t.kind === 'character' && t.name === 'Alana'));
  // organised into Publisher/Series (Year)/Series #NNN (Year).ext
  assert.equal(path.relative(lib.libraryDir, full.path), path.join('Image', 'Saga (2012)', 'Saga #001 (2012).cbz'));
  assert.ok(fs.existsSync(full.path));
  // original source untouched in copy mode
  assert.ok(fs.existsSync(path.join(src, 'Saga 001 (2012) (digital).cbz')));

  // series grouping + next issue
  const series = lib.listSeries();
  assert.equal(series.length, 2);
  assert.equal(series.find((s) => s.series === 'Saga').count, 3);
  assert.equal(lib.nextInSeries(s1.id).issue_number, '2');

  // pages from CBZ and CBR
  const batman = items.find((c) => c.series === 'Batman');
  assert.equal(path.extname(lib.getComic(batman.id).path), '.cbr');
  const p = await lib.page(batman.id, 3);
  assert.equal(p.mime, 'image/png');
  assert.ok(p.buffer.equals(fx.png(4, 6, [80, 50, 100])));
  assert.ok((await lib.page(s1.id, 0)).buffer.length > 0);

  // progress
  lib.setProgress(s1.id, 2);
  assert.equal(lib.getComic(s1.id).read_status, 'reading');
  lib.setProgress(s1.id, 4);
  assert.equal(lib.getComic(s1.id).read_status, 'read');

  // browse + search
  assert.ok(lib.browse('arcs').some((a) => a.name === 'The Wedding'));
  assert.equal(lib.listComics({ q: 'vaughan' }).total, 1);
  assert.equal(lib.listComics({ q: 'saga #2' }).total, 1);
  assert.equal(lib.listComics({ kind: 'story_arc', tag: 'The Wedding' }).total, 1);

  // re-import is deduplicated
  const again = await lib.startImport(src);
  await again.promise;
  assert.equal(lib.listComics().total, 4);
  assert.ok(again.skipped >= 2);
  lib.close();
});

test('folder-of-issues zip is split; ambiguous match goes to review; manual match', async () => {
  const { lib } = newLibrary('two');
  lib.settings.set({ comicvine_api_key: 'KEY', auto_identify: 'false' });
  const src = path.join(root, 'src2');
  fs.mkdirSync(src);
  await fx.writeZip(path.join(src, 'pack.zip'), { ...fx.pages(9, 'Saga 01/'), ...fx.pages(10, 'Saga 02/') });
  await (await lib.startImport(src, { mode: 'move' })).promise;
  assert.equal(lib.listComics().total, 2);
  assert.ok(!fs.existsSync(path.join(src, 'pack.zip')), 'move mode removes the source');

  const id = lib.listComics().items[0].id;
  lib.updateComic(id, { series: 'Sag', issue_number: '2' });
  const r = await lib.identify(id);
  assert.equal(r.status, 'needs_review');
  assert.equal(lib.getComic(id).match_status, 'needs_review');
  assert.ok(lib.getComic(id).match_candidates.candidates.length > 0);

  const res = await lib.searchCandidates(id, { query: 'Saga', issue: '2' });
  assert.equal(res.candidates[0].id, 102);
  assert.equal(lib.getComic(id).match_status, 'needs_review', 'manual search does not change status');

  await lib.applyIssue(id, 102);
  const c = lib.getComic(id);
  assert.equal(c.match_status, 'identified');
  assert.equal(c.title, 'Chapter Two');
  lib.close();
});

test('reference mode keeps files in place; template rendering', async () => {
  const { lib } = newLibrary('three');
  const src = path.join(root, 'src3');
  fs.mkdirSync(src);
  const f = path.join(src, 'Invincible 100 (2013).cbz');
  await fx.writeZip(f, { ...fx.pages(2), 'ComicInfo.xml': fx.comicInfo({ Series: 'Invincible', Number: '100', Year: '2013', Publisher: 'Image', Writer: 'Robert Kirkman' }) });
  await (await lib.startImport(src, { mode: 'reference' })).promise;
  const c = lib.getComic(lib.listComics().items[0].id);
  assert.equal(c.path, f);
  assert.equal(c.metadata_source, 'comicinfo');
  assert.equal(c.publisher, 'Image');
  assert.equal(c.match_status, 'unidentified', 'no API key: no identification');
  await assert.rejects(lib.organize(c.id), /library folder/);

  assert.equal(lib.renderTemplate({ series: 'Batman: Year One', issue: '1', year: 1987, ext: '.cbr' }),
    path.join('Unknown Publisher', 'Batman Year One', 'Batman Year One #001 (1987).cbr'));
  lib.close();
});
