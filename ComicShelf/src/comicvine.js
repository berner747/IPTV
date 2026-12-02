'use strict';
/**
 * ComicVine API client.
 *
 * ComicVine allows ~200 requests per resource per hour and has "velocity detection" that blocks
 * clients making bursts of requests. We therefore:
 *   - serialise requests and keep at least `minInterval` ms between them,
 *   - cache every response in SQLite (search: 1 day, everything else: 30 days),
 *   - back off and retry on rate-limit responses (HTTP 420/429 or status_code 107).
 */

const BASE = 'https://comicvine.gamespot.com/api';
const DAY = 24 * 3600 * 1000;

const ISSUE_LIST_FIELDS = 'id,name,issue_number,volume,cover_date,store_date,image,site_detail_url';
const VOLUME_FIELDS = 'id,name,start_year,publisher,count_of_issues,image,site_detail_url,deck';
const ISSUE_DETAIL_FIELDS = [
  'id', 'name', 'issue_number', 'volume', 'cover_date', 'store_date', 'image', 'site_detail_url',
  'description', 'deck', 'person_credits', 'character_credits', 'team_credits', 'location_credits',
  'story_arc_credits', 'concept_credits',
].join(',');

class ComicVineError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

class ComicVine {
  /**
   * @param {object} opts
   * @param {() => string} opts.getApiKey
   * @param {object} [opts.db]          db wrapper (for response caching)
   * @param {Function} [opts.fetch]     injectable for tests
   * @param {number} [opts.minInterval] ms between requests
   */
  constructor({ getApiKey, db, fetch: fetchImpl, minInterval = 1100, userAgent = 'ComicShelf/1.0 (personal comic library)' }) {
    this.getApiKey = getApiKey;
    this.db = db;
    this.fetch = fetchImpl || globalThis.fetch;
    this.minInterval = minInterval;
    this.userAgent = userAgent;
    this.queue = Promise.resolve();
    this.lastRequest = 0;
    this.requestCount = 0;
  }

  get configured() {
    return Boolean(this.getApiKey());
  }

  /** Low-level GET with caching + throttling. `resource` is e.g. "search/" or "issue/4000-123/". */
  async get(resource, params = {}, { ttl = 30 * DAY, force = false } = {}) {
    const apiKey = this.getApiKey();
    if (!apiKey) throw new ComicVineError('No ComicVine API key configured (Settings → ComicVine).', 'NO_KEY');

    const qs = new URLSearchParams({ format: 'json', ...params });
    qs.sort();
    const cacheKey = `${resource}?${qs}`;

    if (this.db && !force) {
      const hit = this.db.get('SELECT body, fetched_at FROM cv_cache WHERE key = ?', [cacheKey]);
      if (hit && Date.now() - hit.fetched_at < ttl) return JSON.parse(hit.body);
    }

    const body = await this.enqueue(() => this.request(resource, qs, apiKey));
    if (this.db) {
      this.db.run('INSERT OR REPLACE INTO cv_cache (key, body, fetched_at) VALUES (?, ?, ?)', [
        cacheKey, JSON.stringify(body), Date.now(),
      ]);
    }
    return body;
  }

  enqueue(fn) {
    const run = this.queue.then(async () => {
      const wait = this.lastRequest + this.minInterval - Date.now();
      if (wait > 0) await sleep(wait);
      try {
        return await fn();
      } finally {
        this.lastRequest = Date.now();
      }
    });
    this.queue = run.catch(() => {});
    return run;
  }

  async request(resource, qs, apiKey, attempt = 0) {
    const url = `${BASE}/${resource}?${qs}&api_key=${encodeURIComponent(apiKey)}`;
    this.requestCount++;
    let res;
    try {
      res = await this.fetch(url, { headers: { 'User-Agent': this.userAgent, Accept: 'application/json' } });
    } catch (e) {
      if (attempt < 2) {
        await sleep(2000 * (attempt + 1));
        return this.request(resource, qs, apiKey, attempt + 1);
      }
      throw new ComicVineError(`Could not reach ComicVine: ${e.message}`, 'NETWORK');
    }

    if (res.status === 401) throw new ComicVineError('ComicVine rejected the API key.', 'BAD_KEY');
    if (res.status === 420 || res.status === 429) {
      if (attempt < 3) {
        await sleep(15000 * (attempt + 1));
        return this.request(resource, qs, apiKey, attempt + 1);
      }
      throw new ComicVineError('ComicVine rate limit reached. Try again in a while.', 'RATE_LIMIT');
    }
    if (!res.ok) throw new ComicVineError(`ComicVine returned HTTP ${res.status}`, 'HTTP');

    const body = await res.json();
    switch (body.status_code) {
      case 1:
        return body;
      case 100:
        throw new ComicVineError('ComicVine rejected the API key.', 'BAD_KEY');
      case 101:
        throw new ComicVineError('ComicVine: object not found.', 'NOT_FOUND');
      case 107:
        if (attempt < 3) {
          await sleep(15000 * (attempt + 1));
          return this.request(resource, qs, apiKey, attempt + 1);
        }
        throw new ComicVineError('ComicVine rate limit reached. Try again in a while.', 'RATE_LIMIT');
      default:
        throw new ComicVineError(`ComicVine error: ${body.error || body.status_code}`, 'API');
    }
  }

