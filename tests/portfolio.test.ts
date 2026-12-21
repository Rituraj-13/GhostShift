import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import { checkPulse } from '../src/telemetry.ts';
import { findingsFor, priorityQueue, reviewConstraint } from '../src/routing.ts';
import type { SonarSignal } from '../src/sonar-actions.ts';
import { confirmReview, investigatePackage, milestone, newPortfolio, planReviews, verifyPortfolio } from '../src/portfolio.ts';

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

test('worker evidence breaks ties while open findings keep priority', async () => {
  const p = newPortfolio(signal);
  p.samples = 20;
  p.failures.bytes.before = 6;
  p.failures.ms.before = 2;
  const plan = await planReviews(p);
  assert.deepEqual(plan.queue.map(({ name, delta }) => [name, delta]), [['bytes', 6], ['ms', 2]]);
  assert.match(plan.queue[0].reason, /6/);
  const issue = { rule: 'typescript:S1234', file: 'examples/ms/regression.mjs', severity: 'MINOR' };
  p.signal = { ...signal, action: 'prioritize', reason: 'Review unresolved issues on main first', total: 1, items: [issue] };
  assert.equal((await planReviews(p)).queue[0].name, 'ms');
});

test('only an unchanged confirmed rejection changes the next investigator task', async () => {
  const prior = newPortfolio(signal);
  prior.samples = 20;
  prior.failures.bytes.before = 3;
  prior.plan = await planReviews(prior);
  const job = await investigatePackage(prior, 'previous', '.', 'bytes');
  prior.reviews.push(job);
  const previous = { runId: '65fcdeec-9bdd-40fc-98f9-ba31282c81c3', portfolio: prior };
  const current = newPortfolio(signal);
  current.samples = 20;
  current.failures.bytes.before = 3;
  assert.equal((await planReviews(current)).queue[0].name, 'bytes');
  const decide = async () => (await planReviews(current, previous)).queue.find(item => item.name === 'bytes')!;
  assert.equal((await decide()).action, 'investigate');
  await confirmReview('.', job);
  job.handoff.justification = 'unsafe saved prose';
  current.plan = await planReviews(current, previous);
  assert.equal(current.plan.queue[1].name, 'bytes');
  assert.equal(current.plan.queue[1].action, 'reassess');
  assert.equal(current.plan.queue[1].previousRunId, previous.runId);
  await verifyPortfolio(current, 'new', '.', false, previous);
  await assert.rejects(verifyPortfolio(current, 'new', '.', false), /Invalid review plan/);
  let prompt = '';
  const review = await investigatePackage(current, 'new', '.', 'bytes', async input => {
    prompt = input;
    return JSON.stringify({ ...job.handoff, runId: 'new', evidenceIds: [...job.handoff.evidenceIds, 'prior-rejection'] });
  });
  assert.equal(review.status, 'rejected');
  assert.match(prompt, /counterevidence/i);
  assert.doesNotMatch(prompt, /unsafe saved prose/);
  current.failures.bytes.before = 1;
  assert.equal((await decide()).action, 'investigate');
  current.failures.bytes.before = 3;
  current.signal = { ...signal, revision: 'b'.repeat(40) };
  assert.equal((await decide()).action, 'investigate');
  current.signal = { ...signal, analysisId: 'different' };
  assert.equal((await decide()).action, 'investigate');
  const issue = { rule: 'typescript:S1234', file: 'examples/bytes/regression.mjs', severity: 'MINOR' };
  current.signal = { ...signal, action: 'prioritize', reason: 'Review unresolved issues on main first', total: 1, items: [issue] };
  assert.equal((await decide()).action, 'investigate');
  current.signal = signal;
  const original = job.trial;
  for (const change of [{ from: '1.0.0' }, { to: '4.0.0' }, { testHash: 'changed' }, { cases: [] }]) {
    job.trial = { ...original, ...change };
    assert.equal((await decide()).action, 'investigate');
  }
  job.trial = original;
  for (const status of ['held', 'accepted'] as const) {
    job.status = status;
    assert.equal((await decide()).action, 'investigate');
  }
});

test('recovery rejects a reordered plan, invalid readings or a missing rejection source', async () => {
  const p = newPortfolio(signal);
  p.samples = 20;
  p.failures.ms.before = 20;
  p.plan = await planReviews(p);
  const restore = () => verifyPortfolio(p, 'test', '.', false);
  await restore();
  p.plan.queue.reverse();
  await assert.rejects(restore, /Invalid review plan/);
  p.plan.queue.reverse();
  p.plan.failures.ms.before = 21;
  await assert.rejects(restore, /Invalid readings/);
  p.plan.failures.ms.before = 20;
  p.plan.queue[1].action = 'reassess';
  await assert.rejects(restore, /Invalid review plan/);
});

test('restoring confirmed reviews and matching a prior rejection never reruns package code', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'ghostshift-restore-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const runId = '65fcdeec-9bdd-40fc-98f9-ba31282c81c3';
  const p = newPortfolio(signal);
  p.samples = 20;
  p.plan = await planReviews(p);
  for (const { name } of p.plan.queue) {
    const job = await investigatePackage(p, runId, folder, name);
    await confirmReview(folder, job);
    p.reviews.push(job);
  }

  const launches = t.mock.fn();
  subscribe('child_process', launches);
  t.after(() => { unsubscribe('child_process', launches); });
  const restore = () => verifyPortfolio(structuredClone(p), runId, folder, true);
  await restore();
  const next = newPortfolio(signal);
  next.samples = 20;
  const previous = { runId, portfolio: p };
  next.plan = await planReviews(next, previous);
  assert.equal(next.plan.queue[1].action, 'reassess');
  await verifyPortfolio(next, 'next', folder, false, previous);
  assert.equal(launches.mock.callCount(), 0);

  const row = p.reviews[1].trial.cases[0];
  row.after = false;
  await assert.rejects(restore);
  assert.equal((await planReviews(next, previous)).queue[1].action, 'investigate');
  row.after = true;
  await writeFile(join(folder, 'ms', '2.1.3', 'regression.mjs'), 'throw new Error()');
  await assert.rejects(restore, /Changed package contents/);
  assert.equal(launches.mock.callCount(), 0);
});
