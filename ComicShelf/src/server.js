'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const express = require('express');
const multer = require('multer');
const { Library, httpError } = require('./library');

const DRIVES = '::drives';

/** Windows drive roots that exist (C:\, D:\, ...). */
async function listDrives() {
  const out = [];
  for (const l of 'CDEFGHIJKLMNOPQRSTUVWXYZAB') {
    const root = `${l}:\\`;
    try {
      await fs.promises.access(root);
      out.push({ name: `${l}:`, path: root });
    } catch { /* not present */ }
  }
  return out;
}

function createApp(lib, { onQuit } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));

  // Only accept requests addressed to this machine (blocks DNS-rebinding from web pages)
  app.use((req, res, next) => {
    const host = (req.headers.host || '').replace(/:\d+$/, '');
    if (process.env.COMICSHELF_ALLOW_REMOTE === '1' || ['localhost', '127.0.0.1', '[::1]', '::1'].includes(host)) return next();
    res.status(403).send('ComicShelf only accepts local connections. Set COMICSHELF_ALLOW_REMOTE=1 to allow LAN access.');
  });

  app.use(express.static(path.join(__dirname, '..', 'public'), { index: 'index.html', maxAge: 0 }));

  const api = express.Router();
  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).then((r) => {
    if (r !== undefined && !res.headersSent) res.json(r);
  }).catch(next);
  const id = (req) => {
    const n = parseInt(req.params.id, 10);
    if (!Number.isFinite(n)) throw httpError(400, 'Bad id');
    return n;
  };

  // ---- library
  api.get('/stats', wrap(() => lib.stats()));
  api.get('/comics', wrap((req) => lib.listComics(req.query)));
  api.get('/comics/:id', wrap((req) => lib.getComic(id(req))));
  api.patch('/comics/:id', wrap((req) => lib.updateComic(id(req), req.body || {})));
  api.post('/comics/bulk', wrap((req) => lib.bulkUpdate(req.body.ids || [], req.body.patch || {})));
  api.delete('/comics/:id', wrap((req) => lib.removeComic(id(req), { deleteFile: req.query.deleteFile === '1' })));

  api.get('/comics/:id/cover', wrap(async (req, res) => {
    const c = lib.getComicRow(id(req));
    if (!c.cover_file) throw httpError(404, 'No cover');
    res.set('Cache-Control', 'private, max-age=86400');
    res.sendFile(path.join(lib.coversDir, c.cover_file));
  }));
  api.get('/comics/:id/pages', wrap(async (req) => {
    const list = await lib.pageList(id(req));
    return { count: list.pages.length, names: list.pages };
  }));
  api.get('/comics/:id/pages/:n', wrap(async (req, res) => {
    const { buffer, mime } = await lib.page(id(req), parseInt(req.params.n, 10));
    res.set('Content-Type', mime);
    res.set('Cache-Control', 'private, max-age=3600');
    res.send(buffer);
  }));
  api.put('/comics/:id/progress', wrap((req) => {
    const c = lib.setProgress(id(req), req.body.page);
    return { read_page: c.read_page, read_status: c.read_status };
  }));
  api.get('/comics/:id/next', wrap((req) => ({ next: lib.nextInSeries(id(req)) })));

  // ---- identification
  api.post('/comics/:id/identify', wrap((req) => lib.identify(id(req), { force: true })));
  api.post('/comics/:id/candidates', wrap((req) => lib.searchCandidates(id(req), req.body || {})));
  api.get('/comicvine/volumes/:vid/issues', wrap((req) => lib.volumeIssues(parseInt(req.params.vid, 10))));
  api.post('/comics/:id/match', wrap((req) => {
    if (!req.body.cv_issue_id) throw httpError(400, 'cv_issue_id required');
    return lib.applyIssue(id(req), parseInt(req.body.cv_issue_id, 10));
  }));
  api.post('/comics/identify', wrap((req) => jobSummary(lib.queueIdentify(req.body.ids || [], { force: true }))));
  api.post('/library/identify-all', wrap((req) => jobSummary(lib.identifyAll({ includeReview: Boolean(req.body && req.body.includeReview) }))));

  // ---- organisation
  api.post('/comics/:id/organize', wrap((req) => lib.organize(id(req))));
  api.post('/library/organize-all', wrap(() => jobSummary(lib.organizeAll())));
  api.post('/library/prune', wrap(() => lib.pruneMissing()));

  // ---- browsing
  api.get('/series', wrap((req) => lib.listSeries(req.query)));
  api.get('/series/:key', wrap((req) => lib.seriesDetail(req.params.key)));
  api.get('/browse/:kind', wrap((req) => lib.browse(req.params.kind)));

  // ---- reading lists
  api.get('/collections', wrap(() => lib.listCollections()));
  api.post('/collections', wrap((req) => lib.createCollection(req.body.name)));
  api.patch('/collections/:id', wrap((req) => { lib.renameCollection(id(req), req.body.name); return { ok: true }; }));
  api.delete('/collections/:id', wrap((req) => { lib.deleteCollection(id(req)); return { ok: true }; }));
  api.post('/collections/:id/items', wrap((req) => { lib.addToCollection(id(req), req.body.ids || []); return { ok: true }; }));
  api.delete('/collections/:id/items', wrap((req) => { lib.removeFromCollection(id(req), req.body.ids || []); return { ok: true }; }));
  api.put('/collections/:id/order', wrap((req) => { lib.reorderCollection(id(req), req.body.ids || []); return { ok: true }; }));

  // ---- import
  api.post('/library/import', wrap(async (req) => {
    if (!req.body.path) throw httpError(400, 'path required');
    return jobSummary(await lib.startImport(req.body.path, { mode: req.body.mode }));
  }));
  const upload = multer({
    dest: path.join(lib.incomingDir, 'uploads'),
    limits: { fileSize: 8 * 1024 * 1024 * 1024 },
    fileFilter: (req, file, cb) => cb(null, /\.(cbr|cbz|zip|rar)$/i.test(file.originalname)),
  });
  api.post('/library/upload', upload.array('files', 500), wrap((req) => {
    const files = (req.files || []).map((f) => ({ path: f.path, name: Buffer.from(f.originalname, 'latin1').toString('utf8') }));
    if (!files.length) throw httpError(400, 'No comic files (.cbr, .cbz, .zip, .rar) in upload');
    return jobSummary(lib.startUploadImport(files));
  }));
  api.get('/fs/list', wrap(async (req) => {
    if (req.query.path === DRIVES) {
      return { path: '', parent: null, dirs: await listDrives(), comics: 0, drives: true };
    }
    const dir = path.resolve((req.query.path || os.homedir()).replace(/^~(?=$|[\\/])/, os.homedir()));
    const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => {
      throw httpError(400, `Cannot read ${dir}`);
    });
    const isRoot = path.dirname(dir) === dir;
    return {
      path: dir,
      // On Windows, going up from a drive root shows the list of drives
      parent: !isRoot ? path.dirname(dir) : process.platform === 'win32' ? DRIVES : null,
      dirs: entries
        .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !e.name.startsWith('$'))
        .map((e) => ({ name: e.name, path: path.join(dir, e.name) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      comics: entries.filter((e) => e.isFile() && /\.(cbr|cbz|zip|rar)$/i.test(e.name)).length,
    };
  }));

  // ---- app control (used by the desktop launcher)
  api.get('/ping', wrap(() => ({ app: 'comicshelf', pid: process.pid, desktop: Boolean(onQuit) })));
  api.post('/app/quit', wrap((req, res) => {
    if (!onQuit) throw httpError(400, 'Quit is only available in the desktop app.');
    res.json({ ok: true });
    setTimeout(onQuit, 100);
  }));

  // ---- jobs & settings
  api.get('/jobs', wrap(() => ({ active: lib.jobs.active, jobs: lib.jobs.list() })));
  api.post('/jobs/:id/cancel', wrap((req) => jobSummary(lib.jobs.cancel(id(req)))));
  api.get('/settings', wrap(() => lib.settings.all()));
  api.put('/settings', wrap((req) => {
    lib.settings.set(req.body || {});
    return lib.settings.all();
  }));
  api.post('/settings/test-comicvine', wrap(async () => {
    const r = await lib.cv.searchVolumes('Batman', 1);
    return { ok: true, sample: r[0] ? r[0].name : null };
  }));

  app.use('/api', api);
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status || (err.code === 'NO_KEY' || err.code === 'BAD_KEY' ? 400 : err.code === 'RATE_LIMIT' ? 429 : 500);
    if (status >= 500) console.error(err);
    res.status(status).json({ error: err.message, code: err.code });
  });
  return app;
}

