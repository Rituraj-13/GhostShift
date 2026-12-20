import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../src/cli.ts';
import { startMonitoredShift, type Monitor } from '../src/maintenance.ts';
import { finishedNight } from '../src/night.ts';
import { projectPaths } from '../src/local.ts';
import { createView, publishView, syncView } from '../src/view.ts';

test('monitored rehearsal exercises all three applications and restores completed stages without proposals', async t => {
  const root = fileURLToPath(projectPaths().root);
  const id = randomUUID();
  const out = join(root, 'runs', id);
  const folder = join(root, '.ghostshift/shifts', id);
  const updates: string[] = [];
  let samples = 0;
  let refreshes = 0;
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
    restore: d => { restored = d.events.length; },
    batch: point => { assert.equal(point.batches, ++samples); },
  };
  const d = await startMonitoredShift(id, 'offline-rehearsal', launch, monitor);
  t.after(async () => {
    for (const path of [out, folder, ...(d.calibrationRunId ? [join(root, '.ghostshift', d.calibrationRunId)] : [])]) {
      await rm(path, { recursive: true, force: true });
    }
  });
  assert.equal(d.status, 'verified', d.reason);
  assert.equal(d.calls, 0);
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
  const patch = await readFile(join(out, 'proposals.patch'), 'utf8');
  assert.match(patch, /\+    "p-map": "7\.0\.6"/);
  assert.match(patch, /\+    "ms": "2\.1\.3"/);
  assert.doesNotMatch(patch, /bytes/);
  const replay = await startMonitoredShift(id, 'offline-rehearsal', async () => assert.fail('unexpected trial'), monitor, true);
  assert.equal(restored, 7);
  assert.equal(samples, 60);
  assert.deepEqual(replay, d);
});
