'use strict';
/**
 * Archive access for comic files.
 *
 * - The real format is detected from magic bytes, so a RAR misnamed .cbz (very common) still works.
 * - ZIP is read with random access (yauzl), so opening page 150 doesn't decompress pages 1-149.
 * - RAR is read with node-unrar-js (WebAssembly, no `unrar` binary needed). RAR archives are often
 *   "solid", so reading one page means decompressing everything before it. For reading,
 *   we extract the whole archive once into a small on-disk LRU cache.
 */

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const yauzl = require('yauzl');
const { XMLParser } = require('fast-xml-parser');

let unrarModule = null;
async function unrar() {
  if (!unrarModule) unrarModule = require('node-unrar-js');
  return unrarModule;
}

const IMAGE_EXT = /\.(jpe?g|png|gif|webp|bmp|avif|jxl)$/i;
const COMIC_EXT = /\.(cbr|cbz|rar|zip|cb7|7z|cbt)$/i;

const MIME = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
  webp: 'image/webp', bmp: 'image/bmp', avif: 'image/avif', jxl: 'image/jxl',
};

function mimeFor(name) {
  const ext = path.extname(name).slice(1).toLowerCase();
  return MIME[ext] || 'application/octet-stream';
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
function naturalCompare(a, b) {
  return collator.compare(a, b);
}

function isJunk(name) {
  const parts = name.split(/[\\/]/);
  return parts.some((p) => p === '__MACOSX' || p.startsWith('.') || p === 'Thumbs.db');
}

async function detectFormat(file) {
  const fh = await fsp.open(file, 'r');
  try {
    const buf = Buffer.alloc(8);
    await fh.read(buf, 0, 8, 0);
    if (buf[0] === 0x50 && buf[1] === 0x4b) return 'zip';
    if (buf.slice(0, 4).toString('latin1') === 'Rar!') return 'rar';
    if (buf[0] === 0x37 && buf[1] === 0x7a && buf[2] === 0xbc && buf[3] === 0xaf) return '7z';
    if (buf.slice(0, 4).toString('latin1') === '%PDF') return 'pdf';
    return 'unknown';
  } finally {
    await fh.close();
  }
}

// ---------------------------------------------------------------- ZIP

function openZip(file) {
  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true, autoClose: false, decodeStrings: true }, (err, zip) =>
      err ? reject(err) : resolve(zip)
    );
  });
}

async function zipEntries(zip) {
  return new Promise((resolve, reject) => {
    const entries = [];
    zip.on('entry', (e) => {
      entries.push(e);
      zip.readEntry();
    });
    zip.on('end', () => resolve(entries));
    zip.on('error', reject);
    zip.readEntry();
  });
}

function zipReadEntry(zip, entry) {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (err, stream) => {
      if (err) return reject(err);
      const chunks = [];
      stream.on('data', (c) => chunks.push(c));
      stream.on('end', () => resolve(Buffer.concat(chunks)));
      stream.on('error', reject);
    });
  });
}

function zipExtractEntryTo(zip, entry, dest) {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (err, stream) => {
      if (err) return reject(err);
      const out = fs.createWriteStream(dest);
      stream.pipe(out);
      out.on('finish', resolve);
      out.on('error', reject);
      stream.on('error', reject);
    });
  });
}

// ---------------------------------------------------------------- RAR

async function rarList(file) {
  const { createExtractorFromFile } = await unrar();
  const extractor = await createExtractorFromFile({ filepath: file });
  const list = extractor.getFileList();
  return [...list.fileHeaders]
    .filter((h) => !h.flags.directory)
    .map((h) => ({ name: h.name.replace(/\\/g, '/'), size: h.unpSize }));
}

