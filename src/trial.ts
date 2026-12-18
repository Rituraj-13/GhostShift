import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { setImmediate as turn } from 'node:timers/promises';
import { checkpoints, versions, scenarios } from './model.ts';
import { checkInstallation, projectPaths } from './local.ts';
import type { Sample, Scenario, Trial, Version } from './model.ts';

export async function inspect(signal: AbortSignal, before: Function[], calls: number): Promise<Sample> {
  await turn();
  const first = getEventListeners(signal, 'abort');
  await turn();
  const second = getEventListeners(signal, 'abort');
  return {
    calls,
    added: second.filter(listener => !before.includes(listener)).length,
    missing: before.filter(listener => !second.includes(listener)).length,
    stable: first.length === second.length && first.every(listener => second.includes(listener)),
  };
}

export async function runTrial(version: Version, scenario: Scenario, trial: number): Promise<Trial> {
  if (!versions.includes(version) || !scenarios.includes(scenario) || (trial !== 1 && trial !== 2)) {
    throw new Error('Invalid internal trial arguments');
  }
  const health = await checkInstallation();
  if (!health.ok) throw new Error(health.checks.filter(check => !check.ok).map(check => check.detail).join('\n'));
  const entry = new URL(`node_modules/pmap-${version}/index.js`, projectPaths().root);
  const { default: map } = await import(entry.href) as typeof import('pmap-706');
  const result: Trial = {
    version, scenario, trial, node: process.version, calls: 0, samples: [],
    inspectedSignals: 0, retainedSignals: 0, missingSignals: 0, unstableSignals: 0,
    functionalFailures: [], controls: { caller: false, noSignal: false },
  };
  const failure = (error: unknown) => {
    if (result.functionalFailures.length < 20) result.functionalFailures.push(String(error));
  };
  // Independent caller-owned callback: verify identity, not merely count.
  try {
    const c = new AbortController();
    let fired = 0;
    const own = () => { fired++; };
    c.signal.addEventListener('abort', own);
    const before = getEventListeners(c.signal, 'abort');
    assert.deepEqual(await map([3, 1, 2], async n => n * 2, { signal: c.signal }), [6, 2, 4]);
    const s = await inspect(c.signal, before, 1);
    assert.equal(s.missing, 0);
    assert.equal(s.stable, true);
    assert.ok(getEventListeners(c.signal, 'abort').includes(own));
    c.abort();
    c.abort();
    assert.equal(fired, 1);
    assert.ok(getEventListeners(c.signal, 'abort').includes(own));
    result.controls.caller = true;
  } catch (e) { failure(e); }
  try {
    assert.deepEqual(await map([3, 1, 2], async n => n * 2), [6, 2, 4]);
    const error = new Error('no-signal mapper');
    await assert.rejects(map([1], () => { throw error; }), e => e === error);
    result.controls.noSignal = true;
  } catch (e) { failure(e); }
  const shared = new AbortController();
  const reason = new Error('exact abort reason');
  if (scenario === 'pre_aborted') shared.abort(reason);
  const baseline = getEventListeners(shared.signal, 'abort');
  for (let call = 1; call <= 1000; call++) {
    const controller = scenario === 'active_abort' ? new AbortController() : shared;
    const signal = controller.signal;
    const before = scenario === 'active_abort' ? getEventListeners(signal, 'abort') : baseline;
    try {
      if (scenario === 'success') {
        const output = await map([3, 1, 2], async n => {
          await Promise.resolve();
          return n * 2;
        }, { signal, concurrency: 2 });
        assert.deepEqual(output, [6, 2, 4]);
      } else if (scenario === 'mapper_error') {
        const error = new Error('exact mapper error');
        await assert.rejects(map([1], () => { throw error; }, { signal }), e => e === error);
      } else if (scenario === 'pre_aborted') {
        let entered = 0;
        await assert.rejects(map([1], () => {
          entered++;
          return 1;
        }, { signal }), e => e === signal.reason);
        assert.equal(entered, 0);
      } else {
        const entry = Promise.withResolvers<void>();
        const release = Promise.withResolvers<void>();
        const drained = Promise.withResolvers<void>();
        let entered = 0;
        const work = map([1], async () => {
          entered++;
          entry.resolve();
          try {
            await release.promise;
            return 2;
          } finally {
            drained.resolve();
          }
        }, { signal, concurrency: 1 });
        // Attach handlers immediately, before triggering rejection.
        const outcome = work.then(value => ({ value, error: undefined as unknown }), error => ({ value: undefined, error }));
        let timer: ReturnType<typeof setTimeout> | undefined;
        const deadline = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Active-abort call stalled')), 1000);
        });
        try {
          const settledEarly = outcome.then(() => {
            throw new Error('Mapping settled before mapper entry');
          });
          await Promise.race([entry.promise, settledEarly, deadline]);
          controller.abort(reason);
          assert.equal((await Promise.race([outcome, deadline])).error, reason);
          assert.equal(entered, 1);
        } finally {
          release.resolve();
          if (entered) await drained.promise;
          if (timer) clearTimeout(timer);
        }
      }
    } catch (e) { failure(e); }
    result.calls = call;
    if (scenario === 'active_abort' || checkpoints.includes(call)) {
      const sample = await inspect(signal, before, call);
      result.inspectedSignals++;
      if (sample.added > 0) result.retainedSignals++;
      if (sample.missing > 0) result.missingSignals++;
      if (!sample.stable) result.unstableSignals++;
      if (checkpoints.includes(call)) result.samples.push(sample);
    }
  }
  return result;
}
