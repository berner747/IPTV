'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ComicVine } = require('../src/comicvine');
const { Matcher, nameSimilarity } = require('../src/matcher');
const db = require('../src/db');
const { fakeComicVine, vol, iss } = require('./helpers/fakecv');

const batman40 = vol(796, 'Batman', 1940, 713);
const batman11 = vol(42721, 'Batman', 2011, 52);
const batman16 = vol(91273, 'Batman', 2016, 125);
const beyond = vol(5000, 'Batman Beyond', 1999, 24);
const asm63 = vol(2127, 'The Amazing Spider-Man', 1963, 700, 'Marvel');
const asm18 = vol(110000, 'The Amazing Spider-Man', 2018, 93, 'Marvel');
const saga = vol(51633, 'Saga', 2012, 66, 'Image');

const world = {
  volumes: [batman40, batman11, batman16, beyond, asm63, asm18, saga],
  issues: [
    iss(1, batman40, '50', '1948-12-01'), iss(2, batman16, '50', '2018-09-01'), iss(3, beyond, '50', null),
    iss(10, asm63, '1', '1963-03-01'), iss(11, asm18, '1', '2018-09-01'),
    iss(20, saga, '54', '2018-07-01'),
  ],
  details: {
    2: { id: 2, issue_number: '50', name: 'The Wedding', cover_date: '2018-09-01', volume: { id: 91273, name: 'Batman' }, image: {},
      description: '<p>Bat &amp; Cat</p>', person_credits: [{ id: 9, name: 'Tom King', role: 'writer' }, { id: 8, name: 'Mikel Janín', role: 'penciler, inker' }],
      character_credits: [{ id: 1, name: 'Batman' }, { id: 2, name: 'Catwoman' }], story_arc_credits: [{ id: 3, name: 'The Wedding' }] },
  },
};

function setup() {
  const fake = fakeComicVine(world);
  const cv = new ComicVine({ getApiKey: () => 'KEY', fetch: fake.fetch, minInterval: 0, db: db.open(':memory:') });
  return { cv, fake, matcher: new Matcher({ cv }) };
}

test('nameSimilarity basics', () => {
  assert.equal(nameSimilarity('The Amazing Spider-Man', 'Amazing Spider Man'), 1);
  assert.ok(nameSimilarity('Batman', 'Batman') > nameSimilarity('Batman', 'Batman Beyond'));
  assert.equal(nameSimilarity('Batman & Robin', 'Batman and Robin'), 1);
});

test('year picks the right Batman volume', async () => {
  const { matcher } = setup();
  const r = await matcher.identify({ series: 'Batman', issue: '50', year: 2018 });
  assert.equal(r.status, 'identified');
  assert.equal(r.best.id, 2);
  const r2 = await matcher.identify({ series: 'Batman', issue: '50', year: 1948 });
  assert.equal(r2.best.id, 1);
});

test('ambiguous match without year goes to review', async () => {
  const { matcher } = setup();
  const r = await matcher.identify({ series: 'Amazing Spider-Man', issue: '1' });
  assert.equal(r.status, 'needs_review');
  assert.ok(r.candidates.length >= 2);
});

test('missing issue yields volume candidates for review', async () => {
  const { matcher } = setup();
  const r = await matcher.identify({ series: 'Saga', issue: '999', year: 2020 });
  assert.equal(r.status, 'needs_review');
  assert.equal(r.candidates[0].type, 'volume');
});

test('ComicInfo issue id is trusted directly; details normalised', async () => {
  const { matcher, fake } = setup();
  const r = await matcher.identify({ series: 'whatever', cvIssueId: 2 });
  assert.equal(r.status, 'identified');
  assert.equal(r.best.summary, 'Bat & Cat');
  assert.deepEqual(r.best.credits.map((c) => c.role), ['writer', 'penciller', 'inker']);
  assert.equal(r.best.tags.find((t) => t.kind === 'story_arc').name, 'The Wedding');
  assert.equal(fake.calls.length, 1);
});

test('responses are cached; api key sent but not part of cache key', async () => {
  const { cv, fake } = setup();
  await cv.searchVolumes('Saga');
  await cv.searchVolumes('Saga');
  assert.equal(fake.calls.length, 1);
  assert.equal(fake.calls[0].searchParams.get('api_key'), 'KEY');
  const row = cv.db.get('SELECT key FROM cv_cache');
  assert.ok(!row.key.includes('KEY'));
});

test('requests are throttled', async () => {
  const fake = fakeComicVine(world);
  const cv = new ComicVine({ getApiKey: () => 'KEY', fetch: fake.fetch, minInterval: 60 });
  const t0 = Date.now();
  await Promise.all([cv.searchVolumes('a'), cv.searchVolumes('b'), cv.searchVolumes('c')]);
  assert.ok(Date.now() - t0 >= 110);
});

test('no api key gives a clear error', async () => {
  const cv = new ComicVine({ getApiKey: () => '', fetch: async () => { throw new Error('should not fetch'); } });
  await assert.rejects(cv.searchVolumes('x'), /API key/);
});
