import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewWithAgents, type ReviewEvidence } from '../src/discovery.ts';
import { publicPackage } from '../src/discovery-policy.ts';

const runId = 'probe';
const from = '7.6.1', to = '7.6.3';
const testHash = 'a'.repeat(64);
const report = {
  verdict: 'review', testHash,
  projects: [{ path: 'private-folder', scripts: ['hidden-command'] }],
  trials: [
    { version: from, phase: 'baseline', outcome: 'passed', reason: 'PRIVATE' },
    { version: '7.8.1', phase: 'candidate', outcome: 'failed', reason: 'PRIVATE' },
    { version: to, phase: 'candidate', outcome: 'passed', reason: 'PRIVATE' },
  ],
  proposal: { package: 'semver', from, to, workspace: 'private-folder', testScript: 'hidden-command' },
};

function model(results: string[], action = 'challenge', pin = to) {
  return async (prompt: string) => {
    assert.doesNotMatch(prompt, /PRIVATE|hidden-command|private-folder/);
    const role = ['observer', 'investigator', 'verifier'][results.length];
    const template = prompt.split('Template: ').at(-1)!.split('\n')[0];
    const keys = JSON.parse(template) as Record<string, unknown>;
    assert.equal(keys.role, role);
    assert.equal(keys.runId, runId);
    assert.equal(keys.revision, testHash);
    if (role === 'observer') {
      assert.doesNotMatch(prompt, /7\.8\.1/);
      assert.match(prompt, /7\.6\.3/);
    }
    else assert.match(prompt, /7\.8\.1/);
    results.push(role);
    const choice = role === 'investigator' ? action : role === 'observer' ? 'investigate' : 'verified';
    return JSON.stringify({ ...keys, action: choice,
      ...(role === 'investigator' ? { edit: action === 'stop' ? null : { package: 'semver', from, to: pin } } : {}) });
  };
}

test('a new dependency uses three Omega roles and shares only bounded measurements with Tirion', async () => {
  const results: string[] = [];
  const decision = await reviewWithAgents(report, model(results), runId);
  assert.deepEqual(results, ['observer', 'investigator', 'verifier']);
  assert.equal(decision.status, 'verified');
  assert.deepEqual(decision.handoffs[1].edit, { package: 'semver', from, to });
});

test('a rejection ends the review and an untested or failed edit never reaches verification', async () => {
  const results: string[] = [];
  assert.equal((await reviewWithAgents(report, model(results, 'stop'), runId)).status, 'hold');
  assert.equal(results.length, 2);
  const calls: string[] = [];
  await assert.rejects(reviewWithAgents(report, model(calls, 'challenge', '7.8.1'), runId));
  assert.equal(calls.length, 2);
});

test('invalid input, missing tests and inconclusive outcomes never start a provider call', async () => {
  const changes: Partial<ReviewEvidence>[] = [
    { verdict: 'blocked' }, { testHash: 'PRIVATE' }, { proposal: undefined },
    { trials: report.trials.slice(1) }, { trials: report.trials.slice(0, 2) },
    { trials: report.trials.map(t => ({ ...t, outcome: 'inconclusive' })) },
    { trials: report.trials.map(t => ({ ...t, version: 'private-folder' })) },
  ];
  for (const change of changes) {
    const decision = await reviewWithAgents({ ...report, ...change }, async () => assert.fail('unexpected call'), runId);
    assert.equal(decision.status, 'hold');
    assert.equal(decision.handoffs.length, 0);
  }
  for (const name of ['node_modules', '../package', '@scope/../name', 'pkg@1', '/tmp', 'aa/bb', '_secret']) {
    assert.equal(publicPackage(name), false);
  }
  assert.ok(publicPackage('@scope/simple-name'));
});
