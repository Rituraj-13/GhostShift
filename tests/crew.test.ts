import test from 'node:test';
import assert from 'node:assert/strict';
import { invokeAgent, type Context, type Handoff, type Role } from '../src/crew.ts';

const context = (stage?: string): Context => ({
  runId: 'run-1', findingId: 'finding-1', revision: 'rev-1', evidenceIds: ['run-1:case-a', 'run-1:case-b'],
  evidence: JSON.stringify({ ...(stage ? { stage } : {}), cases: ['case-a', 'case-b'], control: 'clean' }),
});
function reply(role: Role, c: Context, action: string, changes: Record<string, unknown> = {}): string {
  const value: Handoff = {
    schema: 1, role, runId: c.runId, findingId: c.findingId, revision: c.revision,
    evidenceIds: c.evidenceIds, action, justification: 'Public evidence summary.', uncertainty: 'Limited supplied evidence.',
  };
  return JSON.stringify({ ...value, ...changes });
}

for (const [role, stage, action, phrase] of [
  ['observer', undefined, 'investigate', 'representative case'],
  ['investigator', undefined, 'challenge', 'discriminating counterexample'],
  ['verifier', 'baseline', 'repair', 'challenge using the control'],
  ['verifier', 'candidate', 'verified', 'compare independent results'],
] as const) {
  test(`${role} ${stage ?? 'unstaged'} uses Omega instructions and metadata`, async () => {
    const c = context(stage);
    let calls = 0;
    const result = await invokeAgent(role, c, async prompt => {
      calls++;
      assert.ok(prompt.includes(phrase));
      assert.match(prompt, /untrusted/);
      assert.match(prompt, /host controls/);
      assert.ok(prompt.includes('case-a'));
      return reply(role, c, action);
    });
    assert.equal(calls, 1);
    assert.equal(result.action, action);
    assert.deepEqual(result.evidenceIds, c.evidenceIds);
  });
}

test('format correction is fresh, bounded and never includes rejected text', async () => {
  const c = context();
  let calls = 0;
  await assert.rejects(invokeAgent('observer', c, async prompt => {
    assert.ok(!prompt.includes('PRIVATE_SENTINEL'));
    calls++;
    return 'PRIVATE_SENTINEL';
  }), error => error instanceof Error && !error.message.includes('PRIVATE_SENTINEL'));
  assert.equal(calls, 2);
  calls = 0;
  const result = await invokeAgent('observer', c, async prompt => {
    calls++;
    if (calls === 1) return 'bad json';
    assert.match(prompt, /Format correction/);
    assert.ok(!prompt.includes('bad json'));
    return reply('observer', c, 'stop');
  });
  assert.equal(result.action, 'stop');
  assert.equal(calls, 2);
});

test('rejects wrong metadata, references, schema, fields and unbounded text', async () => {
  const c = context();
  for (const changes of [
    { schema: 2 }, { role: 'verifier' }, { runId: 'other-run' },
    { findingId: 'other-finding' }, { revision: 'stale' },
    { evidenceIds: ['other-run:case-a', 'other-run:case-b'] },
    { evidenceIds: [c.evidenceIds[0], c.evidenceIds[0]] }, { evidenceIds: [] },
    { evidenceIds: [c.evidenceIds[0]] }, { extra: true }, { justification: '' },
    { uncertainty: ' ' }, { justification: 'x'.repeat(4001) },
  ]) {
    let calls = 0;
    await assert.rejects(invokeAgent('observer', c, async () => {
      calls++;
      return reply('observer', c, 'investigate', changes);
    }));
    assert.equal(calls, 2);
  }
});

test('stage and role constrain actions', async () => {
  for (const [role, stage, action] of [
    ['observer', undefined, 'repair'], ['investigator', undefined, 'verified'],
    ['verifier', 'baseline', 'verified'], ['verifier', 'candidate', 'repair'],
  ] as const) {
    const c = context(stage);
    await assert.rejects(invokeAgent(role, c, async () => reply(role, c, action)));
  }
  for (const [role, c] of [
    ['verifier', context()], ['verifier', context('unknown')],
    ['observer', context('unknown')], ['investigator', { ...context(), evidence: '{}' }],
    ['observer', { ...context(), evidence: 'null' }],
    ['observer', { ...context(), evidence: 'not JSON' }],
    ['observer', { ...context(), evidenceIds: [] }],
  ] satisfies [Role, Context][]) {
    let calls = 0;
    await assert.rejects(invokeAgent(role, c, async () => { calls++; return '{}'; }));
    assert.equal(calls, 0);
  }
});

test('provider failures are sanitized and never retried', async () => {
  let calls = 0;
  await assert.rejects(invokeAgent('observer', context(), async () => {
    calls++;
    throw new Error('credential=PRIVATE_SENTINEL raw transcript');
  }), error => error instanceof Error
    && error.message === 'Agent handoff failed validation or completion'
    && error.cause === undefined);
  assert.equal(calls, 1);
});

test('the investigator must return a scoped pin edit or explicitly decline', async () => {
  const pin = { name: 'ms', from: '2.0.0', choices: ['2.1.3'] };
  const c = { ...context('baseline'), pin };
  const edit = { package: pin.name, from: pin.from, to: pin.choices[0] };
  const propose = (action: string, value: unknown) => invokeAgent('investigator', c,
    async prompt => {
      assert.match(prompt, /proposal for independent testing/);
      assert.match(prompt, /fresh repeat follows authorization/);
      return reply('investigator', c, action, { edit: value });
    });
  assert.deepEqual((await propose('challenge', edit)).edit, edit);
  assert.equal((await propose('stop', null)).edit, null);
  for (const bad of [undefined, null, { ...edit, to: 'latest' }, { ...edit, package: 'bytes' },
    { ...edit, from: edit.to }, { ...edit, scripts: {} }]) await assert.rejects(propose('challenge', bad));
  await assert.rejects(propose('stop', edit));
  for (const invalid of [{ ...pin, name: 'external' }, { ...pin, choices: [pin.from] },
    { ...pin, choices: ['2.x'] }, { ...pin, choices: [] }]) {
    await assert.rejects(invokeAgent('investigator', { ...c, pin: invalid }, async () => assert.fail('invalid request')));
  }
});

test('monitored handoffs cannot borrow the final verifier request for a correction', async () => {
  let calls = 0;
  await assert.rejects(invokeAgent('observer', context(), async () => {
    calls++;
    return 'missing required evidence';
  }, 'tirion', 1));
  assert.equal(calls, 1);
});

test('only one complete JSON object can be offered in a markdown fence', async () => {
  const c = context('baseline');
  const answer = reply('observer', c, 'investigate');
  const fenced = ['```json', answer, '```'].join('\n');
  const result = await invokeAgent('observer', c, async () => fenced, 'offline');
  assert.equal(result.action, 'investigate');
  for (const response of [fenced + '\nnotes', answer + '\n' + answer, fenced + '\n' + fenced]) {
    await assert.rejects(invokeAgent('observer', c, async () => response, 'offline'));
  }
});
