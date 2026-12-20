import assert from 'node:assert/strict';
import test from 'node:test';
import type { Decision } from '../src/maintenance.ts';
import type { Preflight } from '../src/preflight.ts';
import { finishedNight, night } from '../src/night.ts';
import { newPortfolio } from '../src/portfolio.ts';
import type { SonarSignal } from '../src/sonar-actions.ts';

const findings = async (): Promise<SonarSignal> => ({
  revision: 'e'.repeat(40), analysisId: 'test', total: 0, items: [],
  action: 'proceed', reason: 'No unresolved issues on main',
});

function ready(): Preflight {
  const revision = 'e'.repeat(40);
  const project = 'Rituraj-13_GhostShift';
  return {
    command: 'preflight', checks: [], ok: true, quality: {
      ok: true, project, region: 'eu', repository: 'Rituraj-13/GhostShift',
      main: { revision, tree: 'a'.repeat(40) }, matches: true,
      gate: { ok: true, revision, project, status: 'OK', analysisId: 'test', url: '', reason: 'OK' },
      vortex: { required: false, ready: false, project: null, reason: 'Vortex is disabled' },
    },
  };
}

test('only an explicit start selects live mode and unknown arguments never start work', async t => {
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'error', () => {});
  const starts: string[] = [];
  const run = async (mode: string) => { starts.push(mode); return 0 as const; };
  const check = async () => ready();
  for (const args of [[], ['--start'], ['start', '--resume'], ['check', 'start'], ['start', 'start']]) {
    assert.equal(await night(args, check, run), 2);
  }
  assert.equal(await night(['check'], check, run, findings), 0);
  assert.equal(await night(['start'], check, run, async () => { throw new Error('offline'); }), 1);
  assert.equal(await night(['start'], check, run, async () => ({ ...await findings(), analysisId: 'different' })), 1);
  assert.equal(await night(['recover', '../unsafe'], check, run, findings), 2);
  assert.deepEqual(starts, []);
  assert.equal(await night(['rehearse'], check, run, findings), 0);
  assert.equal(await night(['diagnose'], check, run, findings), 0);
  assert.equal(await night(['start'], check, run, findings), 0);
  const id = '11111111-1111-4111-8111-111111111111';
  assert.equal(await night(['recover', id], check, run, findings), 0);
  assert.equal(await night(['resume-diagnostic', id], check, run, findings), 0);
  assert.deepEqual(starts, ['offline-rehearsal', 'live-diagnostic', 'live', 'offline-rehearsal', 'live-diagnostic']);
});

test('failed checks, a missing analysis or a different revision stop the launch before any model calls', async t => {
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'error', () => {});
  const q = ready().quality!;
  for (const change of [
    { ok: false }, { quality: null }, { quality: { ...q, matches: false } },
    { quality: { ...q, gate: null } }, { quality: { ...q, gate: { ...q.gate!, analysisId: undefined } } },
    { quality: { ...q, gate: { ...q.gate!, revision: 'f'.repeat(40) } } },
  ]) {
    assert.equal(await night(['start'], async () => ({ ...ready(), ...change }),
      async () => assert.fail('unexpected launch')), 1);
  }
});

// Only exercise the final predicate in memory. No files or run records are created.
async function example(): Promise<Decision> {
  const seconds = 21_600;
  const stages = ['measure', 'observe', 'investigate', 'authorize', 'apply', 'endurance', 'verify'];
  const roles = ['observer', 'investigator', 'verifier', 'verifier'] as const;
  const handoffs = roles.map((role, i) => ({
    schema: 1 as const, role, action: ['investigate', 'challenge', 'repair', 'verified'][i],
    runId: 'test', findingId: 'test', revision: 'test', evidenceIds: [], justification: '', uncertainty: '',
  }));
  const portfolio = newPortfolio(await findings());
  portfolio.samples = seconds;
  for (const name of ['ms', 'bytes'] as const) portfolio.reviews.push({
    handoff: handoffs[1], confirmed: true, status: 'rejected', reason: 'fixture',
    trial: { name, from: '1', to: '2', cases: [], testHash: '', eligible: false, reason: 'fixture' },
  });
  return {
    schema: 1, runId: 'test', mode: 'local', status: 'verified', reason: '', seconds, calls: 6, maxCalls: 6, portfolio,
    baseline: null, candidate: null, matrix: [], calibrationRunId: null, trials: 32, handoffs,
    events: stages.map(stage => ({ stage, at: '', outcome: '' })),
    receipts: ['observe', 'investigate', 'authorize', 'ms', 'bytes', 'verify'].map(stage => ({ stage, requests: 1, sessionPrefix: '' })),
    vortex: { ready: false, project: null, reason: 'disabled' }, productionBlocked: true, reviewBlocked: true,
    endurance: { seconds, elapsedMs: seconds * 1000, batches: seconds, calls: 648_000, maxRetained: 0,
      peakRssBytes: 1, startedAt: new Date(0).toISOString(), finishedAt: new Date(seconds * 1000).toISOString(),
      log: '', sha256: '' },
  };
}

test('the live completion marker requires the full time span, progress, work and agent receipts', async () => {
  const d = await example();
  assert.equal(finishedNight(d, 'live', 360), true);
  assert.equal(finishedNight(d, 'offline-rehearsal', 360), false);
  assert.equal(finishedNight(d, 'live-diagnostic', 360), false);
  assert.equal(finishedNight(d, 'live', 359), false);
  assert.equal(finishedNight({ ...d, portfolio: undefined }, 'live', 360), false);
  for (const field of [
    { seconds: 60 }, { batches: 21_599 }, { calls: 647_970 }, { elapsedMs: 21_599_999 },
    { maxRetained: 1 }, { finishedAt: new Date(21_599_999).toISOString() },
  ]) {
    assert.equal(finishedNight({ ...d, endurance: { ...d.endurance!, ...field } }, 'live', 360), false);
  }
  for (const change of [{ status: 'blocked' }, { mode: 'offline' }, { receipts: d.receipts.slice(0, 3) },
    { events: [] }, { handoffs: d.handoffs.toReversed() }, { calls: 7 }] satisfies Partial<Decision>[]) {
    assert.equal(finishedNight({ ...d, ...change }, 'live', 360), false);
  }
});
