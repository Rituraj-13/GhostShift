import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { getEventListeners } from 'node:events';
import { classify, checkpoints } from '../src/model.ts';
import type { Trial } from '../src/model.ts';
import { inspect } from '../src/trial.ts';
import { doctor, launch } from '../src/cli.ts';

function evidence(fresh = false, count = 0): Trial[] {
  return [1, 2].map(trial => ({ version: '706', scenario: fresh ? 'active_abort' : 'success', trial,
    node: process.version,
    calls: 1000,
    samples: checkpoints.map(calls => ({ calls, added: count, missing: 0, stable: true })),
    inspectedSignals: fresh ? 1000 : 5, retainedSignals: count ? (fresh ? 1000 : 5) : 0,
    missingSignals: 0, unstableSignals: 0, functionalFailures: [], controls: { caller: true, noSignal: true } }));
}
test('classification distinguishes shared growth from fresh-signal cleanup', () => {
  const shared = evidence();
  for (const trial of shared) {
    trial.samples.forEach(sample => { sample.added = sample.calls; });
    trial.retainedSignals = 5;
  }
  assert.equal(classify(shared), 'growth');
  const fresh = evidence(true, 1);
  assert.equal(classify(fresh), 'cleanup_defect');
  assert.equal(classify(evidence(false, 1)), 'cleanup_defect');
  assert.equal(classify(evidence()), 'clean');
  shared[1]!.samples.forEach(s => { s.added = 1; });
  assert.equal(classify(shared), 'inconclusive');
});
test('incomplete, unstable, functional or failed control evidence is never clean', () => {
  for (const mutate of [
    (t: Trial) => { t.samples.pop(); },
    (t: Trial) => { t.samples[1]!.stable = false; },
    (t: Trial) => { t.controls.caller = false; },
    (t: Trial) => { t.controls.noSignal = false; },
    (t: Trial) => { t.functionalFailures.push('bad output'); },
    (t: Trial) => { t.calls = 999; },
    (t: Trial) => { t.samples[0]!.added = -1; },
  ]) {
    const trials = evidence();
    mutate(trials[0]!);
    assert.equal(classify(trials), 'inconclusive');
  }
  assert.equal(classify(evidence().slice(0, 1)), 'inconclusive');
});
test('identity detects caller loss even when count stays constant', async () => {
  const c = new AbortController();
  const own = () => {};
  const replacement = () => {};
  c.signal.addEventListener('abort', own);
  const before = getEventListeners(c.signal, 'abort');
  c.signal.removeEventListener('abort', own);
  c.signal.addEventListener('abort', replacement);
  const sample = await inspect(c.signal, before, 1);
  assert.equal(getEventListeners(c.signal, 'abort').length, before.length);
  assert.equal(sample.added, 1);
  assert.equal(sample.missing, 1);
  const trials = evidence();
  trials[0]!.samples[0] = sample;
  assert.equal(classify(trials), 'inconclusive');
});
test('doctor validates all actual local controls', async () => {
  const health = await doctor();
  assert.equal(health.ok, true);
  assert.equal(health.checks.length, 5);
});
test('real controls, all scenarios, isolated processes', { timeout: 120000 }, async () => {
  for (const version of ['702', '703', '705', '706'] as const) {
    for (const scenario of ['success', 'mapper_error', 'pre_aborted', 'active_abort'] as const) {
      const t = await launch(version, scenario, 1);
      assert.equal(t.calls, 1000);
      assert.deepEqual(t.functionalFailures, []);
      assert.deepEqual(t.controls, { caller: true, noSignal: true });
      assert.equal(t.missingSignals, 0);
      assert.equal(t.unstableSignals, 0);
      const counts = version === '702' ? [1000, 1000, 1000, 1] : version === '706' ? [0, 0, 0, 0] : [0, 0, 1000, 0];
      const index = ['success', 'mapper_error', 'pre_aborted', 'active_abort'].indexOf(scenario);
      assert.equal(t.samples.at(-1)!.added, counts[index]);
    }
  }
});
test('CLI emits exactly one JSON document and rejects arbitrary targets', () => {
  for (const args of [['doctor', '--json'], ['benchmark', '--target=x', '--json'], ['bogus', '--json'], ['doctor', '--json', '--json']]) {
    const child = spawnSync(process.execPath, ['src/cli.ts', ...args], { encoding: 'utf8', timeout: 10000, env: { LANG: 'C' } });
    assert.equal(child.error, undefined);
    const document = JSON.parse(child.stdout);
    assert.equal(document.node, process.version);
    assert.equal(child.status, args.length === 2 && args[0] === 'doctor' ? 0 : 2);
    if (child.status === 2) assert.match(child.stderr, /Usage:/);
  }
});
