# ComicShelf

An iTunes-style library and reader for comic book files. Drop in `.cbr` and `.cbz` files, or `.zip`
batches containing many comics. ComicShelf works out what each comic is using the
[ComicVine](https://comicvine.gamespot.com/) API, files and labels it, and gives you a reader built for comics.

It runs locally: a small Node.js server keeps your library, and you use it in your browser at
`http://localhost:4567`. It works on macOS, Windows and Linux, and you don't need to install `unrar`
(RAR support is built in through WebAssembly).

## Install on Windows

Download **`ComicShelf-Setup-<version>.exe`** and run it. You can get it from the repository's
GitHub Releases, from the *ComicShelf-Setup* artifact of the "ComicShelf Windows installer" Actions run, or by
building it yourself (see below).

- It installs for your user account only (into `%LOCALAPPDATA%\Programs\ComicShelf`), so **no administrator
  rights** are needed. Node.js is bundled, so there is nothing else to install.
- It adds Start menu entries **ComicShelf**, **Stop ComicShelf** and **Uninstall ComicShelf**, and optionally a
  desktop shortcut.
- **ComicShelf** starts the app in the background (no console window) and opens it in your default browser.
  Launching it again while it is running just opens the browser again. To stop it, use *Settings → Quit ComicShelf*
  or the *Stop ComicShelf* shortcut.
- Your comics and library live in `C:\Users\<you>\ComicShelf`, and the log is `ComicShelf\comicshelf.log` in the
  same folder. **Uninstalling never deletes them.** Updating means running a newer installer over the old one.
- The installer isn't code-signed, so Windows SmartScreen may say *"Windows protected your PC"*. Click
  **More info → Run anyway**.

### Building the installer

```bash
cd ComicShelf
npm install
npm run build:win     # → dist/ComicShelf-Setup-<version>.exe
```

This needs NSIS's `makensis` (`apt install nsis`, `brew install makensis`, or <https://nsis.sourceforge.io> on
Windows). The script downloads the official Node.js Windows runtime and checks its SHA-256 checksum. It then
installs the Windows builds of the dependencies and compiles the `ComicShelf.exe` launcher and the installer.

CI (`.github/workflows/comicshelf-windows.yml`) runs the tests and builds the installer. It then installs it on a
real Windows runner and runs `installer/smoke-test.js`, which launches the app, imports CBZ/CBR/batch files, reads
pages, stops the app and uninstalls it. Pushing a tag such as `comicshelf-v1.0.0` publishes the installer as a
GitHub Release.

## Quick start (any OS, from source)

Requires **Node.js 22.13 or newer**.

```bash
cd ComicShelf
npm install
npm start          # starts the server and opens your browser
```

1. Click **⚙ Settings** and paste your ComicVine API key. Keys are free: sign in at
   <https://comicvine.gamespot.com/api/>. Click **Test** to check the key.
2. Click **Import**. Either pick a folder of comics (sub-folders are scanned too), or drag and drop files anywhere
   in the window.
3. New comics are identified in the background. Comics the app isn't sure about go to **Needs Review**,
   where you confirm the match with one click.

By default your data lives in `~/ComicShelf` (`library.db`, cover thumbnails, a page cache) and imported comics
are stored and organised under `~/ComicShelf/Library`. Both locations can be changed (see *Configuration*).

## Features

### Library
- **Sidebar views:** All Comics, Series, Recently Added, Continue Reading, Unread, Favorites, Needs Review, plus
  browsing by **Publisher, Story Arc, Character, Team and Creator**.
- **Grid view** with adjustable cover size, unread dots, reading-progress bars and hover-to-read. **List view**
  with sortable columns (series, issue, title, year, publisher, writer, pages, progress, match status, rating).
- **Series pages** show the volume description from ComicVine, creators, story arcs, read progress,
  "Continue #N", and the **missing issues** in your run.
- **Inspector panel** shows full metadata: summary, credits by role, characters, teams, arcs, cover and on-sale
  dates, file info, star rating and favorite. Every name links to a filtered view.
- **Search** across series, titles, publishers, file names, issue numbers, years, creators and characters
  (`/` focuses it; `saga #2` works).
- **Reading lists:** create a list, then drag comics onto it in the sidebar or use the right-click menu.
- **Multi-select** (⌘/Ctrl-click, Shift-click, ⌘/Ctrl-A) with bulk mark read/unread, identify, add to list and remove.
  The right-click menu, arrow-key navigation, and **Enter** to read also work.

### Importing
- `.cbz` / `.cbr`, detected by **file signature** rather than extension, so a RAR misnamed `.cbz` still works.
  Misnamed files are renamed to the correct extension when copied into the library.
- **Batch archives:** a `.zip`/`.rar` containing comic files is unpacked and each comic is imported on its own.
  A zip of loose **issue folders** (`Saga 01/`, `Saga 02/` full of images) is split into separate CBZs.
- **ComicInfo.xml** (ComicRack/ComicTagger metadata) inside an archive is read and used. If it holds a
  ComicVine issue ID, the comic is matched exactly.
- **Duplicate detection** by content fingerprint, so re-importing a folder skips what you already have.
- Three import modes: **Copy** (default; originals untouched), **Move**, or **Keep in place** (never touches your files).

### Identification (ComicVine)
- The filename parser handles real-world scene names: `Amazing Spider-Man v5 001 (2018) (Digital) (Zone-Empire).cbr`,
  `Batman - The Long Halloween 01 (of 13) (1996).cbr`, `Saga #54`, `X-Men_015_(1992)`, `Batman 050 - The Wedding`,
  `Doom Patrol 1AU`, `Saga Vol. 01`, bare `001.cbz` inside a series folder, and more.
