'use strict';
/**
 * Background jobs with progress reporting. Each job runs in a named lane; lanes run one task at a
 * time, so a long ComicVine identification run never blocks imports (and vice versa).
 */
class Jobs {
  constructor() {
    this.jobs = new Map();
    this.lanes = new Map();
    this.nextId = 1;
  }

  /**
   * Start a job.
   * @param {string} lane     e.g. 'import' | 'identify' | 'organize'
   * @param {string} label    shown in the UI
   * @param {Array} items     work items
   * @param {(item, job) => Promise<any>} worker
   */
  start(lane, label, items, worker) {
    const job = {
      id: this.nextId++, lane, label, total: items.length, done: 0, failed: 0,
      status: 'queued', errors: [], current: null, startedAt: Date.now(), finishedAt: null, results: [],
    };
    this.jobs.set(job.id, job);
    const prev = this.lanes.get(lane) || Promise.resolve();
    const run = prev.then(async () => {
      job.status = 'running';
      for (const item of items) {
        if (job.status === 'cancelled') break;
        job.current = typeof item === 'object' && item && item.label ? item.label : String(item);
        try {
          const r = await worker(item, job);
          if (r !== undefined) job.results.push(r);
        } catch (e) {
          job.failed++;
          if (job.errors.length < 200) job.errors.push({ item: job.current, error: e.message });
          if (e.fatal) {
            job.status = 'failed';
            break;
          }
        }
        job.done++;
      }
      if (job.status === 'running') job.status = 'done';
      job.current = null;
      job.finishedAt = Date.now();
      this.prune();
    });
    this.lanes.set(lane, run.catch(() => {}));
    job.promise = run;
    return job;
  }

  cancel(id) {
    const job = this.jobs.get(id);
    if (job && (job.status === 'running' || job.status === 'queued')) job.status = 'cancelled';
    return job;
  }

  list() {
    return [...this.jobs.values()].map(({ promise, results, ...j }) => j).reverse();
  }

  get active() {
    return [...this.jobs.values()].some((j) => j.status === 'running' || j.status === 'queued');
  }

  prune() {
    const finished = [...this.jobs.values()].filter((j) => j.finishedAt);
    for (const j of finished.slice(0, Math.max(0, finished.length - 20))) this.jobs.delete(j.id);
  }
}

module.exports = { Jobs };
