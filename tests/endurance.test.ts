import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { runEndurance, verifyEndurance, type Endurance, type EnduranceProgress } from '../src/endurance.ts';

async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'ghostshift-endurance-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

// Simulate the log format only. No worker, shift, or elapsed-time claim is created.
const epoch = Date.UTC(2026, 11, 18, 22);
const utc = (ms: number) => new Date(epoch + ms).toISOString();
function batch(n: number) {
  return {
    batch: n, pid: 123, startedAt: utc(0), finishedAt: utc(n * 1000), elapsedMs: n * 1000,
    calls: 30, steady: 20, burst: 7, retained: 0, rss: 50_000_000, heapUsed: 8_000_000, peakRssBytes: 51_000_000,
  };
}

async function writeLog(directory: string, rows: ReturnType<typeof batch>[], seconds = rows.length): Promise<Endurance> {
  const log = 'endurance-11111111-2222-4333-8444-555555555555.jsonl';
  const raw = rows.map(row => JSON.stringify(row) + '\n').join('');
  await writeFile(join(directory, log), raw, { mode: 0o600 });
  const { elapsedMs, finishedAt, peakRssBytes } = rows.at(-1)!;
  return {
    seconds, elapsedMs, batches: seconds, calls: seconds * 30, maxRetained: 0, peakRssBytes,
    startedAt: rows[0].startedAt, finishedAt, log, sha256: createHash('sha256').update(raw).digest('hex'),
  };
}

test('a full-size simulated log verifies across midnight with all 21,600 batches and 648,000 calls', async t => {
  const directory = await fixture(t);
  const rows = Array.from({ length: 21_600 }, (_, i) => batch(i + 1));
  const summary = await writeLog(directory, rows);
  assert.equal(summary.calls, 648_000);
  assert.equal(summary.elapsedMs, 21_600_000);
  assert.ok((await stat(join(directory, summary.log))).size > 4 * 1024 * 1024);
  await verifyEndurance(directory, summary);
  await assert.rejects(verifyEndurance(directory, { ...summary, calls: summary.calls - 30 }));
  // All batches are present and the digest matches, but the UTC interval is short.
  rows.at(-1)!.finishedAt = utc(21_599_999);
  await assert.rejects(verifyEndurance(directory, await writeLog(directory, rows)), /Invalid or incomplete/);
});

test('matching digests cannot rescue interrupted, malformed or clock-shifted segments', async t => {
  const directory = await fixture(t);
  for (const change of [
    { pid: 456 }, { batch: 1 }, { startedAt: utc(1) }, { elapsedMs: 1999 },
    { finishedAt: utc(2000).replace('Z', '+00:00') },
    { finishedAt: utc(3000) }, // Suspension shorter than the five-second gap limit.
    { elapsedMs: 3000 }, // UTC moves backwards relative to the monotonic clock.
    { elapsedMs: 6001, finishedAt: utc(6001) }, // Both clocks show a gap.
    { calls: 29 }, { burst: 6 }, { steady: 19 }, { retained: 1 }, { rss: 0 }, { heapUsed: -1 },
    { interrupted: true },
  ]) {
    const summary = await writeLog(directory, [batch(1), { ...batch(2), ...change }]);
    await assert.rejects(verifyEndurance(directory, summary), /Invalid or incomplete/, JSON.stringify(change));
  }
  const incomplete = await writeLog(directory, [batch(1)], 2);
  await assert.rejects(verifyEndurance(directory, incomplete), /Invalid or incomplete/);
});

test('endurance rejects invalid durations before launching or logging', async t => {
  const directory = await fixture(t);
  for (const seconds of [-1, 0, 1.5, 21_601, Infinity, NaN]) {
    await assert.rejects(runEndurance(directory, seconds), /duration/);
  }
  assert.deepEqual(await readdir(directory), []);
});

test('short endurance runs keep independent, continuous, checkable worker evidence', async t => {
  const directory = await fixture(t);
  const start = performance.now();
  const updates: EnduranceProgress[] = [];
  const [first, second] = await Promise.all([
    runEndurance(directory, 2, point => updates.push(point)), runEndurance(directory, 1),
  ]);
  assert.ok(performance.now() - start >= 2000);
  assert.notEqual(first.log, second.log);
  assert.equal(first.log, basename(first.log));
  assert.equal(first.seconds, 2);
  assert.equal(first.batches, 2);
  assert.equal(first.calls, 60);
  assert.equal(updates.length, 2);
  assert.deepEqual(updates.at(-1), { batches: 2, elapsedMs: first.elapsedMs, calls: 60,
    finishedAt: first.finishedAt, peakRssBytes: first.peakRssBytes, maxRetained: 0 });
  assert.equal(first.maxRetained, 0);
  assert.ok(first.elapsedMs >= 2000);
  assert.ok(Date.parse(first.finishedAt) - Date.parse(first.startedAt) >= 2000);
  assert.ok(first.peakRssBytes > 0);
  const path = join(directory, first.log);
  assert.equal((await stat(path)).mode & 0o077, 0);
  const raw = await readFile(path, 'utf8');
  assert.equal(first.sha256, createHash('sha256').update(raw).digest('hex'));
  const rows = raw.trimEnd().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(updates.map(p => [p.batches, p.elapsedMs, p.calls, p.finishedAt]),
    rows.map(r => [r.batch, r.elapsedMs, r.batch * r.calls, r.finishedAt]));
  assert.deepEqual(rows.map(r => [r.batch, r.calls, r.steady, r.burst, r.retained]),
    [[1, 30, 20, 7, 0], [2, 30, 20, 7, 0]]);
  assert.notEqual(rows[0].pid, process.pid);
  assert.equal(rows[0].pid, rows[1].pid);
  assert.equal(rows[1].elapsedMs, first.elapsedMs);
  await verifyEndurance(directory, first);
  await assert.rejects(verifyEndurance(directory, { ...first, seconds: 21_600 }));
  await assert.rejects(verifyEndurance(directory, { ...first, log: '../' + first.log }));
  for (const change of [{ pid: process.pid }, { batch: 3 }, { elapsedMs: 9000 }, { retained: 1 },
    { peakRssBytes: 300 * 1024 * 1024 }, { heapUsed: rows[1].heapUsed + 1 }]) {
    await writeFile(path, [rows[0], { ...rows[1], ...change }].map(r => JSON.stringify(r) + '\n').join(''));
    await assert.rejects(verifyEndurance(directory, first));
  }
  await writeFile(path, raw.split('\n')[0] + '\n');
  await assert.rejects(verifyEndurance(directory, first));
  await rm(path);
  await assert.rejects(verifyEndurance(directory, first));
  await symlink(join(directory, second.log), path);
  await assert.rejects(verifyEndurance(directory, first));
  await verifyEndurance(directory, second);
});
