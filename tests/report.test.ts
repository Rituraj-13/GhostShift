import assert from 'node:assert/strict';
import test from 'node:test';
import type { Decision } from '../src/maintenance.ts';
import { buildResults } from '../src/presentation.ts';
import { renderMarkdown, renderReport } from '../src/report.ts';

const empty: Decision = {
  schema: 1, runId: 'test', mode: 'offline', status: 'incomplete', reason: 'No trials committed',
  baseline: null, candidate: null, matrix: [], calibrationRunId: null, trials: 0, handoffs: [], events: [],
  calls: 0, maxCalls: 0, receipts: [], vortex: { ready: false, project: null, reason: 'Skipped' },
  productionBlocked: true, reviewBlocked: true,
};

test('missing evidence stays distinct from measured zero in both briefs', () => {
  for (const render of [renderReport, renderMarkdown]) {
    const output = render(empty);
    assert.match(output, /incomplete/);
    assert.match(output, /missing evidence/);
    assert.doesNotMatch(output, /Why skip|diff|0 \/ 0 \|/);
  }
});

test('blocked handoffs are inert text in HTML and omitted from Markdown', () => {
  const injected = '</details><script>alert("test")</script>&';
  const d: Decision = {
    ...empty, mode: 'local', status: 'blocked', calls: 1, maxCalls: 4,
    handoffs: [{ schema: 1, role: 'observer', runId: empty.runId, findingId: 'id', revision: 'rev',
      action: 'stop', evidenceIds: ['case'], uncertainty: injected, justification: injected }],
    events: [{ at: '2026-12-18T11:00:00Z', stage: 'observe', outcome: injected }],
  };
  const html = renderReport(d);
  assert.match(html, /Local · live agents/);
  assert.match(html, /&lt;script&gt;alert\(&quot;test&quot;\)&lt;\/script&gt;&amp;/);
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(renderMarkdown(d), /alert|diff/);
});

test('verified briefs separate a one-call sample from the two calibration trials', () => {
  const d: Decision = {
    ...empty, status: 'verified', reason: 'Local checks passed', trials: 32,
    baseline: { version: '7.0.2', retained: [1, 1, 1, 1], clean: false, functional: true, testHash: 'a', manifestHash: 'b' },
    candidate: { version: '7.0.6', retained: [0, 0, 0, 0], clean: true, functional: true, testHash: 'a', manifestHash: 'c' },
    matrix: buildResults([]).map(row => ({
      ...row, classification: row.expectedClassification, observed: [row.expected, row.expected], matches: true,
    })),
  };
  for (const render of [renderReport, renderMarkdown]) {
    const output = render(d);
    assert.match(output, /Offline · deterministic/);
    assert.match(output, /one call per path/);
    assert.match(output, /last fresh signal/);
    assert.match(output, /Why skip 7\.0\.3 and 7\.0\.5/);
    assert.match(output, /decision\.json/);
  }
  const summary = renderMarkdown(d);
  assert.ok(summary.includes('-    "p-map": "7.0.2"\n+    "p-map": "7.0.6"'));
  assert.ok(summary.includes('| 7.0.5 | 0 / 0 | 0 / 0 | 1,000 / 1,000 | 0 / 0 |'));
  assert.doesNotMatch(renderMarkdown({ ...d, status: 'blocked' }), /diff/);
});
