import assert from 'node:assert/strict';
import { setImmediate as turn, setTimeout as delay } from 'node:timers/promises';
import { checkInstallation, projectPaths } from './local.ts';
import { inspect } from './trial.ts';

function observedController() {
  const controller = new AbortController();
  const { signal } = controller;
  let fired = 0;
  const caller = () => { fired++; };
  signal.addEventListener('abort', caller);
  return {
    controller, signal,
    async retained(calls: number) {
      const sample = await inspect(signal, [caller], calls);
      assert.equal(sample.stable, true);
      assert.equal(sample.missing, 0);
      assert.equal(fired, Number(signal.aborted));
      return sample.added;
    },
  };
}

async function run(seconds: number) {
  assert.ok((await checkInstallation()).ok, 'Invalid local installation');
  const entry = new URL('node_modules/pmap-706/index.js', projectPaths().root);
  const { default: map } = await import(entry.href) as typeof import('pmap-706');
  const shared = observedController();
  let calls = 0;
  // Same fixed two-job queue as examples/queue, with only the validated candidate.
  function queue(jobs: ((signal: AbortSignal) => number | Promise<number>)[], signal = shared.signal) {
    calls++;
    return map(jobs, job => job(signal), { signal, concurrency: 2 });
  }
  async function ordered() {
    const values = await queue([async () => { await turn(); return 1; }, () => 2, () => 3]);
    assert.deepEqual(values, [1, 2, 3]);
  }

  const wallStart = Date.now();
  const startedAt = new Date(wallStart).toISOString();
  const start = performance.now();
  // A timer can wake just before its deadline. Recheck both clocks before
  // starting the burst so the last drain itself covers the requested interval.
  async function pace(offset: number) {
    const target = start + offset;
    const wallTarget = wallStart + offset;
    do {
      await delay(Math.max(1, Math.ceil(target - performance.now()), wallTarget - Date.now()));
    } while (performance.now() < target || Date.now() < wallTarget);
  }

  for (let batch = 1; batch <= seconds; batch++) {
    calls = 0;
    // Absolute deadlines prevent accumulating timer drift over a six-hour run.
    for (let i = 1; i <= 20; i++) {
      await ordered();
      await pace((batch - 1) * 1000 + i * 50);
    }
    const steady = calls;
    await Promise.all(Array.from({ length: 7 }, ordered));
    const burst = calls - steady;
    const failure = new Error('job failed');
    await assert.rejects(queue([() => { throw failure; }]), error => error === failure);

    const pre = observedController();
    const cancelled = new Error('cancelled before submission');
    pre.controller.abort(cancelled);
    let entered = false;
    await assert.rejects(queue([() => { entered = true; return 1; }], pre.signal), error => error === cancelled);
    assert.equal(entered, false);

    const active = observedController();
    const reason = new Error('cancelled during work');
    const release = Promise.withResolvers<number>();
    const drained = Promise.withResolvers<void>();
    const pending = queue([async () => {
      active.controller.abort(reason);
      try { return await release.promise; } finally { drained.resolve(); }
    }], active.signal);
    await assert.rejects(pending, error => error === reason);
    release.resolve(1);
    await drained.promise;
    assert.equal(shared.signal.aborted, false);
    const retained = Math.max(...await Promise.all([
      shared.retained(calls - 2), pre.retained(1), active.retained(1),
    ]));
    const { rss, heapUsed } = process.memoryUsage();
    console.log(JSON.stringify({
      batch, pid: process.pid, startedAt, finishedAt: new Date().toISOString(),
      elapsedMs: Math.floor(performance.now() - start), calls, steady, burst, retained,
      rss, heapUsed, peakRssBytes: Math.max(rss, process.resourceUsage().maxRSS * 1024),
    }));
    assert.equal(retained, 0);
  }
}

const seconds = Number(process.argv[2]);
assert.ok(process.argv.length === 3 && Number.isInteger(seconds) && seconds >= 1 && seconds <= 21_600);
const deadline = setTimeout(() => process.exit(3), seconds * 1000 + 5000);
try { await run(seconds); } finally { clearTimeout(deadline); }
