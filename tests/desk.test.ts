import assert from 'node:assert/strict';
import test from 'node:test';
import { renderDesk, renderReview, type Desk } from '../src/desk.ts';

const desk: Desk = {
  runId: 'shift-17', mode: 'offline-rehearsal', state: 'running',
  startedAt: '2026-12-18T23:59:50.000Z', at: '2026-12-19T00:00:10.000Z',
  seconds: 60, completed: 0, calls: 0, maxCalls: 0, peakRssBytes: 0, retained: 0,
  revision: '1272b221272b221272b221272b221272b221272b', analysisId: 'e8745cb9-2487-41b7-a155-ce2f35a953be',
  sonar: { total: 0, action: 'proceed', reason: 'No open issues.', rules: [] },
  events: [], changes: [], history: [], restored: 0, note: 'Checking the baseline.',
};

test('only a running desk refreshes, with an explicit mode, timestamp and pending verification', () => {
  const html = renderDesk(desk);
  assert.match(html, /http-equiv="refresh" content="4"/i);
  assert.match(html, /Offline rehearsal/);
  assert.match(html, /pending final verification/i);
  assert.match(html, /00:00:10 UTC/);
  assert.match(html, /Checking the baseline/);
  assert.doesNotMatch(html, /decision\.json|report\.html|events\.jsonl/);
  for (const state of ['verified', 'interrupted', 'blocked'] as const) {
    const stopped = renderDesk({ ...desk, state, mode: 'live-diagnostic' });
    assert.doesNotMatch(stopped, /http-equiv="refresh"/i);
    assert.match(stopped, new RegExp(state, 'i'));
    assert.match(stopped, /Live diagnostic/);
    assert.equal(stopped.includes('decision.json'), state === 'verified');
  }
});

test('the desk and morning review explain the adaptive order using the planning interval', () => {
  const planned = { ...desk, plan: { samples: 20, queue: [
    { name: 'bytes', action: 'reassess', reason: 'Confirmed previous rejection <unchanged>' },
  ] } };
  assert.match(renderDesk(planned), /Review order after 20 readings/);
  assert.match(renderDesk(planned), /reassess bytes/);
  assert.doesNotMatch(renderDesk(planned), /<unchanged>/);
  assert.match(renderReview(planned), /Confirmed previous rejection/);
});

const active: Desk = {
  ...desk, mode: 'live', seconds: 21600, completed: 10, calls: 4, maxCalls: 10,
  peakRssBytes: 80 * 1024 * 1024, retained: 0, note: 'Candidate workload in progress.',
  history: [
    { at: '2026-12-19T00:00:01.000Z', calls: 30, peakRssBytes: 70 * 1024 * 1024 },
    { at: '2026-12-19T00:00:03.500Z', calls: 90, peakRssBytes: 76 * 1024 * 1024 },
    { at: desk.at, calls: 300, peakRssBytes: 80 * 1024 * 1024 },
  ],
};

test('workload separates recorded queue operations, memory and progress from unmeasured values', () => {
  const html = renderDesk(active);
  assert.match(html, /10 \/ 21,600 batches/);
  assert.match(html, /Queue operations.*30.*300/);
  assert.match(html, /Peak RSS.*70.*80 MiB/);
  assert.match(html, /Retained listeners.*\b0\b/);
  assert.doesNotMatch(html, /NaN|Infinity/);
  const waiting = renderDesk(desk);
  assert.match(waiting, /Awaiting the first batch/);
  assert.doesNotMatch(waiting, /0 MiB|Retained listeners.*\b0\b/);
  assert.doesNotMatch(renderDesk({ ...active, history: active.history.slice(-1) }), /NaN|Infinity/);
});

const resumed: Desk = {
  ...active, mode: 'live-diagnostic', restored: 2,
  sonar: { total: 2, action: 'prioritize', reason: 'Check error handling.', rules: ['typescript:S1234'] },
  events: [
    { at: desk.startedAt, stage: 'measure', outcome: 'reproduced' },
    { at: '2026-12-18T23:59:59.000Z', stage: 'observe', role: 'observer', outcome: 'investigate' },
    { at: desk.at, stage: 'counterexample', role: 'verifier', outcome: 'hold' },
  ],
};

