'use strict';
/**
 * The library: importing files, expanding batch archives, identifying comics on ComicVine,
 * keeping files organised on disk, and querying the catalogue.
 */

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const yazl = require('yazl');

const archive = require('./archive');
const imaging = require('./imaging');
const { parseFilename, issueSortKey, normalizeIssue } = require('./parser');
const { ComicVine } = require('./comicvine');
const { Matcher } = require('./matcher');
const { Jobs } = require('./jobs');
const { Settings } = require('./settings');
const db = require('./db');

const COMIC_FILE = /\.(cbr|cbz|zip|rar)$/i;
const SERIES_KEY = `CASE WHEN c.cv_volume_id IS NOT NULL THEN 'cv:' || c.cv_volume_id
  ELSE 'n:' || lower(coalesce(c.series, '')) || '|' || coalesce(c.volume_year, '') END`;

class Library {
  /**
   * @param {object} opts
   * @param {string} opts.dataDir
   * @param {Function} [opts.fetch]       injectable fetch for ComicVine (tests)
   * @param {Function} [opts.fetchImage]  injectable cover fetcher (tests)
   * @param {number} [opts.cvMinInterval]
   */
  constructor({ dataDir, fetch, fetchImage, cvMinInterval }) {
    this.dataDir = dataDir;
    fs.mkdirSync(dataDir, { recursive: true });
    this.coversDir = path.join(dataDir, 'covers');
    this.cacheDir = path.join(dataDir, 'cache');
    this.incomingDir = path.join(dataDir, 'incoming');
    for (const d of [this.coversDir, this.cacheDir, this.incomingDir]) fs.mkdirSync(d, { recursive: true });

    this.db = db.open(path.join(dataDir, 'library.db'));
    this.settings = new Settings(this.db, dataDir);
    this.cv = new ComicVine({
      getApiKey: () => this.settings.get('comicvine_api_key'),
      db: this.db,
      fetch,
      minInterval: cvMinInterval,
    });
    this.matcher = new Matcher({ cv: this.cv, fetchImage });
    this.jobs = new Jobs();
    this.pageLists = new Map(); // id -> { mtime, format, pages }
    this.rarCache = new Map(); // id -> Promise<dir>
  }

  get libraryDir() {
    return path.resolve(this.settings.get('library_dir'));
  }

  close() {
    this.db.close();
  }

  // ================================================================ import

