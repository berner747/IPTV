'use strict';
/**
 * Identifies a comic on ComicVine from filename / ComicInfo hints (and optionally its cover).
 *
 * Strategy:
 *  1. A ComicVine issue id embedded in ComicInfo.xml is trusted directly.
 *  2. Otherwise search for candidate volumes (search endpoint + name filter), pre-rank them by name
 *     similarity and date plausibility, then ask for issue #N across the best volumes in ONE request.
 *  3. Score each (volume, issue) candidate on title similarity, year, publisher and issue-count
 *     plausibility, and on perceptual cover similarity when available.
 *  4. Auto-accept only when the best candidate is confident AND clearly ahead of the runner-up;
 *     otherwise keep the ranked candidates for the user to review.
 */

const imaging = require('./imaging');

function normalizeName(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/^the\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/** Title similarity in [0,1]. */
function nameSimilarity(a, b) {
  const x = normalizeName(a);
  const y = normalizeName(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const ratio = 1 - levenshtein(x, y) / Math.max(x.length, y.length);
  const tx = new Set(x.split(' '));
  const ty = new Set(y.split(' '));
  const inter = [...tx].filter((t) => ty.has(t)).length;
  const jaccard = inter / new Set([...tx, ...ty]).size;
  return Math.max(0, Math.min(0.97, 0.5 * ratio + 0.5 * jaccard));
}

function yearOf(date) {
  const m = date && String(date).match(/^(\d{4})/);
  return m ? parseInt(m[1], 10) : null;
}

function numericIssue(issue) {
  const m = issue != null && String(issue).match(/^-?\d+(\.\d+)?/);
  return m ? parseFloat(m[0]) : null;
}

/** Normalise an issue number for ComicVine's issue_number filter. */
function cvIssueNumber(issue) {
  if (issue == null) return null;
  return String(issue).replace(/^0+(?=\d)/, '');
}

function scoreVolume(vol, hints) {
  let s = nameSimilarity(hints.series, vol.name);
  const year = hints.volumeYear || hints.year;
  if (year && vol.startYear) {
    if (vol.startYear > year + 1) s -= 0.4; // volume started after the comic was published
    else if (hints.volumeYear && vol.startYear === hints.volumeYear) s += 0.1;
    else if (year - vol.startYear <= 15) s += 0.03;
  }
  const n = numericIssue(hints.issue);
  if (n != null && vol.countOfIssues != null && n > vol.countOfIssues + 2) s -= 0.15;
  if (hints.publisher && vol.publisher && normalizeName(hints.publisher) === normalizeName(vol.publisher)) s += 0.05;
  return s;
}

function scoreCandidate(cand, vol, hints) {
  const parts = {};
  parts.name = nameSimilarity(hints.series, vol ? vol.name : cand.volumeName);

  const issueYear = yearOf(cand.coverDate) || yearOf(cand.storeDate);
  if (hints.year && issueYear) {
    const d = Math.abs(issueYear - hints.year);
    parts.year = d === 0 ? 1 : d === 1 ? 0.75 : d === 2 ? 0.3 : 0;
  } else if (hints.year && vol && vol.startYear) {
    parts.year = vol.startYear <= hints.year ? 0.5 : 0;
  } else {
    parts.year = 0.5; // unknown: neutral
  }
  if (hints.volumeYear && vol && vol.startYear) {
    parts.year = Math.min(1, parts.year * 0.6 + (vol.startYear === hints.volumeYear ? 0.4 : 0));
  }

  parts.publisher = hints.publisher && vol && vol.publisher
    ? (normalizeName(hints.publisher) === normalizeName(vol.publisher) ? 1 : 0)
    : 0.5;

  // One-shots / TPBs without an issue number fit single-issue volumes best
  parts.shape = 0.5;
  if (vol && vol.countOfIssues != null) {
    if (hints.issue == null) parts.shape = vol.countOfIssues <= 1 ? 1 : 0.2;
    else if (hints.count && vol.countOfIssues === hints.count) parts.shape = 1;
    else parts.shape = 0.6;
  }

  let score = 0.55 * parts.name + 0.25 * parts.year + 0.08 * parts.publisher + 0.12 * parts.shape;

  if (cand.coverSimilarity != null) {
    parts.cover = cand.coverSimilarity;
    // Cover art is a strong signal both ways
    score = 0.65 * score + 0.35 * parts.cover;
    if (parts.cover >= 0.9 && parts.name >= 0.6) score = Math.max(score, 0.9);
  }
  return { score: Math.max(0, Math.min(1, score)), parts };
}

class Matcher {
  /**
   * @param {object} opts
   * @param {import('./comicvine').ComicVine} opts.cv
   * @param {Function} [opts.fetchImage] async (url) => Buffer, for cover comparison
   */
  constructor({ cv, fetchImage }) {
    this.cv = cv;
    this.fetchImage = fetchImage || defaultFetchImage;
  }

  /**
   * @param {object} hints { series, issue, year, volumeYear, publisher, count, cvIssueId }
   * @param {object} [opts] { coverBuffer, autoAcceptThreshold, query }
   * @returns {Promise<{ status, best, candidates }>}
   */
  async identify(hints, opts = {}) {
    const threshold = opts.autoAcceptThreshold ?? 0.75;

    if (hints.cvIssueId && !opts.query) {
      try {
        const issue = await this.cv.issue(hints.cvIssueId);
        return { status: 'identified', confidence: 1, best: { ...issue, score: 1 }, candidates: [] };
      } catch (e) {
        if (e.code !== 'NOT_FOUND') throw e;
      }
    }

    const series = opts.query || hints.series;
    if (!series) return { status: 'failed', reason: 'No series name to search for', candidates: [] };
    const h = { ...hints, series };

    // 1. Candidate volumes
    const volumes = new Map();
    const add = (list) => list.forEach((v) => v && !volumes.has(v.id) && volumes.set(v.id, v));
    add(await this.cv.searchVolumes(series));
    const rankedNow = [...volumes.values()].map((v) => ({ v, s: scoreVolume(v, h) })).sort((a, b) => b.s - a.s);
    if (!rankedNow.length || rankedNow[0].s < 0.85) {
      try {
        add(await this.cv.volumesByName(series));
      } catch (e) {
        if (e.code === 'BAD_KEY' || e.code === 'NO_KEY') throw e;
      }
    }
    const ranked = [...volumes.values()]
      .map((v) => ({ v, s: scoreVolume(v, h) }))
      .filter((x) => x.s > 0.3)
      .sort((a, b) => b.s - a.s)
      .slice(0, 12);
    if (!ranked.length) return { status: 'failed', reason: `No ComicVine series found for "${series}"`, candidates: [] };

    // 2. Issues across the best volumes (single request)
    const issueNo = h.issue != null ? cvIssueNumber(h.issue) : '1';
    let issues = await this.cv.issuesInVolumes(ranked.map((x) => x.v.id), issueNo);
    if (!issues.length && h.issue != null && /[a-z]/i.test(h.issue)) {
      // "1AU" etc. - fall back to the numeric part
      issues = await this.cv.issuesInVolumes(ranked.map((x) => x.v.id), String(numericIssue(h.issue)));
    }
    if (!issues.length) {
      return {
        status: 'needs_review',
        reason: `Found series but not issue #${issueNo}`,
        candidates: ranked.slice(0, 8).map(({ v, s }) => ({ type: 'volume', volume: v, score: s })),
      };
    }

    // 3. Score
    const volById = new Map(ranked.map((x) => [x.v.id, x.v]));
    let candidates = issues.map((i) => {
      const vol = volById.get(i.volumeId);
      const { score, parts } = scoreCandidate(i, vol, h);
      return { ...i, volume: vol || null, score, parts };
    }).sort((a, b) => b.score - a.score);

    // 4. Cover comparison for close calls
    const needsCover = candidates.length > 1 && candidates[0].score - candidates[1].score < 0.15;
    if (opts.coverBuffer && imaging.available() && (needsCover || candidates[0].score < threshold)) {
      const local = await imaging.dHash(opts.coverBuffer);
      if (local) {
        await Promise.all(candidates.slice(0, 6).map(async (c) => {
          const url = c.image && (c.image.thumb || c.image.medium);
          if (!url) return;
          try {
            const remote = await imaging.dHash(await this.fetchImage(url));
            c.coverSimilarity = imaging.coverSimilarity(local, remote);
          } catch { /* ignore image fetch errors */ }
        }));
        candidates = candidates.map((c) => {
          const { score, parts } = scoreCandidate(c, c.volume, h);
          return { ...c, score, parts };
        }).sort((a, b) => b.score - a.score);
      }
    }

    candidates = candidates.slice(0, 10);
    const best = candidates[0];
    const second = candidates[1];
    const margin = second ? best.score - second.score : 1;
    const confident = best.score >= threshold && (margin >= 0.08 || (best.parts.cover ?? 0) >= 0.9);
    return {
      status: confident ? 'identified' : 'needs_review',
      confidence: best.score,
      best,
      candidates,
    };
  }
}

async function defaultFetchImage(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'ComicShelf/1.0' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

module.exports = { Matcher, nameSimilarity, normalizeName, scoreCandidate, scoreVolume, cvIssueNumber };