  // ---------------------------------------------------------------- endpoints

  async searchVolumes(query, limit = 20) {
    const body = await this.get('search/', {
      query, resources: 'volume', field_list: VOLUME_FIELDS, limit: String(limit),
    }, { ttl: DAY });
    return (body.results || []).map(normalizeVolume);
  }

  /** Volume name filter, which handles exact-ish titles better than the fuzzy search endpoint. */
  async volumesByName(name, limit = 50) {
    const body = await this.get('volumes/', {
      filter: `name:${name.replace(/[,|:]/g, ' ')}`, field_list: VOLUME_FIELDS, limit: String(limit),
    }, { ttl: DAY });
    return (body.results || []).map(normalizeVolume);
  }

  async volume(id) {
    const body = await this.get(`volume/4050-${id}/`, { field_list: `${VOLUME_FIELDS},description` });
    return normalizeVolume(body.results);
  }

  /** Issues with a given number across several volumes, in one request. */
  async issuesInVolumes(volumeIds, issueNumber) {
    if (!volumeIds.length) return [];
    const filters = [`volume:${volumeIds.join('|')}`];
    if (issueNumber != null) filters.push(`issue_number:${issueNumber}`);
    const body = await this.get('issues/', {
      filter: filters.join(','), field_list: ISSUE_LIST_FIELDS, limit: '100',
    });
    return (body.results || []).map(normalizeIssueSummary);
  }

  async issue(id) {
    const body = await this.get(`issue/4000-${id}/`, { field_list: ISSUE_DETAIL_FIELDS });
    return normalizeIssueDetail(body.results);
  }
}

// ---------------------------------------------------------------- normalisation

function stripHtml(html) {
  if (!html) return null;
  return String(html)
    .replace(/<(br|\/p|\/h\d|\/li)\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim() || null;
}

function img(image) {
  if (!image) return {};
  return {
    thumb: image.thumb_url || image.small_url || null,
    medium: image.medium_url || image.super_url || null,
    large: image.super_url || image.original_url || image.medium_url || null,
  };
}

function normalizeVolume(v) {
  if (!v) return null;
  return {
    id: v.id,
    name: v.name,
    startYear: v.start_year ? parseInt(v.start_year, 10) || null : null,
    publisher: v.publisher ? v.publisher.name : null,
    countOfIssues: v.count_of_issues ?? null,
    image: img(v.image),
    url: v.site_detail_url || null,
    deck: v.deck || null,
    description: stripHtml(v.description),
  };
}

function normalizeIssueSummary(i) {
  return {
    id: i.id,
    name: i.name || null,
    issueNumber: i.issue_number != null ? String(i.issue_number) : null,
    volumeId: i.volume ? i.volume.id : null,
    volumeName: i.volume ? i.volume.name : null,
    coverDate: i.cover_date || null,
    storeDate: i.store_date || null,
    image: img(i.image),
    url: i.site_detail_url || null,
  };
}

const ROLE_MAP = {
  writer: 'writer', plotter: 'writer', scripter: 'writer', story: 'writer',
  penciler: 'penciller', penciller: 'penciller', artist: 'penciller', breakdowns: 'penciller',
  inker: 'inker', finishes: 'inker', embellisher: 'inker',
  colorist: 'colorist', colourist: 'colorist', colors: 'colorist',
  letterer: 'letterer', letters: 'letterer',
  cover: 'cover', 'cover artist': 'cover',
  editor: 'editor', 'editor in chief': 'editor', 'assistant editor': 'editor', 'associate editor': 'editor',
};

function normalizeIssueDetail(i) {
  const base = normalizeIssueSummary(i);
  const credits = [];
  const seen = new Set();
  for (const p of i.person_credits || []) {
    for (const r of String(p.role || 'other').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean)) {
      const role = ROLE_MAP[r] || 'other';
      const key = `${p.name}|${role}`;
      if (seen.has(key)) continue;
      seen.add(key);
      credits.push({ name: p.name, role, cvId: p.id });
    }
  }
  const tags = [];
  const add = (list, kind) => {
    for (const t of list || []) tags.push({ name: t.name, kind, cvId: t.id });
  };
  add(i.character_credits, 'character');
  add(i.team_credits, 'team');
  add(i.location_credits, 'location');
  add(i.story_arc_credits, 'story_arc');
  add(i.concept_credits, 'concept');
  return {
    ...base,
    summary: stripHtml(i.description) || i.deck || null,
    credits,
    tags,
  };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

module.exports = { ComicVine, ComicVineError, stripHtml, normalizeVolume, normalizeIssueDetail };
