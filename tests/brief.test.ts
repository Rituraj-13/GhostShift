import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { proofFor, writeBrief } from '../src/brief.ts';
import type { Report } from '../src/candidate.ts';
import { renderDesk } from '../src/desk.ts';
import type { Decision } from '../src/maintenance.ts';
import { showJob } from '../src/scheduled-watch.ts';
import { createView, syncView } from '../src/view.ts';
import type { WatchEvidence } from '../src/watch.ts';

const report: Report = { pr: 1, sha: 'c'.repeat(40), ci: 456, check: 123,
  status: 'pass', gate: 'OK', provenance: 'same-files' };

async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'ghostshift-brief-'));
  t.after(() => rm(dir, { force: true, recursive: true }));
  const desk = createView(randomUUID(), 'live-diagnostic', {
    revision: 'd'.repeat(40), analysisId: 'a', total: 0, items: [], action: 'proceed', reason: 'Clean',
  });
  desk.state = 'verified';
  const decision = { runId: desk.runId, matrix: [], handoffs: [], calls: 6 } as unknown as Decision;
  return { dir, desk, decision };
}

test('separate repository evidence never expands the two-pin draft or the core call budget', async t => {
  const { dir, desk, decision } = await fixture(t);
  const prior = randomUUID();
  const job = { from: '7.6.1', to: '7.6.3', project: 'examples/rollout', testScript: 'test:rollout',
    package: 'semver', status: 'verified', selection: 'Priority 1', calls: 3, repeat: { confirmed: true },
    trials: [{ version: '7.6.2', outcome: 'failed' }], previousRunId: prior,
    nextAction: '<script>bad()</script>', reason: 'Repeated' } as unknown as WatchEvidence;
  showJob(desk, job);
  syncView(desk, decision);
  assert.equal(desk.calls, 9);
  assert.equal(desk.maxCalls, 9);
  assert.equal(desk.changes.length, 0);
  assert.doesNotMatch(renderDesk(desk), /handover.html/);
  const brief = await writeBrief(dir, desk, decision, job, async id => {
    assert.equal(id, desk.runId);
    return report;
  });
  assert.equal(brief.proof?.status, 'pass');
  assert.match(brief.proof!.reason, /Same files, separate run/);
  assert.ok(brief.memory.includes(prior));
  const html = await readFile(join(dir, 'handover.html'), 'utf8');
  assert.match(html, /7.6.2 failed/);
  assert.match(html, /Excluded from official/);
  assert.match(html, /Outside draft #1/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(renderDesk(desk), /handover.html/);
  const path = join(dir, 'candidate-gate.json');
  assert.equal(JSON.parse(await readFile(path, 'utf8')).runId, desk.runId);
  assert.equal((await stat(path)).mode & 0o777, 0o600);
});

test('missing checks or a failed comparison hold the draft separately from completed measurements', async t => {
  for (const key of ['pr', 'sha', 'ci', 'check', 'provenance', 'gate']) {
    assert.equal(proofFor({ ...report, [key]: undefined }).status, 'hold');
  }
  const { dir, desk, decision } = await fixture(t);
  const brief = await writeBrief(dir, desk, decision, undefined, async () => { throw new Error('private'); });
  assert.equal(brief.proof?.status, 'hold');
  assert.equal(brief.status, 'verified');
  assert.doesNotMatch(await readFile(join(dir, 'handover.md'), 'utf8'), /private/);
});

test('offline and recovered jobs do not compare or label themselves as official evidence', async t => {
  const { dir, desk, decision } = await fixture(t);
  let lookups = 0;
  for (const mode of ['offline-rehearsal', 'live-diagnostic'] as const) {
    desk.mode = mode;
    if (mode === 'live-diagnostic') desk.recoveryLog = `recovery-${randomUUID()}.jsonl`;
    await writeBrief(dir, desk, decision, undefined, async () => { lookups++; return report; });
    const html = await readFile(join(dir, 'handover.html'), 'utf8');
    assert.ok(html.includes(desk.recoveryLog ?? 'night.jsonl'));
    assert.doesNotMatch(html, /candidate-gate.json/);
  }
  assert.equal(lookups, 0);
});
