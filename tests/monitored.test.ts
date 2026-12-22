import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../src/cli.ts';
import { previousShift, startMonitoredShift, type Monitor } from '../src/maintenance.ts';
import { planReviews } from '../src/portfolio.ts';
import { finishedNight } from '../src/night.ts';
import { projectPaths } from '../src/local.ts';
import { createView, publishView, syncView } from '../src/view.ts';

test('monitored rehearsal exercises all three applications and restores completed stages without proposals', async t => {
  const root = fileURLToPath(projectPaths().root);
  const id = randomUUID();
  const out = join(root, '.ghostshift', 'runs', id);
  const folder = join(root, '.ghostshift/shifts', id);
  const updates: string[] = [];
  let samples = 0;
  let refreshes = 0;
  const milestones: number[] = [];
  let restored = 0;
  const monitor: Monitor = {
    signal: { revision: 'a'.repeat(40), analysisId: 'test', total: 0, items: [],
      action: 'proceed', reason: 'No unresolved issues on main' },
    stage: (event, decision) => {
      updates.push(event.stage);
      if (event.stage === 'measure') {
        assert.equal(decision.candidate, null);
        assert.equal(decision.previews?.length, 3);
        assert.ok(decision.previews?.every(item => item.testHash === decision.baseline?.testHash));
      }
    },
    refresh: async () => { refreshes++; },
    milestone: async (slot, decision, signal) => {
      assert.equal(updates.at(-1), 'sonar');
      assert.equal(signal.aborted, false);
      assert.equal(decision.runId, id);
      milestones.push(slot);
    },
    restore: d => { restored = d.events.length; },
    batch: point => { assert.equal(point.batches, ++samples); },
  };
  const d = await startMonitoredShift(id, 'offline-rehearsal', launch, monitor);
  const index = join(folder, '..', 'latest-offline-60-' + monitor.signal.revision);
  t.after(async () => {
    for (const path of [out, folder, index, ...(d.calibrationRunId ? [join(root, '.ghostshift', d.calibrationRunId)] : [])]) {
      await rm(path, { recursive: true, force: true });
    }
  });
  assert.equal(d.status, 'verified', d.reason);
  assert.equal(d.calls, 0);
  assert.equal((await stat(out)).mode & 0o777, 0o700);
  await assert.rejects(stat(join(root, 'runs', id)), { code: 'ENOENT' });
  const plan = d.portfolio!.plan!;
  assert.equal(plan.samples, 20);
  assert.deepEqual(plan.queue.map(item => item.name), ['ms', 'bytes']);
  assert.ok(updates.indexOf('plan') > updates.indexOf('apply'));
  assert.ok(updates.indexOf('plan') < updates.indexOf('assess ms'));
  const next = { ...d, runId: randomUUID() };
  const previous = await previousShift(next);
  const followup = await planReviews({ ...d.portfolio!, ...plan }, previous);
  assert.equal(followup.queue[1].action, 'reassess');
  assert.equal(followup.queue[1].previousRunId, id);
  assert.equal(await previousShift({ ...next, mode: 'local' }), undefined);
  assert.equal(await previousShift({ ...next, seconds: 21_600 }), undefined);
  assert.equal(await previousShift({ ...next, mode: 'local' }, id), undefined);
  await writeFile(index, '../not-a-run');
  assert.equal(await previousShift(next), undefined);
  assert.equal((await previousShift(next, id))?.runId, id);
  assert.deepEqual(d.previews?.find(item => item.version === d.candidate?.version), d.candidate);
  assert.ok(d.handoffs[1].evidenceIds.includes('queue-previews'));
  assert.equal(samples, 60);
  assert.ok(refreshes >= 3);
  assert.deepEqual(d.handoffs[1].edit, { package: 'p-map', from: '7.0.2', to: '7.0.6' });
  assert.deepEqual(d.portfolio?.reviews.map(r => [r.trial.name, r.status, r.confirmed]),
    [['ms', 'accepted', true], ['bytes', 'rejected', true]]);
  assert.equal(d.portfolio?.reviews[1].handoff.edit, null);
  assert.ok(updates.indexOf('compare ms') > updates.indexOf('apply'));
  assert.ok(updates.indexOf('compare bytes') < updates.indexOf('verify'));
  assert.ok(finishedNight(d, 'offline-rehearsal', 1));
  assert.equal(finishedNight(d, 'live', 1), false);
  const desk = createView(id, 'offline-rehearsal', monitor.signal);
  desk.state = 'verified';
  syncView(desk, d);
  publishView(out, desk);
  assert.equal(desk.changes.filter(c => c.status === 'accepted').length, 2);
  assert.equal(desk.changes.filter(c => c.status === 'rejected').length, 3);
  assert.match(await readFile(join(out, 'review.md'), 'utf8'), /2 accepted/);
  const additions: string[] = [];
  for (const [dir, name, from, to] of [['queue', 'p-map', '7.0.2', '7.0.6'], ['ms', 'ms', '2.0.0', '2.1.3']]) {
    const app = JSON.parse(await readFile(join(root, 'examples', dir, 'package.json'), 'utf8'));
    if (app.dependencies[name] === from) additions.push(`+    "${name}": "${to}"`);
    else assert.equal(app.dependencies[name], to);
  }
  const patch = join(out, 'proposals.patch');
  const dashboard = await readFile(join(out, 'dashboard.html'), 'utf8');
  assert.equal(dashboard.includes('proposals.patch'), additions.length > 0);
  if (additions.length) {
    const diff = await readFile(patch, 'utf8');
    assert.deepEqual(diff.split('\n').filter(line => line.startsWith('+ ')), additions);
    assert.doesNotMatch(diff, /bytes/);
  } else await assert.rejects(readFile(patch), { code: 'ENOENT' });
  const replay = await startMonitoredShift(id, 'offline-rehearsal', async () => assert.fail('unexpected trial'), monitor, true);
  assert.equal(restored, 7);
  assert.equal(samples, 60);
  assert.deepEqual(replay, d);
  assert.deepEqual(milestones, [1, 5]);
});
