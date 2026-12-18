import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { runEndurance, verifyEndurance } from '../src/endurance.ts';

async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'ghostshift-endurance-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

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
  const [first, second] = await Promise.all([runEndurance(directory, 2), runEndurance(directory, 1)]);
  assert.ok(performance.now() - start >= 2000);
  assert.notEqual(first.log, second.log);
  assert.equal(first.log, basename(first.log));
  assert.equal(first.seconds, 2);
  assert.equal(first.batches, 2);
  assert.equal(first.calls, 60);
  assert.equal(first.maxRetained, 0);
  assert.ok(first.elapsedMs >= 2000);
  assert.ok(Date.parse(first.finishedAt) > Date.parse(first.startedAt));
  assert.ok(first.peakRssBytes > 0);
  const path = join(directory, first.log);
  assert.equal((await stat(path)).mode & 0o077, 0);
  const raw = await readFile(path, 'utf8');
  assert.equal(first.sha256, createHash('sha256').update(raw).digest('hex'));
  const rows = raw.trimEnd().split('\n').map(line => JSON.parse(line));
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
