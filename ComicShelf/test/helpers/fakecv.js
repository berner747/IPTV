'use strict';
/** A fake ComicVine `fetch` that routes by resource path and records calls. */
function fakeComicVine({ volumes = [], issues = [], details = {} } = {}) {
  const calls = [];
  const ok = (results, extra = {}) => ({ ok: true, status: 200, json: async () => ({ status_code: 1, error: 'OK', results, ...extra }) });
  const fetch = async (url) => {
    const u = new URL(url);
    calls.push(u);
    const p = u.pathname.replace(/^\/api\//, '');
    if (p === 'search/' || p === 'volumes/') {
      const q = (u.searchParams.get('query') || u.searchParams.get('filter').replace(/^name:/, '')).toLowerCase();
      const words = q.split(/\s+/);
      return ok(volumes.filter((v) => words.some((w) => v.name.toLowerCase().includes(w))));
    }
    if (p === 'issues/') {
      const f = Object.fromEntries(u.searchParams.get('filter').split(',').map((x) => x.split(':')));
      const vols = f.volume.split('|').map(Number);
      return ok(issues.filter((i) => vols.includes(i.volume.id) && (f.issue_number == null || i.issue_number === f.issue_number)));
    }
    let m;
    if ((m = p.match(/^issue\/4000-(\d+)\/$/))) {
      const d = details[m[1]];
      return d ? ok(d) : { ok: true, status: 200, json: async () => ({ status_code: 101, error: 'Object Not Found' }) };
    }
    if ((m = p.match(/^volume\/4050-(\d+)\/$/))) return ok(volumes.find((v) => v.id === Number(m[1])));
    return { ok: false, status: 404, json: async () => ({}) };
  };
  return { fetch, calls };
}

const vol = (id, name, start_year, count_of_issues, publisher = 'DC Comics') => ({ id, name, start_year: String(start_year), count_of_issues, publisher: { name: publisher }, image: {} });
const iss = (id, volume, issue_number, cover_date) => ({ id, issue_number, cover_date, volume: { id: volume.id, name: volume.name }, image: {} });

module.exports = { fakeComicVine, vol, iss };