- Candidate volumes are scored on title similarity, publication year versus volume start year, issue-count
  plausibility and publisher. The issue is then looked up across the best volumes in **a single API call**.
- **Cover matching:** when `sharp` is installed (it is by default), close calls are settled by comparing a
  perceptual hash of your cover with ComicVine's covers.
- A match is **auto-applied only when it is confident and clearly ahead of the runner-up**. Everything else waits
  in *Needs Review* with the ranked candidates (covers, volume year, publisher, confidence %). A manual search
  dialog lets you browse a volume's issues to pick the right one.
- What gets saved: series, issue, title, publisher, volume year, cover and store dates, summary, and credits
  (writer, penciller, inker, colorist, letterer, cover, editor). Characters, teams, locations, story arcs and
  concepts are saved too.
- **API-friendly:** requests are serialised and spaced at least 1.1 s apart, every response is cached in SQLite
  (searches for 1 day, issues and volumes for 30 days), and rate-limit responses are backed off and retried.
  ComicVine allows roughly 200 requests per resource per hour.

### Organising files
With **Keep library folder organised** on (the default), identified comics in the library folder are renamed with
a template you can change:

```
{publisher}/{series} ({volumeYear})/{series} #{issue:3} ({year})
→ Image/Saga (2012)/Saga #054 (2018).cbz
```

Placeholders are `{publisher} {series} {volumeYear} {year} {issue} {issue:3} {title} {volume}`. Empty values
drop out along with their brackets. Names are made safe for Windows, macOS and Linux, and collisions get a
` (2)` suffix. Files imported with **Keep in place** are never renamed.

### Reader
- **Single page, two-page spreads, or automatic** (spreads in landscape windows). Covers and wide (double-page)
  scans are always shown alone, so spreads stay correctly paired.
- **Fit page / width / height / original**, zoom (buttons, `+`/`−`, Ctrl/⌘-scroll, double-click) and drag-to-pan.
- **Manga mode** (right-to-left), remembered per comic and switched on automatically when ComicInfo marks a comic as manga.
- **Navigation:** arrow keys, click the left or right edge, swipe on touch screens, mouse wheel, a page slider,
  and a thumbnail strip. **Space** scrolls down a tall page first, then turns the page.
- Controls hide while you read and reappear when you move toward the top or bottom edge. Black, gray or white
  background. Full screen.
- **Progress is saved automatically**; reaching the last page marks the comic read. The end screen offers
  **Read next issue**.
- Upcoming pages are preloaded. RAR archives are extracted once to a small disk cache, because solid RAR archives
  make page-by-page reads slow.

| Key | Action |
| --- | --- |
| `→` `←` | Next / previous page (reversed in manga mode) |
| `Space` / `⇧ Space` | Scroll, then turn the page forward / back |
| `Home` `End` | First / last page |
| `F` | Full screen |
| `D` | Cycle single / spread / auto |
| `M` | Toggle manga (right-to-left) |
| `W` `H` `P` `O` | Fit width / height / page / original |
| `+` `−` `0` | Zoom in / out / reset |
| `T` | Thumbnail strip |
| `N` | Next issue |
| `?` | Shortcut help |
| `Esc` | Close |

## Configuration

Environment variables:

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `4567` | HTTP port |
| `COMICSHELF_DATA` | `~/ComicShelf` | Database, covers and cache. The default library folder is `<data>/Library`. |
| `COMICVINE_API_KEY` | — | Pre-fill the API key (otherwise set it in Settings) |
| `COMICSHELF_ALLOW_REMOTE` | unset | Set to `1` to listen on all interfaces, for example to read on a tablet over your LAN |

By default the server listens on `127.0.0.1` only and rejects requests whose `Host` header isn't local. This
protects against DNS-rebinding attacks from websites. Only turn on `COMICSHELF_ALLOW_REMOTE` on a network you trust:
there is no login.

Everything else (library folder, import mode, naming template, auto-identify, auto-organise, auto-accept
confidence) is in **Settings**.

## Development

```bash
npm test     # node:test suite: parser, archives (ZIP + real RAR), matcher, library, HTTP API
npm run serve
```

The tests build real CBZ and CBR fixtures, including a minimal RAR4 writer in `test/helpers/fixtures.js`, so no
`rar` binary is needed. ComicVine is replaced by a fake in `test/helpers/fakecv.js`.

```
installer/       Windows installer (NSIS scripts, build script, Windows smoke test)
src/
  server.js      Express app + REST API
  launcher.js    desktop launcher: single instance, free-port pick, log file, --stop
  library.js     import, batch expansion, identification, organising, queries, reading progress
  archive.js     ZIP/RAR access, format sniffing, page ordering, ComicInfo.xml
  parser.js      filename → series / issue / volume / year
  comicvine.js   API client (throttling, caching, retries, normalisation)
  matcher.js     candidate scoring and auto-accept rules
  imaging.js     thumbnails + perceptual cover hashes (optional sharp)
  jobs.js        background job lanes with progress
  db.js          SQLite schema (node:sqlite)
public/
  index.html, css/app.css
  js/app.js      library UI (views, inspector, dialogs, drag & drop)
  js/reader.js   the reader
```

### Not supported (yet)
- `.cb7` (7-Zip) and `.cbt` (tar) archives, and PDFs.
- Writing ComicInfo.xml back into archives.
- Accounts and users: it is a single-user app.
