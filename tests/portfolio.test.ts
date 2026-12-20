import assert from 'node:assert/strict';
import test from 'node:test';
import { checkPulse } from '../src/telemetry.ts';
import { findingsFor, priorityQueue, reviewConstraint } from '../src/routing.ts';
import type { SonarSignal } from '../src/sonar-actions.ts';
import { investigatePackage, milestone, newPortfolio } from '../src/portfolio.ts';

const signal: SonarSignal = { revision: 'a'.repeat(40), analysisId: 'current', total: 0, items: [],
  action: 'proceed', reason: 'No unresolved issues on main' };

test('a real timing offset exposes a missing signed parser while both memory displays work', () => {
  const peakRssBytes = 78_868_480;
  const point = { batches: 10, elapsedMs: 10_003, peakRssBytes };
  assert.deepEqual(checkPulse(point, 60), { offsetMs: -49_997, peakRssBytes,
    ms: { before: false, after: true }, bytes: { before: true, after: true } });
  assert.deepEqual(checkPulse(point, 10).ms, { before: true, after: true });
  for (const delta of [{ elapsedMs: 9999 }, { batches: 0 }, { peakRssBytes: 0 }, { elapsedMs: Number.NaN }]) {
    assert.throws(() => checkPulse({ ...point, ...delta }, 60));
  }
});

test('a finding changes task order and holds only the affected example, while a blocker holds the queue', () => {
  const finding = { rule: 'typescript:S1234', file: 'examples/bytes/regression.mjs', severity: 'MINOR' };
  const issue: SonarSignal = { ...signal, total: 1, items: [finding], action: 'prioritize' };
  assert.deepEqual(priorityQueue(signal), ['ms', 'bytes']);
  assert.deepEqual(priorityQueue(issue), ['bytes', 'ms']);
  assert.deepEqual(findingsFor(issue, 'bytes'), [finding.rule]);
  assert.match(reviewConstraint(issue, 'bytes'), /S1234/);
  assert.equal(reviewConstraint(issue, 'ms'), '');
  assert.equal(reviewConstraint(issue, 'p-map'), '');
  assert.throws(() => priorityQueue({ ...issue, action: 'hold' }));
  assert.ok(reviewConstraint({ ...issue, items: [{ ...finding, file: 'package-lock.json' }] }, 'p-map'));
  const shared = { ...issue, items: [{ ...finding, file: 'src/telemetry.ts' }] };
  assert.match(reviewConstraint(shared, 'bytes'), /S1234/);
  assert.match(reviewConstraint(shared, 'ms'), /S1234/);
  assert.equal(reviewConstraint(shared, 'p-map'), '');
});

test('six actions span the entire real interval and the shorter diagnostic', () => {
  for (const seconds of [60, 21_600]) {
    const slots = Array.from({ length: seconds + 1 }, (_, i) => milestone(i, seconds)).filter(Boolean);
    assert.deepEqual(slots, [1, 2, 3, 4, 5, 6]);
  }
});

test('a cancelled review cannot dispatch a proposal even if a comparison just started', async () => {
  const controller = new AbortController();
  let calls = 0;
  const result = investigatePackage(newPortfolio(signal), 'test', '.', 'ms',
    async () => { calls++; return ''; }, controller.signal);
  controller.abort();
  await assert.rejects(result, { name: 'AbortError' });
  assert.equal(calls, 0);
});
