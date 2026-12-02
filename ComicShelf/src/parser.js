'use strict';
/**
 * Filename parser for comic book files.
 *
 * Turns names like
 *   "Amazing Spider-Man v5 001 (2018) (Digital) (Zone-Empire).cbr"
 *   "Batman - The Long Halloween 01 (of 13) (1996).cbz"
 *   "Saga #54 (2018).cbz"
 *   "X-Men_015_(1992).cbz"
 * into { series, issue, volume, year, count, title, tags }.
 */

const path = require('path');

const ISSUE_TOKEN = String.raw`-?\d+(?:\.\d+)?(?:[a-z]{1,3}|\.[a-z]{1,3})?|½|∞`;

function cleanSpaces(s) {
  return s.replace(/\s+/g, ' ').trim();
}

function stripDecorations(s) {
  return cleanSpaces(s.replace(/^[\s\-–—:#,.]+|[\s\-–—:#,.]+$/g, ''));
}

/** Normalise an issue string: "001" -> "1", "01.5" -> "1.5", "1AU" -> "1AU". */
function normalizeIssue(raw) {
  if (raw == null) return null;
  let s = String(raw).trim();
  if (!s) return null;
  if (s === '½') return '0.5';
  const m = s.match(/^(-?)(\d+)(.*)$/);
  if (!m) return s;
  const num = String(parseInt(m[2], 10));
  let rest = m[3];
  if (/^\.\d+$/.test(rest)) {
    rest = rest.replace(/0+$/, '');
    if (rest === '.') rest = '';
  }
  return `${m[1]}${num}${rest.toUpperCase()}`;
}

/** Numeric sort key for an issue number ("1AU" -> 1.0001, "-1" -> -1). */
function issueSortKey(issue) {
  if (issue == null || issue === '') return null;
  const m = String(issue).match(/^(-?\d+(?:\.\d+)?)(.*)$/);
  if (!m) return null;
  let n = parseFloat(m[1]);
  if (m[2]) n += 0.0001; // variants sort right after the base issue
  return n;
}

function parseFilename(filePath) {
  const base = path.basename(filePath).replace(/\.(cbr|cbz|cb7|cbt|zip|rar|7z|pdf)$/i, '');
  const result = {
    series: null,
    issue: null,
    volume: null,
    year: null,
    count: null,
    title: null,
    tags: [],
  };

  let s = base.replace(/_/g, ' ');
  // "+" sometimes stands in for spaces in scene names
  if (!/\s/.test(s) && /\+/.test(s)) s = s.replace(/\+/g, ' ');
  s = cleanSpaces(s);

  // Pull out bracketed groups: (2018) (of 13) (Digital) [Zone-Empire] {c2c}
  s = s.replace(/[([{]([^)\]}]*)[)\]}]/g, (_, inner) => {
    const v = inner.trim();
    let m;
    if ((m = v.match(/^(?:c\.?\s*)?((?:19|20)\d{2})(?:[-–]\d{2,4})?$/i))) {
      if (!result.year) result.year = parseInt(m[1], 10);
    } else if ((m = v.match(/^of\s+(\d+)$/i))) {
      result.count = parseInt(m[1], 10);
    } else if ((m = v.match(/^(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+)((?:19|20)\d{2})$/i))) {
      if (!result.year) result.year = parseInt(m[1], 10);
    } else if (v) {
      result.tags.push(v);
    }
    return ' ';
  });
  s = cleanSpaces(s);

  // Bare "of N" after an issue number: "Batman 3 of 6"
  s = s.replace(/\s+of\s+(\d+)\b/i, (_, n) => {
    result.count = parseInt(n, 10);
    return ' ';
  });
  s = cleanSpaces(s);

  // Volume markers: v2, v02, Vol. 2, Volume 2, TPB vol 1
  const volRe = /\b(?:v|vol\.?|volume)\s*(\d+)\b/i;
  const vm = s.match(volRe);
  let volIndex = -1;
  if (vm) {
    result.volume = parseInt(vm[1], 10);
    volIndex = vm.index;
    s = cleanSpaces(s.slice(0, vm.index) + ' \u0000 ' + s.slice(vm.index + vm[0].length));
  }

  // Explicit "#N" always wins.
  let issueMatch = s.match(new RegExp(String.raw`#\s*(${ISSUE_TOKEN})(?=\s|$|[-–—:])`, 'i'));
  if (!issueMatch) {
    // Otherwise the first number that is preceded by text and followed by end-of-string,
    // " - title", or the volume placeholder.
    const re = new RegExp(String.raw`(?:^|\s)(${ISSUE_TOKEN})(?=\s*$|\s+[-–—:]\s|\s+\u0000|\s+(?:${ISSUE_TOKEN})\s*$)`, 'gi');
    let m;
    const candidates = [];
    while ((m = re.exec(s))) {
      const before = s.slice(0, m.index).replace(/\u0000/g, '').trim();
      candidates.push({ m, before });
    }
    // Need some series text before the issue number.
    const usable = candidates.filter((c) => c.before.length > 0);
    if (usable.length) {
      // If series looks like "2000AD 2201" both are fine; prefer the last number that is at end
      // unless an earlier one is followed by " - title".
      const withTitle = usable.find((c) => /^\s*[-–—:]\s/.test(s.slice(c.m.index + c.m[0].length)));
      const chosen = withTitle || usable[usable.length - 1];
      issueMatch = chosen.m;
      // Adjust index to point at the number itself (skip leading space)
      issueMatch = Object.assign([chosen.m[0].trim(), chosen.m[1]], {
        index: chosen.m.index + (chosen.m[0].length - chosen.m[0].trimStart().length),
      });
    }
  }

  if (issueMatch) {
    const rawIssue = issueMatch[1];
    // Don't treat a 4-digit year-looking token as an issue when we have nothing else and no year
    const looksLikeYear = /^(19|20)\d{2}$/.test(rawIssue);
    const before = s.slice(0, issueMatch.index).replace(/\u0000/g, ' ');
    const after = s.slice(issueMatch.index + issueMatch[0].length).replace(/\u0000/g, ' ');
    if (looksLikeYear && !result.year && !/#/.test(issueMatch[0]) && cleanSpaces(after) === '') {
      result.year = parseInt(rawIssue, 10);
      result.series = stripDecorations(before);
    } else {
      result.issue = normalizeIssue(rawIssue);
      result.series = stripDecorations(before);
      const t = stripDecorations(after.replace(/^\s*[-–—:]\s*/, ''));
      if (t && !/^\d+$/.test(t)) result.title = t;
    }
  } else if (new RegExp(String.raw`^#?\s*(${ISSUE_TOKEN})$`, 'i').test(s.trim())) {
    // Filename is just an issue number ("001.cbz"); series comes from the folder below.
    result.issue = normalizeIssue(s.trim().replace(/^#\s*/, ''));
  } else {
    const parts = s.split('\u0000');
    result.series = stripDecorations(parts[0] || '');
    if (parts[1]) {
      const t = stripDecorations(parts[1].replace(/^\s*[-–—:]\s*/, ''));
      if (t) result.title = t;
    }
  }

  if (!result.series) {
    // Fall back to the parent folder name
    const parent = path.basename(path.dirname(filePath));
    if (parent && parent !== '.' && parent !== path.sep) {
      const p = parseFilename(parent + '.cbz');
      result.series = p.series;
      if (!result.year) result.year = p.year;
    }
  }
  if (result.series) {
    result.series = result.series.replace(/\s+(?:TPB|HC|OGN|GN)$/i, '').trim() || result.series;
  }

  // Scan-group tags are noise for matching but keep them for display
  void volIndex;
  return result;
}

module.exports = { parseFilename, normalizeIssue, issueSortKey };