/** Extract selected files (or all when `names` is null) into `targetDir`. */
async function rarExtract(file, targetDir, names = null) {
  const { createExtractorFromFile } = await unrar();
  await fsp.mkdir(targetDir, { recursive: true });
  const extractor = await createExtractorFromFile({ filepath: file, targetPath: targetDir });
  const wanted = names ? new Set(names) : null;
  const result = extractor.extract({
    files: (h) => !h.flags.directory && (!wanted || wanted.has(h.name.replace(/\\/g, '/'))),
  });
  // Iterating the generator performs the extraction.
  // eslint-disable-next-line no-unused-vars
  for (const _ of result.files) { /* drain */ }
}

/** Read a few small files from a RAR into memory (e.g. cover + ComicInfo.xml). */
async function rarReadFiles(file, names) {
  const { createExtractorFromFile } = await unrar();
  // The in-memory extractor needs the whole file in memory; extracting to a temp dir is safer for big files.
  const os = require('os');
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'comicshelf-'));
  try {
    const extractor = await createExtractorFromFile({ filepath: file, targetPath: tmp });
    const wanted = new Set(names);
    const result = extractor.extract({ files: (h) => wanted.has(h.name.replace(/\\/g, '/')) });
    const out = {};
    for (const f of result.files) {
      const n = f.fileHeader.name.replace(/\\/g, '/');
      out[n] = await fsp.readFile(path.join(tmp, f.fileHeader.name));
    }
    return out;
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- Public API

/**
 * Inspect an archive and classify it.
 * Returns { format, pages:[names], comicInfoName, innerComics:[names], folders:{dir:[pages]} , kind }
 * kind: 'comic' | 'batch' | 'folders' | 'empty' | 'unsupported'
 */
async function inspect(file) {
  const format = await detectFormat(file);
  let names;
  if (format === 'zip') {
    const zip = await openZip(file);
    try {
      names = (await zipEntries(zip)).filter((e) => !/\/$/.test(e.fileName)).map((e) => e.fileName);
    } finally {
      zip.close();
    }
  } else if (format === 'rar') {
    names = (await rarList(file)).map((e) => e.name);
  } else {
    return { format, kind: 'unsupported', pages: [], innerComics: [], folders: {} };
  }

  names = names.filter((n) => !isJunk(n));
  const pages = names.filter((n) => IMAGE_EXT.test(n)).sort(naturalCompare);
  const innerComics = names.filter((n) => COMIC_EXT.test(n)).sort(naturalCompare);
  const comicInfoName = names.find((n) => /(^|\/)comicinfo\.xml$/i.test(n)) || null;

  const folders = {};
  for (const p of pages) {
    const dir = path.posix.dirname(p);
    (folders[dir] = folders[dir] || []).push(p);
  }

  let kind = 'comic';
  if (innerComics.length > 0 && innerComics.length >= pages.length / 20) kind = 'batch';
  else if (pages.length === 0) kind = 'empty';
  else if (looksLikeMultipleIssues(folders)) kind = 'folders';

  return { format, kind, pages, comicInfoName, innerComics, folders };
}

/**
 * A ZIP that holds several sibling folders full of images ("Issue 1/", "Issue 2/") is a batch of
 * loose issues, not one comic. One comic split into "chapter" folders is rare compared to this.
 */
function looksLikeMultipleIssues(folders) {
  const dirs = Object.keys(folders).filter((d) => folders[d].length >= 8);
  if (dirs.length < 2) return false;
  const parents = new Set(dirs.map((d) => path.posix.dirname(d)));
  return parents.size === 1 && dirs.every((d) => /\d/.test(path.posix.basename(d)));
}

/** Read named entries into memory. */
async function readEntries(file, names, format = null) {
  format = format || (await detectFormat(file));
  if (format === 'zip') {
    const zip = await openZip(file);
    try {
      const entries = await zipEntries(zip);
      const out = {};
      const wanted = new Set(names);
      for (const e of entries) {
        if (wanted.has(e.fileName)) out[e.fileName] = await zipReadEntry(zip, e);
      }
      return out;
    } finally {
      zip.close();
    }
  }
  if (format === 'rar') return rarReadFiles(file, names);
  throw new Error(`Unsupported archive format: ${format}`);
}

/** Extract named entries (all if null) to a directory, preserving relative paths. */
async function extractTo(file, targetDir, names = null, format = null) {
  format = format || (await detectFormat(file));
  await fsp.mkdir(targetDir, { recursive: true });
  if (format === 'rar') return rarExtract(file, targetDir, names);
  if (format !== 'zip') throw new Error(`Unsupported archive format: ${format}`);
  const zip = await openZip(file);
  try {
    const entries = await zipEntries(zip);
    const wanted = names ? new Set(names) : null;
    for (const e of entries) {
      if (/\/$/.test(e.fileName)) continue;
      if (wanted && !wanted.has(e.fileName)) continue;
      const dest = path.resolve(targetDir, e.fileName);
      if (!dest.startsWith(path.resolve(targetDir) + path.sep)) continue; // zip-slip guard
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      await zipExtractEntryTo(zip, e, dest);
    }
  } finally {
    zip.close();
  }
}

// ---------------------------------------------------------------- ComicInfo.xml

const xml = new XMLParser({ ignoreAttributes: true, parseTagValue: false, trimValues: true });

function splitList(v) {
  if (!v) return [];
  return String(v).split(/\s*,\s*/).map((x) => x.trim()).filter(Boolean);
}

/** Parse ComicRack-style ComicInfo.xml into our metadata shape. */
function parseComicInfo(buf) {
  let doc;
  try {
    doc = xml.parse(buf.toString('utf8'));
  } catch {
    return null;
  }
  const ci = doc && (doc.ComicInfo || doc.comicinfo);
  if (!ci) return null;
  const num = (v) => (v == null || v === '' ? null : parseInt(v, 10) || null);
  const credits = [];
  for (const [field, role] of [
    ['Writer', 'writer'], ['Penciller', 'penciller'], ['Inker', 'inker'], ['Colorist', 'colorist'],
    ['Letterer', 'letterer'], ['CoverArtist', 'cover'], ['Editor', 'editor'],
  ]) {
    for (const name of splitList(ci[field])) credits.push({ name, role });
  }
  const tags = [];
  for (const [field, kind] of [
    ['Characters', 'character'], ['Teams', 'team'], ['Locations', 'location'],
    ['StoryArc', 'story_arc'], ['Genre', 'genre'],
  ]) {
    for (const name of splitList(ci[field])) tags.push({ name, kind });
  }
  const year = num(ci.Year);
  const month = num(ci.Month);
  const day = num(ci.Day);
  let cvIssueId = null;
  const web = ci.Web ? String(ci.Web) : null;
  const m = web && web.match(/4000-(\d+)/);
  if (m) cvIssueId = parseInt(m[1], 10);
  const notes = ci.Notes ? String(ci.Notes) : '';
  const nm = notes.match(/\[CVDB(\d+)\]|Issue ID (\d+)/i);
  if (!cvIssueId && nm) cvIssueId = parseInt(nm[1] || nm[2], 10);

  return {
    series: ci.Series ? String(ci.Series) : null,
    issue: ci.Number != null && ci.Number !== '' ? String(ci.Number) : null,
    title: ci.Title ? String(ci.Title) : null,
    volumeYear: num(ci.Volume) && num(ci.Volume) > 1900 ? num(ci.Volume) : null,
    year,
    coverDate: year ? `${year}-${String(month || 1).padStart(2, '0')}-${String(day || 1).padStart(2, '0')}` : null,
    publisher: ci.Publisher ? String(ci.Publisher) : null,
    imprint: ci.Imprint ? String(ci.Imprint) : null,
    summary: ci.Summary ? String(ci.Summary) : null,
    count: num(ci.Count),
    pageCount: num(ci.PageCount),
    ageRating: ci.AgeRating ? String(ci.AgeRating) : null,
    manga: /yes/i.test(String(ci.Manga || '')),
    web,
    cvIssueId,
    credits,
    tags,
  };
}

module.exports = {
  IMAGE_EXT,
  COMIC_EXT,
  detectFormat,
  inspect,
  readEntries,
  extractTo,
  parseComicInfo,
  naturalCompare,
  mimeFor,
};