test('a resumed diagnostic keeps the full handoff history, call budget and Cloud assessment visible', () => {
  const html = renderDesk(resumed);
  for (const record of ['4 / 10 model calls', '2 stages restored', 'measure', 'reproduced', '23:59:59',
    'observer', 'investigate', 'counterexample', 'hold', 'SonarQube', '2 open issues', 'prioritize',
    'Check error handling.', 'typescript:S1234', desk.revision, desk.analysisId, desk.runId]) {
    assert.ok(html.includes(record), record);
  }
  assert.match(html, /separate/i);
});

const reviewed: Desk = {
  ...resumed, state: 'verified', seconds: 10, note: 'Local checks passed.',
  changes: [
    { name: 'p-map', from: '7.0.2', to: '7.0.6', status: 'accepted', reason: 'Listeners cleared.',
      tests: [{ label: 'Active abort', before: false, after: true }] },
    { name: 'p-map', from: '7.0.2', to: '7.0.5', status: 'rejected', reason: 'Listeners remained.',
      tests: [{ label: 'Already aborted', before: false, after: false }] },
    { name: 'other', from: '2.0', to: '2.1', status: 'held', reason: 'No improvement.', tests: [] },
  ],
};

test('the brief explains each decision, keeping held versions without test results distinct from failures', () => {
  const html = renderDesk(reviewed);
  for (const value of ['Morning brief', 'accepted', 'rejected', 'held', '7.0.6', '7.0.5', '2.1',
    'Listeners cleared.', 'Listeners remained.', 'No improvement.', 'Active abort', 'Already aborted',
    'Before', 'After', 'Fail', 'Pass', 'No test results', 'human review']) {
    assert.ok(html.includes(value), value);
  }
  assert.match(renderDesk({ ...desk, changes: [{ ...reviewed.changes[2], status: 'pending' }] }), /pending/);
});

test('the portable review includes each comparison, worker measurements, handoffs and source links', () => {
  const md = renderReview(reviewed);
  for (const record of ['Live diagnostic', 'verified', 'human review', '1 accepted', '1 rejected', '1 held',
    '7.0.2 → 7.0.6', 'Listeners cleared.', 'Listeners remained.', 'No improvement.', 'No test results',
    '| Active abort | Fail | Pass |', '| Already aborted | Fail | Fail |', '300 queue operations', '80 MiB',
    '10 / 10 batches', '4 / 10 model calls', '2 stages restored', 'observer', 'counterexample', 'hold',
    desk.revision, desk.analysisId, desk.runId, 'typescript:S1234', 'Check error handling.', 'dashboard.html',
    'night.jsonl', 'decision.json', 'report.html', 'events.jsonl']) {
    assert.ok(md.includes(record), record);
  }
  const pending = renderReview(desk);
  assert.match(pending, /Offline rehearsal/);
  assert.match(pending, /pending final verification/i);
  assert.doesNotMatch(pending, /decision\.json|report\.html|events\.jsonl|0 MiB/);
});

test('public views ignore stray provider data and keep source text inert, including in Markdown tables', () => {
  const attack = '</p><script>alert(1)</script>\n![x](https://unsafe.example)';
  const external = { ...reviewed, transcript: 'private prompt', note: attack, changes: [
    { ...reviewed.changes[0], reason: attack, tests: [{ label: 'ok | bad', before: false, after: true }] },
  ] };
  const html = renderDesk(external), md = renderReview(external);
  for (const output of [html, md]) {
    assert.doesNotMatch(output, /private prompt|<script/i);
    assert.match(output, /&lt;script&gt;/);
  }
  assert.doesNotMatch(html, /(?:src|href)="https?:/i);
  assert.match(html, /default-src 'none'/);
  assert.doesNotMatch(md, /!\[x\]|https?:\/\//);
  assert.match(md, /ok \\\| bad/);
});

test('a verified rehearsal or diagnostic still excludes itself from six-hour evidence', () => {
  for (const render of [renderDesk, renderReview]) {
    for (const mode of ['offline-rehearsal', 'live-diagnostic'] as const) {
      const output = render({ ...reviewed, mode });
      assert.ok(output.includes('Excluded from six-hour evidence'));
      assert.ok(output.includes('10 s target'));
    }
  }
});