  /** Recursively collect comic files under a path (or the file itself). */
  async collectFiles(p) {
    const st = await fsp.stat(p);
    if (st.isFile()) return COMIC_FILE.test(p) ? [p] : [];
    const out = [];
    const walk = async (dir) => {
      let entries;
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (e.name.startsWith('.')) continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) await walk(full);
        else if (e.isFile() && COMIC_FILE.test(e.name)) out.push(full);
      }
    };
    await walk(p);
    return out.sort(archive.naturalCompare);
  }

  /** Start a background import job for a folder or file. */
  async startImport(p, { mode } = {}) {
    const resolved = path.resolve(p.replace(/^~(?=$|[\\/])/, require('os').homedir()));
    if (!fs.existsSync(resolved)) throw httpError(400, `Path not found: ${resolved}`);
    const files = await this.collectFiles(resolved);
    mode = mode || this.settings.get('import_mode');
    const job = this.jobs.start('import', `Importing ${files.length} file${files.length === 1 ? '' : 's'}`,
      files.map((f) => ({ file: f, mode, label: path.basename(f) })),
      (item, j) => this.importFile(item.file, item.mode, j, { identify: false }));
    this.identifyWhenDone(job);
    return job;
  }

  /** After an import job finishes, identify everything it added in one background job. */
  identifyWhenDone(job) {
    job.promise.then(() => {
      const ids = job.results.flat().filter(Boolean);
      job.added = ids.length;
      if (ids.length && this.settings.bool('auto_identify') && this.cv.configured) this.queueIdentify(ids);
    }).catch(() => {});
  }

  /** Start an import job for already-uploaded temp files (always moved into the library). */
  startUploadImport(files) {
    const job = this.jobs.start('import', `Importing ${files.length} upload${files.length === 1 ? '' : 's'}`,
      files.map((f) => ({ file: f.path, name: f.name, mode: 'move', label: f.name })),
      async (item, j) => {
        // Restore the original filename so the parser sees it
        const named = path.join(path.dirname(item.file), safeName(item.name));
        await fsp.rename(item.file, named);
        return this.importFile(named, 'move', j, { identify: false });
      });
    this.identifyWhenDone(job);
    return job;
  }

  /**
   * Import one file. Handles single comics, batch archives (ZIP/RAR of comic files) and archives of
   * loose issue folders. Returns an array of created comic ids.
   */
  async importFile(file, mode = 'copy', job = null, { identify = true } = {}) {
    const info = await archive.inspect(file);

    if (info.kind === 'batch' || info.kind === 'folders') {
      const ids = await this.expandBatch(file, info, job);
      if (identify && ids.length && this.settings.bool('auto_identify') && this.cv.configured) this.queueIdentify(ids);
      if (mode === 'move') await fsp.rm(file, { force: true });
      return ids;
    }
    if (info.kind === 'empty') throw new Error('Archive contains no images');
    if (info.kind === 'unsupported') throw new Error(`Unsupported file format (${info.format})`);

    const st = await fsp.stat(file);
    const fingerprint = await fingerprintFile(file, st.size);
    const existing = this.db.get('SELECT id, path FROM comics WHERE path = ? OR fingerprint = ?', [path.resolve(file), fingerprint]);
    if (existing) {
      if (job) job.skipped = (job.skipped || 0) + 1;
      if (mode === 'move' && path.resolve(file) !== existing.path && file.startsWith(this.incomingDir)) {
        await fsp.rm(file, { force: true });
      }
      return [];
    }

    // Metadata: filename first, ComicInfo.xml overrides
    const parsed = parseFilename(file);
    let ci = null;
    const wanted = [info.pages[0]];
    if (info.comicInfoName) wanted.push(info.comicInfoName);
    const entries = await archive.readEntries(file, wanted, info.format);
    if (info.comicInfoName && entries[info.comicInfoName]) ci = archive.parseComicInfo(entries[info.comicInfoName]);
    const coverBuf = entries[info.pages[0]];

    const meta = {
      series: (ci && ci.series) || parsed.series,
      issue: normalizeIssue((ci && ci.issue) || parsed.issue),
      volume: parsed.volume,
      volumeYear: (ci && ci.volumeYear) || null,
      year: (ci && ci.year) || parsed.year,
      title: (ci && ci.title) || parsed.title,
      publisher: ci && ci.publisher,
      count: (ci && ci.count) || parsed.count,
    };

    // Place the file
    let dest = path.resolve(file);
    if (mode === 'copy' || mode === 'move') {
      const ext = info.format === 'rar' ? '.cbr' : '.cbz'; // fix misnamed extensions
      const rel = this.renderTemplate({ ...meta, ext });
      dest = await uniquePath(path.join(this.libraryDir, rel));
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      if (mode === 'move') await moveFile(file, dest);
      else await fsp.copyFile(file, dest);
    }

    const now = Date.now();
    const res = this.db.run(`INSERT INTO comics (
        path, file_name, file_size, file_mtime, fingerprint, format, page_count, added_at, updated_at,
        series, issue_number, issue_sort, volume_number, volume_year, title, publisher, imprint, cover_date, year,
        summary, age_rating, issue_count, manga, cv_issue_id, metadata_source)
      VALUES (:path, :file_name, :file_size, :file_mtime, :fingerprint, :format, :page_count, :now, :now,
        :series, :issue, :issue_sort, :volume, :volume_year, :title, :publisher, :imprint, :cover_date, :year,
        :summary, :age_rating, :count, :manga, :cv_issue_id, :source)`, {
      path: dest, file_name: path.basename(dest), file_size: st.size, file_mtime: Math.round(st.mtimeMs),
      fingerprint, format: info.format, page_count: info.pages.length, now,
      series: meta.series, issue: meta.issue, issue_sort: issueSortKey(meta.issue), volume: meta.volume,
      volume_year: meta.volumeYear, title: meta.title, publisher: meta.publisher, imprint: ci && ci.imprint,
      cover_date: ci && ci.coverDate, year: meta.year, summary: ci && ci.summary, age_rating: ci && ci.ageRating,
      count: meta.count, manga: ci ? ci.manga : false, cv_issue_id: ci && ci.cvIssueId,
      source: ci ? 'comicinfo' : 'filename',
    });
    const id = Number(res.lastInsertRowid);
    if (ci) this.replaceCreditsAndTags(id, ci.credits, ci.tags);
    if (coverBuf) await this.saveCover(id, coverBuf, info.pages[0]);

    if (identify && this.settings.bool('auto_identify') && this.cv.configured) this.queueIdentify([id]);
    return [id];
  }

  /** Expand a batch archive into individual comics inside the library, then import each. */
  async expandBatch(file, info, job) {
    const work = path.join(this.incomingDir, `batch-${crypto.randomUUID()}`);
    await fsp.mkdir(work, { recursive: true });
    try {
      const ids = [];
      if (info.kind === 'batch') {
        await archive.extractTo(file, work, info.innerComics, info.format);
        for (const name of info.innerComics) {
          const inner = path.join(work, name);
          if (!fs.existsSync(inner)) continue;
          try {
            ids.push(...(await this.importFile(inner, 'move', job, { identify: false })));
          } catch (e) {
            if (job && job.errors.length < 200) job.errors.push({ item: `${path.basename(file)} → ${name}`, error: e.message });
          }
        }
      } else {
        // Loose folders of images: repack each folder as its own CBZ
        await archive.extractTo(file, work, null, info.format);
        for (const [dir, pages] of Object.entries(info.folders)) {
          const cbz = path.join(work, `${safeName(path.posix.basename(dir))}.cbz`);
          await writeCbz(cbz, pages.map((p) => ({ src: path.join(work, p), name: path.posix.basename(p) })));
          ids.push(...(await this.importFile(cbz, 'move', job, { identify: false })));
        }
      }
      return ids;
    } finally {
      await fsp.rm(work, { recursive: true, force: true });
    }
  }

  async saveCover(id, buffer, name) {
    const ext = path.extname(name).slice(1).toLowerCase() || 'jpg';
    const thumb = await imaging.makeThumbnail(buffer, ext);
    const file = `${id}.${thumb.ext}`;
    await fsp.writeFile(path.join(this.coversDir, file), thumb.buffer);
    this.db.run('UPDATE comics SET cover_file = ? WHERE id = ?', [file, id]);
  }

  replaceCreditsAndTags(id, credits = [], tags = []) {
    this.db.transaction(() => {
      this.db.run('DELETE FROM credits WHERE comic_id = ?', [id]);
      this.db.run('DELETE FROM tags WHERE comic_id = ?', [id]);
      for (const c of credits) {
        this.db.run('INSERT OR IGNORE INTO credits (comic_id, name, role, cv_id) VALUES (?, ?, ?, ?)', [id, c.name, c.role, c.cvId]);
      }
      for (const t of tags) {
        this.db.run('INSERT OR IGNORE INTO tags (comic_id, kind, name, cv_id) VALUES (?, ?, ?, ?)', [id, t.kind, t.name, t.cvId]);
      }
    });
  }

  // ================================================================ identification

  queueIdentify(ids, { force = false } = {}) {
    const rows = ids.map((id) => this.db.get('SELECT id, file_name FROM comics WHERE id = ?', [id])).filter(Boolean);
    return this.jobs.start('identify', `Identifying ${rows.length} comic${rows.length === 1 ? '' : 's'}`,
      rows.map((r) => ({ id: r.id, label: r.file_name })),
      async (item) => {
        try {
          return await this.identify(item.id, { force });
        } catch (e) {
          if (['NO_KEY', 'BAD_KEY'].includes(e.code)) e.fatal = true;
          if (e.code === 'RATE_LIMIT') e.fatal = true;
          throw e;
        }
      });
  }

  identifyAll({ includeReview = false } = {}) {
    const statuses = includeReview ? "('unidentified','failed','needs_review')" : "('unidentified','failed')";
    const ids = this.db.all(`SELECT id FROM comics WHERE match_status IN ${statuses} ORDER BY series, issue_sort`).map((r) => r.id);
    return this.queueIdentify(ids);
  }

  async identify(id, { force = false, manual = false, query, year, issue } = {}) {
    const c = this.getComicRow(id);
    if (!force && c.match_status === 'identified') return { status: 'identified', skipped: true };
    const hints = {
      series: c.series,
      issue: issue !== undefined ? issue : c.issue_number,
      year: year !== undefined ? year : c.year,
      volumeYear: c.volume_year,
      publisher: c.metadata_source === 'comicinfo' ? c.publisher : null,
      count: c.issue_count,
      cvIssueId: force ? null : c.cv_issue_id,
    };
    let coverBuffer = null;
    if (c.cover_file) coverBuffer = await fsp.readFile(path.join(this.coversDir, c.cover_file)).catch(() => null);

    const result = await this.matcher.identify(hints, {
      coverBuffer,
      query,
      autoAcceptThreshold: this.settings.number('auto_accept_threshold'),
    });

    if (manual) {
      // Search from the match dialog: report candidates, change nothing.
    } else if (result.status === 'identified') {
      await this.applyIssue(id, result.best.id, result.confidence);
    } else {
      this.db.run(`UPDATE comics SET match_status = ?, match_confidence = ?, match_candidates = ?, updated_at = ? WHERE id = ?`, [
        result.status === 'identified' ? 'needs_review' : result.status,
        result.confidence ?? null,
        JSON.stringify({ reason: result.reason || null, candidates: slimCandidates(result.candidates) }),
        Date.now(), id,
      ]);
    }
    return { status: result.status, confidence: result.confidence, reason: result.reason, candidates: slimCandidates(result.candidates) };
  }

  /** Apply a ComicVine issue to a comic (from auto-match or the user picking a candidate). */
  async applyIssue(id, cvIssueId, confidence = 1) {
    const issue = await this.cv.issue(cvIssueId);
    let vol = null;
    if (issue.volumeId) {
      vol = await this.cv.volume(issue.volumeId).catch(() => null);
      if (vol) {
        this.db.run(`INSERT OR REPLACE INTO volumes (cv_volume_id, name, start_year, publisher, count_of_issues, description, image_url, cv_url, fetched_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
          vol.id, vol.name, vol.startYear, vol.publisher, vol.countOfIssues, vol.description || vol.deck,
          vol.image.medium || vol.image.thumb, vol.url, Date.now(),
        ]);
      }
    }
    const year = issue.coverDate ? parseInt(issue.coverDate.slice(0, 4), 10) : null;
    const issueNo = normalizeIssue(issue.issueNumber);
    this.db.run(`UPDATE comics SET
        series = :series, issue_number = :issue, issue_sort = :sort, volume_year = :vyear, title = :title,
        publisher = coalesce(:publisher, publisher), cover_date = :cover_date, store_date = :store_date,
        year = coalesce(:year, year), summary = coalesce(:summary, summary), issue_count = coalesce(:count, issue_count),
        cv_issue_id = :cv_issue, cv_volume_id = :cv_volume, cv_url = :url, cv_image_url = :img,
        match_status = 'identified', match_confidence = :confidence, match_candidates = NULL,
        metadata_source = 'comicvine', updated_at = :now
      WHERE id = :id`, {
      series: (vol && vol.name) || issue.volumeName, issue: issueNo, sort: issueSortKey(issueNo),
      vyear: vol && vol.startYear, title: issue.name, publisher: vol && vol.publisher,
      cover_date: issue.coverDate, store_date: issue.storeDate, year, summary: issue.summary,
      count: vol && vol.countOfIssues, cv_issue: issue.id, cv_volume: issue.volumeId, url: issue.url,
      img: issue.image.medium || issue.image.thumb, confidence, now: Date.now(), id,
    });
    this.replaceCreditsAndTags(id, issue.credits, issue.tags);

    if (this.settings.bool('auto_organize') && this.isManaged(this.getComicRow(id).path)) {
      await this.organize(id).catch(() => {});
    }
    return this.getComic(id);
  }

  /** Manual search for the match dialog: returns issue candidates (or volumes). */
  async searchCandidates(id, { query, issue, year }) {
    const r = await this.identify(id, {
      force: true,
      manual: true,
      query: query || undefined,
      issue: issue === '' ? null : issue,
      year: year ? parseInt(year, 10) : null,
    });
    return r;
  }

  /** Issues of a volume, for drilling into a volume candidate in the match dialog. */
  async volumeIssues(volumeId) {
    const issues = await this.cv.issuesInVolumes([volumeId], null);
    return issues.sort((a, b) => (issueSortKey(a.issueNumber) ?? 0) - (issueSortKey(b.issueNumber) ?? 0));
  }

  // ================================================================ organisation

  isManaged(p) {
    return path.resolve(p).startsWith(this.libraryDir + path.sep);
  }

  /**
   * Render the naming template, e.g. "{publisher}/{series} ({volumeYear})/{series} #{issue:3} ({year})".
   * Empty placeholders collapse along with their surrounding brackets.
   */
  renderTemplate(meta, template = this.settings.get('naming_template')) {
    const issuePad = (n, width) => {
      if (n == null || n === '') return '';
      const m = String(n).match(/^(-?)(\d+)(.*)$/);
      return m ? m[1] + m[2].padStart(width, '0') + m[3] : String(n);
    };
    const values = {
      publisher: meta.publisher || 'Unknown Publisher',
      series: meta.series || 'Unknown Series',
      volumeYear: meta.volumeYear || '',
      year: meta.year || '',
      title: meta.title || '',
      volume: meta.volume ? `v${meta.volume}` : '',
    };
    let out = template.replace(/\{(\w+)(?::(\d+))?\}/g, (_, key, width) => {
      if (key === 'issue') return issuePad(meta.issue, width ? parseInt(width, 10) : 1);
      return values[key] != null ? String(values[key]) : '';
    });
    out = out
      .replace(/\(\s*\)|\[\s*\]/g, '')
      .replace(/#(?=\s|$|\/)/g, '')
      .split('/')
      .map((seg) => safeName(seg.replace(/\s+/g, ' ').trim()) || 'Unknown')
      .join(path.sep);
    return out + (meta.ext || '');
  }

  async organize(id) {
    const c = this.getComicRow(id);
    if (!this.isManaged(c.path)) throw httpError(400, 'Only files inside the library folder are organised automatically.');
    const ext = path.extname(c.path);
    const target = path.join(this.libraryDir, this.renderTemplate({
      series: c.series, issue: c.issue_number, year: c.year, volumeYear: c.volume_year,
      publisher: c.publisher, title: c.title, volume: c.volume_number, ext,
    }));
    if (path.resolve(target) === path.resolve(c.path)) return { moved: false, path: c.path };
    const dest = await uniquePath(target);
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await moveFile(c.path, dest);
    this.db.run('UPDATE comics SET path = ?, file_name = ?, updated_at = ? WHERE id = ?', [dest, path.basename(dest), Date.now(), id]);
    await removeEmptyDirs(path.dirname(c.path), this.libraryDir);
    this.pageLists.delete(id);
    return { moved: true, path: dest };
  }

  organizeAll() {
    const ids = this.db.all('SELECT id, path, file_name FROM comics').filter((r) => this.isManaged(r.path));
    return this.jobs.start('organize', `Organising ${ids.length} files`,
      ids.map((r) => ({ id: r.id, label: r.file_name })), (item) => this.organize(item.id));
  }

  // ================================================================ reading

  async pageList(id) {
    const c = this.getComicRow(id);
    const cached = this.pageLists.get(id);
    if (cached && cached.path === c.path) return cached;
    if (!fs.existsSync(c.path)) throw httpError(404, `File is missing: ${c.path}`);
    const info = await archive.inspect(c.path);
    const entry = { path: c.path, format: info.format, pages: info.pages };
    this.pageLists.set(id, entry);
    if (this.pageLists.size > 50) this.pageLists.delete(this.pageLists.keys().next().value);
    if (info.pages.length !== c.page_count) this.db.run('UPDATE comics SET page_count = ? WHERE id = ?', [info.pages.length, id]);
    return entry;
  }

  /** Returns { buffer, mime } for page n (0-based). */
  async page(id, n) {
    const list = await this.pageList(id);
    const name = list.pages[n];
    if (!name) throw httpError(404, 'No such page');
    if (list.format === 'zip') {
      const data = await archive.readEntries(list.path, [name], 'zip');
      return { buffer: data[name], mime: archive.mimeFor(name) };
    }
    // RAR: extract once into the disk cache (solid archives make per-page reads O(n²))
    const dir = await this.rarCacheDir(id, list.path);
    return { buffer: await fsp.readFile(path.join(dir, name)), mime: archive.mimeFor(name) };
  }

  rarCacheDir(id, file) {
    let p = this.rarCache.get(id);
    if (!p) {
      const dir = path.join(this.cacheDir, String(id));
      p = (async () => {
        const marker = path.join(dir, '.complete');
        if (!fs.existsSync(marker) || fs.statSync(marker).mtimeMs < fs.statSync(file).mtimeMs) {
          await fsp.rm(dir, { recursive: true, force: true });
          await archive.extractTo(file, dir, null, 'rar');
          await fsp.writeFile(marker, '');
        }
        return dir;
      })();
      p.catch(() => this.rarCache.delete(id));
      this.rarCache.set(id, p);
      // Keep only the most recent few extracted comics on disk
      while (this.rarCache.size > 6) {
        const oldest = this.rarCache.keys().next().value;
        this.rarCache.delete(oldest);
        fsp.rm(path.join(this.cacheDir, String(oldest)), { recursive: true, force: true }).catch(() => {});
      }
    } else {
      this.rarCache.delete(id);
      this.rarCache.set(id, p); // refresh LRU position
    }
    return p;
  }

  setProgress(id, page) {
    const c = this.getComicRow(id);
    const last = Math.max(0, (c.page_count || 1) - 1);
    const p = Math.max(0, Math.min(last, page | 0));
    const status = p >= last ? 'read' : p > 0 || c.read_status !== 'unread' ? 'reading' : 'unread';
    this.db.run('UPDATE comics SET read_page = ?, read_status = ?, last_read_at = ? WHERE id = ?', [
      p, c.read_status === 'read' && p < last ? 'read' : status, Date.now(), id,
    ]);
    return this.getComicRow(id);
  }

  nextInSeries(id) {
    const c = this.db.get(`SELECT c.*, ${SERIES_KEY} AS series_key FROM comics c WHERE c.id = ?`, [id]);
    if (!c) return null;
    return this.db.get(`SELECT c.id, c.series, c.issue_number, c.cover_file FROM comics c
      WHERE ${SERIES_KEY} = ? AND c.id != ? AND (c.issue_sort > ? OR (c.issue_sort = ? AND c.id > ?))
      ORDER BY c.issue_sort, c.id LIMIT 1`, [c.series_key, id, c.issue_sort ?? -1e9, c.issue_sort ?? -1e9, id]) || null;
  }

  // ================================================================ queries

  getComicRow(id) {
    const c = this.db.get('SELECT * FROM comics WHERE id = ?', [id]);
    if (!c) throw httpError(404, 'Comic not found');
    return c;
  }

  getComic(id) {
    const c = this.db.get(`SELECT c.*, ${SERIES_KEY} AS series_key FROM comics c WHERE c.id = ?`, [id]);
    if (!c) throw httpError(404, 'Comic not found');
    c.credits = this.db.all('SELECT name, role FROM credits WHERE comic_id = ? ORDER BY role, name', [id]);
    c.tags = this.db.all('SELECT kind, name FROM tags WHERE comic_id = ? ORDER BY kind, name', [id]);
    c.collections = this.db.all('SELECT c.id, c.name FROM collections c JOIN collection_items i ON i.collection_id = c.id WHERE i.comic_id = ?', [id]);
    c.match_candidates = c.match_candidates ? JSON.parse(c.match_candidates) : null;
    c.volume = c.cv_volume_id ? this.db.get('SELECT * FROM volumes WHERE cv_volume_id = ?', [c.cv_volume_id]) : null;
    c.managed = this.isManaged(c.path);
    c.file_exists = fs.existsSync(c.path);
    return c;
  }

  listComics(f = {}) {
    const where = [];
    const params = [];
    let join = '';
    let order = 'c.series COLLATE NOCASE, c.volume_year, c.issue_sort, c.id';

    switch (f.view) {
      case 'recent': order = 'c.added_at DESC, c.id DESC'; where.push('c.added_at > ?'); params.push(Date.now() - 30 * 86400e3); break;
      case 'reading': where.push("c.read_status = 'reading'"); order = 'c.last_read_at DESC'; break;
      case 'unread': where.push("c.read_status = 'unread'"); break;
      case 'read': where.push("c.read_status = 'read'"); break;
      case 'favorites': where.push('c.favorite = 1'); break;
      case 'review': where.push("c.match_status IN ('needs_review','failed','unidentified')"); break;
      default: break;
    }
    if (f.series) { where.push(`${SERIES_KEY} = ?`); params.push(f.series); }
    if (f.publisher) { where.push('c.publisher = ?'); params.push(f.publisher); }
    if (f.tag && f.kind) {
      where.push('EXISTS (SELECT 1 FROM tags t WHERE t.comic_id = c.id AND t.kind = ? AND t.name = ?)');
      params.push(f.kind, f.tag);
    }
    if (f.creator) {
      where.push('EXISTS (SELECT 1 FROM credits cr WHERE cr.comic_id = c.id AND cr.name = ?)');
      params.push(f.creator);
    }
    if (f.collection) {
      join = 'JOIN collection_items ci ON ci.comic_id = c.id AND ci.collection_id = ?';
      params.unshift(f.collection);
      order = 'ci.position';
    }
    if (f.q) {
      const terms = String(f.q).trim().split(/\s+/).filter(Boolean).slice(0, 8);
      for (const t of terms) {
        const like = `%${t.replace(/[%_]/g, (m) => '\\' + m)}%`;
        const num = t.replace(/^#/, '');
        where.push(`(c.series LIKE ? ESCAPE '\\' OR c.title LIKE ? ESCAPE '\\' OR c.publisher LIKE ? ESCAPE '\\'
          OR c.file_name LIKE ? ESCAPE '\\' OR c.issue_number = ? OR CAST(c.year AS TEXT) = ?
          OR EXISTS (SELECT 1 FROM credits cr WHERE cr.comic_id = c.id AND cr.name LIKE ? ESCAPE '\\')
          OR EXISTS (SELECT 1 FROM tags t WHERE t.comic_id = c.id AND t.name LIKE ? ESCAPE '\\'))`);
        params.push(like, like, like, like, normalizeIssue(num), t, like, like);
      }
    }
    const SORTS = {
      series: order,
      added: 'c.added_at DESC, c.id DESC',
      title: 'c.title COLLATE NOCASE, c.series COLLATE NOCASE',
      year: 'c.year DESC, c.cover_date DESC, c.series COLLATE NOCASE',
      publisher: 'c.publisher COLLATE NOCASE, c.series COLLATE NOCASE, c.issue_sort',
      read: 'c.last_read_at DESC NULLS LAST',
      rating: 'c.rating DESC, c.series COLLATE NOCASE',
      pages: 'c.page_count DESC',
      issue: 'c.issue_sort, c.series COLLATE NOCASE',
      status: 'c.match_status, c.series COLLATE NOCASE',
    };
    if (f.sort && SORTS[f.sort]) order = SORTS[f.sort];
    if (f.dir === 'desc' && f.sort && !/DESC/.test(SORTS[f.sort])) order = order.split(',').map((x) => `${x} DESC`).join(',');

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const limit = Math.min(parseInt(f.limit, 10) || 500, 5000);
    const offset = parseInt(f.offset, 10) || 0;
    const total = this.db.get(`SELECT COUNT(*) AS n FROM comics c ${join} ${whereSql}`, params).n;
    const items = this.db.all(`SELECT c.id, c.series, c.issue_number, c.title, c.publisher, c.year, c.cover_date,
        c.page_count, c.read_page, c.read_status, c.match_status, c.match_confidence, c.cover_file, c.rating,
        c.favorite, c.added_at, c.file_name, c.format, c.cv_volume_id, c.volume_year, ${SERIES_KEY} AS series_key,
        (SELECT group_concat(name, ', ') FROM credits cr WHERE cr.comic_id = c.id AND cr.role = 'writer') AS writers
      FROM comics c ${join} ${whereSql} ORDER BY ${order} LIMIT ? OFFSET ?`, [...params, limit, offset]);
    return { total, items };
  }

  listSeries({ q, publisher } = {}) {
    const where = [];
    const params = [];
    if (q) { where.push('c.series LIKE ?'); params.push(`%${q}%`); }
    if (publisher) { where.push('c.publisher = ?'); params.push(publisher); }
    const rows = this.db.all(`SELECT ${SERIES_KEY} AS series_key,
        max(c.series) AS series, min(c.year) AS first_year, max(c.year) AS last_year, max(c.volume_year) AS volume_year,
        max(c.publisher) AS publisher, max(c.cv_volume_id) AS cv_volume_id, COUNT(*) AS count,
        SUM(c.read_status = 'read') AS read_count, max(c.added_at) AS last_added, max(c.last_read_at) AS last_read
      FROM comics c ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      GROUP BY series_key ORDER BY max(c.series) COLLATE NOCASE, volume_year`, params);
    for (const r of rows) {
      const first = this.db.get(`SELECT c.id, c.cover_file FROM comics c WHERE ${SERIES_KEY} = ? AND c.cover_file IS NOT NULL
        ORDER BY c.issue_sort, c.id LIMIT 1`, [r.series_key]);
      r.cover_comic_id = first ? first.id : null;
      if (r.cv_volume_id) {
        const v = this.db.get('SELECT count_of_issues, start_year FROM volumes WHERE cv_volume_id = ?', [r.cv_volume_id]);
        if (v) { r.count_of_issues = v.count_of_issues; r.volume_year = r.volume_year || v.start_year; }
      }
    }
    return rows;
  }

  seriesDetail(key) {
    const comics = this.listComics({ series: key, limit: 5000 });
    if (!comics.total) throw httpError(404, 'Series not found');
    const first = comics.items[0];
    const volume = first.cv_volume_id ? this.db.get('SELECT * FROM volumes WHERE cv_volume_id = ?', [first.cv_volume_id]) : null;
    const credits = this.db.all(`SELECT cr.name, cr.role, COUNT(*) AS n FROM credits cr JOIN comics c ON c.id = cr.comic_id
      WHERE ${SERIES_KEY} = ? AND cr.role IN ('writer','penciller','cover') GROUP BY cr.name, cr.role ORDER BY n DESC LIMIT 12`, [key]);
    const arcs = this.db.all(`SELECT t.name, COUNT(*) AS n FROM tags t JOIN comics c ON c.id = t.comic_id
      WHERE ${SERIES_KEY} = ? AND t.kind = 'story_arc' GROUP BY t.name ORDER BY min(c.issue_sort)`, [key]);
    // Gaps: issue numbers missing from an identified run
    let missing = [];
    const nums = comics.items.map((c) => parseFloat(c.issue_number)).filter((n) => Number.isInteger(n) && n > 0);
    if (nums.length > 1) {
      const have = new Set(nums);
      const max = Math.max(...nums);
      for (let i = Math.min(...nums); i <= max && missing.length < 100; i++) if (!have.has(i)) missing.push(i);
    }
    return {
      key, series: first.series, publisher: first.publisher, volume_year: first.volume_year,
      volume, credits, arcs, missing, comics: comics.items,
    };
  }

  browse(kind) {
    if (kind === 'publishers') {
      return this.db.all(`SELECT publisher AS name, COUNT(*) AS count, COUNT(DISTINCT ${SERIES_KEY}) AS series_count
        FROM comics c WHERE publisher IS NOT NULL GROUP BY publisher ORDER BY publisher COLLATE NOCASE`);
    }
    if (kind === 'creators') {
      return this.db.all(`SELECT name, group_concat(DISTINCT role) AS roles, COUNT(DISTINCT comic_id) AS count
        FROM credits GROUP BY name ORDER BY count DESC, name LIMIT 1000`);
    }
    const kinds = { arcs: 'story_arc', characters: 'character', teams: 'team', locations: 'location', genres: 'genre' };
    if (!kinds[kind]) throw httpError(400, 'Unknown browse kind');
    return this.db.all(`SELECT name, ? AS kind, COUNT(DISTINCT comic_id) AS count FROM tags WHERE kind = ?
      GROUP BY name ORDER BY count DESC, name COLLATE NOCASE LIMIT 1000`, [kinds[kind], kinds[kind]]);
  }

  stats() {
    const one = (sql) => this.db.get(sql).n;
    return {
      total: one('SELECT COUNT(*) n FROM comics'),
      series: one(`SELECT COUNT(DISTINCT ${SERIES_KEY}) n FROM comics c`),
      unread: one("SELECT COUNT(*) n FROM comics WHERE read_status = 'unread'"),
      reading: one("SELECT COUNT(*) n FROM comics WHERE read_status = 'reading'"),
      favorites: one('SELECT COUNT(*) n FROM comics WHERE favorite = 1'),
      review: one("SELECT COUNT(*) n FROM comics WHERE match_status IN ('needs_review','failed','unidentified')"),
      recent: one(`SELECT COUNT(*) n FROM comics WHERE added_at > ${Date.now() - 30 * 86400e3}`),
      identified: one("SELECT COUNT(*) n FROM comics WHERE match_status = 'identified'"),
      cvRequests: this.cv.requestCount,
      comicvine: this.cv.configured,
      imaging: imaging.available(),
    };
  }

  // ================================================================ editing

  updateComic(id, patch) {
    const c = this.getComicRow(id);
    const allowed = ['series', 'issue_number', 'title', 'publisher', 'year', 'volume_year', 'summary', 'rating',
      'favorite', 'read_status', 'manga', 'age_rating', 'cover_date'];
    const sets = [];
    const params = [];
    for (const k of allowed) {
      if (!(k in patch)) continue;
      let v = patch[k];
      if (k === 'issue_number') {
        v = normalizeIssue(v);
        sets.push('issue_sort = ?');
        params.push(issueSortKey(v));
      }
      if (k === 'read_status') {
        if (!['unread', 'reading', 'read'].includes(v)) continue;
        sets.push('read_page = ?');
        params.push(v === 'read' ? Math.max(0, c.page_count - 1) : v === 'unread' ? 0 : c.read_page);
      }
      if (k === 'rating') v = Math.max(0, Math.min(5, parseInt(v, 10) || 0));
      if (k === 'favorite' || k === 'manga') v = v ? 1 : 0;
      if (k === 'year' || k === 'volume_year') v = v ? parseInt(v, 10) || null : null;
      sets.push(`${k} = ?`);
      params.push(v === '' ? null : v);
    }
    const metaFields = ['series', 'issue_number', 'title', 'publisher', 'year', 'volume_year', 'summary'];
    if (metaFields.some((k) => k in patch)) sets.push("metadata_source = 'manual'");
    if (!sets.length) return this.getComic(id);
    sets.push('updated_at = ?');
    params.push(Date.now(), id);
    this.db.run(`UPDATE comics SET ${sets.join(', ')} WHERE id = ?`, params);
    if (Array.isArray(patch.credits) || Array.isArray(patch.tags)) {
      const cur = this.getComic(id);
      this.replaceCreditsAndTags(id, patch.credits || cur.credits, patch.tags || cur.tags);
    }
    return this.getComic(id);
  }

  bulkUpdate(ids, patch) {
    for (const id of ids) this.updateComic(id, patch);
    return { updated: ids.length };
  }

  async removeComic(id, { deleteFile = false } = {}) {
    const c = this.getComicRow(id);
    this.db.run('DELETE FROM comics WHERE id = ?', [id]);
    if (c.cover_file) await fsp.rm(path.join(this.coversDir, c.cover_file), { force: true });
    await fsp.rm(path.join(this.cacheDir, String(id)), { recursive: true, force: true });
    this.rarCache.delete(id);
    this.pageLists.delete(id);
    if (deleteFile) {
      await fsp.rm(c.path, { force: true });
      if (this.isManaged(c.path)) await removeEmptyDirs(path.dirname(c.path), this.libraryDir);
    }
    return { removed: true };
  }

  /** Remove library entries whose files no longer exist. */
  async pruneMissing() {
    const rows = this.db.all('SELECT id, path FROM comics');
    let removed = 0;
    for (const r of rows) {
      if (!fs.existsSync(r.path)) {
        await this.removeComic(r.id);
        removed++;
      }
    }
    return { removed };
  }

  // ---- reading lists
  listCollections() {
    return this.db.all(`SELECT c.id, c.name, COUNT(i.comic_id) AS count FROM collections c
      LEFT JOIN collection_items i ON i.collection_id = c.id GROUP BY c.id ORDER BY c.name COLLATE NOCASE`);
  }

  createCollection(name) {
    if (!name || !String(name).trim()) throw httpError(400, 'Name required');
    const r = this.db.run('INSERT INTO collections (name, created_at) VALUES (?, ?)', [String(name).trim(), Date.now()]);
    return { id: Number(r.lastInsertRowid), name };
  }

  renameCollection(id, name) {
    this.db.run('UPDATE collections SET name = ? WHERE id = ?', [String(name).trim(), id]);
  }

  deleteCollection(id) {
    this.db.run('DELETE FROM collections WHERE id = ?', [id]);
  }

  addToCollection(id, comicIds) {
    let pos = (this.db.get('SELECT max(position) AS p FROM collection_items WHERE collection_id = ?', [id]).p ?? -1) + 1;
    for (const cid of comicIds) {
      this.db.run('INSERT OR IGNORE INTO collection_items (collection_id, comic_id, position) VALUES (?, ?, ?)', [id, cid, pos++]);
    }
  }

  removeFromCollection(id, comicIds) {
    for (const cid of comicIds) this.db.run('DELETE FROM collection_items WHERE collection_id = ? AND comic_id = ?', [id, cid]);
  }

  reorderCollection(id, comicIds) {
    this.db.transaction(() => {
      comicIds.forEach((cid, i) => this.db.run('UPDATE collection_items SET position = ? WHERE collection_id = ? AND comic_id = ?', [i, id, cid]));
    });
  }
}

// ================================================================ helpers

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

/** Make a string safe as a file/folder name on Windows, macOS and Linux. */
function safeName(s) {
  return String(s || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/, '')
    .trim()
    .slice(0, 180);
}

async function uniquePath(p) {
  if (!fs.existsSync(p)) return p;
  const ext = path.extname(p);
  const base = p.slice(0, -ext.length || undefined);
  for (let i = 2; i < 1000; i++) {
    const cand = `${base} (${i})${ext}`;
    if (!fs.existsSync(cand)) return cand;
  }
  throw new Error('Could not find a free file name');
}

async function moveFile(src, dest) {
  try {
    await fsp.rename(src, dest);
  } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    await fsp.copyFile(src, dest);
    await fsp.rm(src, { force: true });
  }
}

async function removeEmptyDirs(dir, stopAt) {
  let d = path.resolve(dir);
  const stop = path.resolve(stopAt);
  while (d.startsWith(stop + path.sep)) {
    try {
      const entries = (await fsp.readdir(d)).filter((n) => n !== '.DS_Store' && n !== 'Thumbs.db');
      if (entries.length) return;
      await fsp.rm(d, { recursive: true, force: true });
    } catch {
      return;
    }
    d = path.dirname(d);
  }
}

/** Fast content fingerprint: size + SHA-1 of the first and last 64 KiB. */
async function fingerprintFile(file, size) {
  const fh = await fsp.open(file, 'r');
  try {
    const n = Math.min(65536, size);
    const head = Buffer.alloc(n);
    const tail = Buffer.alloc(n);
    await fh.read(head, 0, n, 0);
    await fh.read(tail, 0, n, Math.max(0, size - n));
    return crypto.createHash('sha1').update(String(size)).update(head).update(tail).digest('hex');
  } finally {
    await fh.close();
  }
}

function writeCbz(dest, files) {
  return new Promise((resolve, reject) => {
    const z = new yazl.ZipFile();
    for (const f of files) z.addFile(f.src, f.name, { compress: false }); // images are already compressed
    z.end();
    z.outputStream.pipe(fs.createWriteStream(dest)).on('close', resolve).on('error', reject);
  });
}

function slimCandidates(list) {
  return (list || []).map((c) => c.type === 'volume'
    ? { type: 'volume', score: round(c.score), volume: c.volume }
    : {
      type: 'issue', id: c.id, name: c.name, issueNumber: c.issueNumber, coverDate: c.coverDate,
      volumeId: c.volumeId, volumeName: c.volumeName, image: c.image, url: c.url, score: round(c.score),
      parts: c.parts, volume: c.volume ? { id: c.volume.id, name: c.volume.name, startYear: c.volume.startYear, publisher: c.volume.publisher, countOfIssues: c.volume.countOfIssues } : null,
    });
}

function round(n) {
  return n == null ? null : Math.round(n * 1000) / 1000;
}

module.exports = { Library, safeName, httpError };
