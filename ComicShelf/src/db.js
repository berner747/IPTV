'use strict';
/** SQLite storage using Node's built-in node:sqlite (no native build step). */

process.removeAllListeners('warning'); // silence the "SQLite is experimental" notice
process.on('warning', (w) => {
  if (w.name !== 'ExperimentalWarning') console.warn(w);
});

const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS comics (
  id              INTEGER PRIMARY KEY,
  path            TEXT NOT NULL UNIQUE,
  file_name       TEXT NOT NULL,
  file_size       INTEGER,
  file_mtime      INTEGER,
  fingerprint     TEXT,
  format          TEXT,
  page_count      INTEGER DEFAULT 0,
  added_at        INTEGER NOT NULL,
  updated_at      INTEGER,

  series          TEXT,
  issue_number    TEXT,
  issue_sort      REAL,
  volume_number   INTEGER,
  volume_year     INTEGER,
  title           TEXT,
  publisher       TEXT,
  imprint         TEXT,
  cover_date      TEXT,
  store_date      TEXT,
  year            INTEGER,
  summary         TEXT,
  age_rating      TEXT,
  issue_count     INTEGER,
  manga           INTEGER DEFAULT 0,

  cv_issue_id     INTEGER,
  cv_volume_id    INTEGER,
  cv_url          TEXT,
  cv_image_url    TEXT,

  match_status    TEXT NOT NULL DEFAULT 'unidentified', -- unidentified | identified | needs_review | failed
  match_confidence REAL,
  match_candidates TEXT,                               -- JSON, for the review UI
  metadata_source TEXT,                                -- filename | comicinfo | comicvine | manual

  read_page       INTEGER DEFAULT 0,
  read_status     TEXT NOT NULL DEFAULT 'unread',      -- unread | reading | read
  last_read_at    INTEGER,
  rating          INTEGER DEFAULT 0,
  favorite        INTEGER DEFAULT 0,
  cover_file      TEXT
);
CREATE INDEX IF NOT EXISTS idx_comics_series ON comics(series, volume_year, issue_sort);
CREATE INDEX IF NOT EXISTS idx_comics_volume ON comics(cv_volume_id);
CREATE INDEX IF NOT EXISTS idx_comics_status ON comics(match_status);
CREATE INDEX IF NOT EXISTS idx_comics_fingerprint ON comics(fingerprint);

CREATE TABLE IF NOT EXISTS credits (
  comic_id INTEGER NOT NULL REFERENCES comics(id) ON DELETE CASCADE,
  name     TEXT NOT NULL,
  role     TEXT NOT NULL,
  cv_id    INTEGER,
  PRIMARY KEY (comic_id, name, role)
);
CREATE INDEX IF NOT EXISTS idx_credits_name ON credits(name);

CREATE TABLE IF NOT EXISTS tags (
  comic_id INTEGER NOT NULL REFERENCES comics(id) ON DELETE CASCADE,
  kind     TEXT NOT NULL,   -- character | team | location | story_arc | genre | concept
  name     TEXT NOT NULL,
  cv_id    INTEGER,
  PRIMARY KEY (comic_id, kind, name)
);
CREATE INDEX IF NOT EXISTS idx_tags_kind_name ON tags(kind, name);

CREATE TABLE IF NOT EXISTS volumes (
  cv_volume_id    INTEGER PRIMARY KEY,
  name            TEXT,
  start_year      INTEGER,
  publisher       TEXT,
  count_of_issues INTEGER,
  description     TEXT,
  image_url       TEXT,
  cv_url          TEXT,
  fetched_at      INTEGER
);

CREATE TABLE IF NOT EXISTS collections (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS collection_items (
  collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  comic_id      INTEGER NOT NULL REFERENCES comics(id) ON DELETE CASCADE,
  position      INTEGER NOT NULL,
  PRIMARY KEY (collection_id, comic_id)
);

CREATE TABLE IF NOT EXISTS cv_cache (
  key        TEXT PRIMARY KEY,
  body       TEXT NOT NULL,
  fetched_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);
`;

function open(file) {
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);

  // Small helpers on top of node:sqlite's prepared statements
  const cache = new Map();
  const stmt = (sql) => {
    let s = cache.get(sql);
    if (!s) {
      s = db.prepare(sql);
      cache.set(sql, s);
    }
    return s;
  };
  const clean = (params) => {
    if (params == null) return [];
    if (Array.isArray(params)) return params.map((v) => (v === undefined ? null : typeof v === 'boolean' ? Number(v) : v));
    const o = {};
    for (const [k, v] of Object.entries(params)) o[k] = v === undefined ? null : typeof v === 'boolean' ? Number(v) : v;
    return [o];
  };
  const plain = (row) => (row ? { ...row } : row);

  return {
    raw: db,
    all: (sql, params) => stmt(sql).all(...clean(params)).map(plain),
    get: (sql, params) => plain(stmt(sql).get(...clean(params))),
    run: (sql, params) => stmt(sql).run(...clean(params)),
    exec: (sql) => db.exec(sql),
    transaction(fn) {
      db.exec('BEGIN');
      try {
        const r = fn();
        db.exec('COMMIT');
        return r;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
    close: () => db.close(),
  };
}

module.exports = { open };