function jobSummary(job) {
  if (!job) return null;
  const { promise, results, ...rest } = job;
  return rest;
}

/**
 * Start the server. Resolves with { url, port, close } once listening.
 * @param {object} [opts] { port, open, desktop }
 */
function main(opts = {}) {
  const dataDir = path.resolve(process.env.COMICSHELF_DATA || path.join(os.homedir(), 'ComicShelf'));
  const port = opts.port || parseInt(process.env.PORT || '4567', 10);
  const host = process.env.COMICSHELF_ALLOW_REMOTE === '1' ? '0.0.0.0' : '127.0.0.1';
  const open = opts.open ?? process.argv.includes('--open');
  const lib = new Library({ dataDir });
  let server;
  const shutdown = () => {
    if (server) server.close();
    lib.close();
    process.exit(0);
  };
  const app = createApp(lib, { onQuit: opts.desktop ? shutdown : null });
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  return new Promise((resolve, reject) => {
    // http.createServer + listen: Express 5's app.listen() calls back even when listening fails
    server = require('http').createServer(app);
    server.listen(port, host, () => {
      const url = `http://localhost:${port}`;
      console.log(`\n  ComicShelf is running → ${url}`);
      console.log(`  Data folder:    ${dataDir}`);
      console.log(`  Library folder: ${lib.libraryDir}\n`);
      if (open) openBrowser(url);
      resolve({ url, port, close: shutdown });
    });
    server.on('error', (e) => {
      lib.close();
      reject(e);
    });
  });
}

function openBrowser(url) {
  const { spawn } = require('child_process');
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  spawn(cmd, args, { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e.code === 'EADDRINUSE' ? `Port already in use. Set PORT to another number.` : e);
    process.exit(1);
  });
}

module.exports = { createApp, main, openBrowser };
