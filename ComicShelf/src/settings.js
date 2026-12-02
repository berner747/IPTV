'use strict';
const path = require('path');

const DEFAULTS = {
  comicvine_api_key: '',
  library_dir: '', // filled from dataDir at runtime
  import_mode: 'copy', // copy | move | reference
  auto_identify: 'true',
  auto_organize: 'true',
  naming_template: '{publisher}/{series} ({volumeYear})/{series} #{issue:3} ({year})',
  auto_accept_threshold: '0.75',
};

class Settings {
  constructor(db, dataDir) {
    this.db = db;
    this.defaults = { ...DEFAULTS, library_dir: path.join(dataDir, 'Library') };
    if (process.env.COMICVINE_API_KEY && !this.raw('comicvine_api_key')) {
      this.set({ comicvine_api_key: process.env.COMICVINE_API_KEY });
    }
  }

  raw(key) {
    const row = this.db.get('SELECT value FROM settings WHERE key = ?', [key]);
    return row ? row.value : undefined;
  }

  get(key) {
    const v = this.raw(key);
    return v === undefined || v === null || v === '' ? this.defaults[key] : v;
  }

  bool(key) {
    return this.get(key) === 'true';
  }

  number(key) {
    return parseFloat(this.get(key));
  }

  all({ redact = true } = {}) {
    const out = {};
    for (const k of Object.keys(this.defaults)) out[k] = this.get(k);
    if (redact && out.comicvine_api_key) {
      out.comicvine_api_key_set = true;
      out.comicvine_api_key = '•'.repeat(8) + out.comicvine_api_key.slice(-4);
    } else {
      out.comicvine_api_key_set = Boolean(out.comicvine_api_key);
    }
    return out;
  }

  set(values) {
    for (const [k, v] of Object.entries(values)) {
      if (!(k in DEFAULTS)) continue;
      if (k === 'comicvine_api_key' && typeof v === 'string' && v.startsWith('••')) continue; // unchanged redacted value
      if (k === 'import_mode' && !['copy', 'move', 'reference'].includes(v)) continue;
      this.db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [k, v == null ? '' : String(v).trim()]);
    }
  }
}

module.exports = { Settings };
