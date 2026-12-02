'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseFilename, normalizeIssue, issueSortKey } = require('../src/parser');

const cases = [
  ['Amazing Spider-Man 001 (2018) (Digital) (Zone-Empire).cbr', { series: 'Amazing Spider-Man', issue: '1', year: 2018 }],
  ['Amazing Spider-Man v5 001 (2018).cbz', { series: 'Amazing Spider-Man', issue: '1', volume: 5, year: 2018 }],
  ['Saga #54 (2018).cbz', { series: 'Saga', issue: '54', year: 2018 }],
  ['Batman - The Long Halloween 01 (of 13) (1996).cbr', { series: 'Batman - The Long Halloween', issue: '1', count: 13, year: 1996 }],
  ['X-Men_015_(1992).cbz', { series: 'X-Men', issue: '15', year: 1992 }],
  ['Invincible 100 (2013) (2 covers) (digital).cbr', { series: 'Invincible', issue: '100', year: 2013 }],
  ['The Walking Dead 193 (2019).cbz', { series: 'The Walking Dead', issue: '193', year: 2019 }],
  ['Batman 050 - The Wedding (2018).cbr', { series: 'Batman', issue: '50', title: 'The Wedding', year: 2018 }],
  ['Saga Vol. 01 (2012).cbz', { series: 'Saga', issue: null, volume: 1, year: 2012 }],
  ['Batman 0.5 (2012).cbz', { series: 'Batman', issue: '0.5' }],
  ['Spawn 300 (2019) (Digital-Empire).cbr', { series: 'Spawn', issue: '300', year: 2019 }],
  ['2000AD 2201.cbz', { series: '2000AD', issue: '2201' }],
  ['Hellboy Annual 2017.cbz', { series: 'Hellboy Annual', issue: null, year: 2017 }],
  ['Uncanny X-Men 141 [1981] [c2c].cbz', { series: 'Uncanny X-Men', issue: '141', year: 1981 }],
  ['Watchmen 3 of 12.cbr', { series: 'Watchmen', issue: '3', count: 12 }],
  ['Doom Patrol 1AU (2013).cbz', { series: 'Doom Patrol', issue: '1AU' }],
  ['Fantastic Four 2018 v6 #1.cbz', { series: 'Fantastic Four 2018', issue: '1', volume: 6 }],
];

for (const [name, expected] of cases) {
  test(`parse: ${name}`, () => {
    const r = parseFilename(name);
    for (const [k, v] of Object.entries(expected)) assert.equal(r[k], v, `${k} for ${name}: ${JSON.stringify(r)}`);
  });
}

test('falls back to parent folder for series', () => {
  const r = parseFilename('/comics/Sandman (1989)/001.cbz');
  assert.equal(r.series, 'Sandman');
  assert.equal(r.year, 1989);
});

test('normalizeIssue & sort key', () => {
  assert.equal(normalizeIssue('001'), '1');
  assert.equal(normalizeIssue('01.50'), '1.5');
  assert.equal(normalizeIssue('½'), '0.5');
  assert.equal(normalizeIssue('-1'), '-1');
  assert.ok(issueSortKey('1AU') > issueSortKey('1'));
  assert.ok(issueSortKey('1AU') < issueSortKey('2'));
  assert.equal(issueSortKey('-1'), -1);
});
