import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile, stat, symlink, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID, createHash } from 'node:crypto';
import { runCalibration, validRunId, CalibrationFailure } from '../src/workflow.ts';
import { parseWorkerResult } from '../src/protocol.ts';
import { checkpoints } from '../src/model.ts';
import type { Trial, Version, Scenario } from '../src/model.ts';

function fake(version: Version, scenario: Scenario, trial: number): Trial {
  return { version, scenario, trial, node: process.version, calls: 1000,
    samples: checkpoints.map(calls => ({ calls, added: 1, missing: 1, stable: false })),
    inspectedSignals: scenario === 'active_abort' ? 1000 : 5, retainedSignals: 5, missingSignals: 5, unstableSignals: 5,
    functionalFailures: ['deliberate functional failure'], controls: { caller: false, noSignal: true } };
}
async function fixture(fn: (baseDir: string) => Promise<void>) {
  const baseDir = await mkdtemp(join(process.cwd(), '.ghostshift-test-'));
  try { await fn(baseDir); } finally { await rm(baseDir, { recursive: true, force: true }); }
}

test('real Omega retains defective evidence in plan order; finished resume launches nothing', async () => fixture(async baseDir => {
  let started = false;
  const result = await runCalibration(async (...args) => { assert.ok(started); return fake(...args); }, { baseDir, onStart: id => { assert.ok(validRunId(id)); started = true; } });
  assert.equal(result.executed, 32); assert.equal(result.restored, 0);
  assert.equal(result.trials[0]!.calls, 1000);
  assert.equal((await stat(join(baseDir, result.runId))).mode & 0o777, 0o700);
  assert.equal((await stat(join(baseDir, result.runId, 'checkpoint.json'))).mode & 0o777, 0o600);
  const resumed = await runCalibration(async () => { throw new Error('must not launch'); }, { baseDir, runId: result.runId });
  assert.equal(resumed.executed, 0); assert.equal(resumed.restored, 32); assert.deepEqual(resumed.trials, result.trials);
}));

test('failed job retries only the failed trial and retains prior evidence', async () => fixture(async baseDir => {
  let runId = ''; let calls = 0;
  await assert.rejects(runCalibration(async (...args) => { if (calls++ === 3) throw new Error('fixture launch failed'); return fake(...args); }, { baseDir, onStart: id => { runId = id; } }), /fixture launch failed/);
  const result = await runCalibration(async (...args) => fake(...args), { baseDir, runId });
  assert.equal(result.restored, 3); assert.equal(result.executed, 29);
}));

test('rejects invalid IDs, missing, oversized, corrupt and incompatible state', async () => fixture(async baseDir => {
  for (const runId of ['../escape', '', 'not-a-uuid']) await assert.rejects(runCalibration(async (...a) => fake(...a), { baseDir, runId }), /Invalid run ID/);
  await assert.rejects(runCalibration(async (...a) => fake(...a), { baseDir, runId: randomUUID() }), /ENOENT/);
  const result = await runCalibration(async (...a) => fake(...a), { baseDir });
  const path = join(baseDir, result.runId, 'checkpoint.json');
  const original = await readFile(path, 'utf8');
  for (const text of ['{', JSON.stringify({ payload: '{}', sha256: 'bad' }), 'x'.repeat(8 * 1024 * 1024 + 1)]) {
    await writeFile(path, text); await assert.rejects(runCalibration(async (...a) => fake(...a), { baseDir, runId: result.runId }));
  }
  for (const mutate of [
    (s: any) => { s.identity.omega = 'other'; },
    (s: any) => { s.node = 'v0'; },
    (s: any) => { s.workload = 'changed'; },
    (s: any) => { s.checkpoint.state.steps[1].output.content.calls = 0; },
    (s: any) => { s.checkpoint.state.steps[1].output.content.version = '706'; },
    (s: any) => { s.checkpoint.state.steps.splice(2, 1); },
    (s: any) => { s.checkpoint.state.steps.splice(2, 0, s.checkpoint.state.steps[1]); },
  ]) {
    const envelope = JSON.parse(original); const saved = JSON.parse(envelope.payload); mutate(saved);
    envelope.payload = JSON.stringify(saved); envelope.sha256 = createHash('sha256').update(envelope.payload).digest('hex');
    await writeFile(path, JSON.stringify(envelope));
    await assert.rejects(runCalibration(async () => { throw new Error('must not launch'); }, { baseDir, runId: result.runId }));
  }
}));

test('malformed workers stop without committing bad evidence and retry the same identity', async () => fixture(async baseDir => {
  let runId = '';
  let calls = 0;
  const launch = async (version: Version, scenario: Scenario, trial: number) => {
    if (calls++ === 3) return parseWorkerResult(JSON.stringify({ functionalFailures: ['readable bad worker failure'] }), { version, scenario, trial });
    return fake(version, scenario, trial);
  };
  await assert.rejects(runCalibration(launch, { baseDir, onStart: id => { runId = id; } }), error => {
    assert.ok(error instanceof CalibrationFailure);
    assert.equal(error.trials.length, 3);
    assert.equal(error.executed, 4);
    assert.deepEqual(error.functionalFailures, ['readable bad worker failure']);
    assert.match(error.message, /Invalid Trial evidence.*Incomplete or invalid call count/);
    assert.ok(error.trials.every(t => t.calls === 1000));
    return true;
  });
  const resumed = await runCalibration(async (...args) => fake(...args), { baseDir, runId });
  assert.equal(resumed.restored, 3);
  assert.equal(resumed.executed, 29);
}));

test('rejects symlinked directories, checkpoint symlinks and public files', async () => fixture(async baseDir => {
  const result = await runCalibration(async (...a) => fake(...a), { baseDir });
  const path = join(baseDir, result.runId, 'checkpoint.json');
  const alias = randomUUID();
  await symlink(join(baseDir, result.runId), join(baseDir, alias));
  await assert.rejects(runCalibration(async (...a) => fake(...a), { baseDir, runId: alias }), /Unsafe private state directory/);
  await chmod(path, 0o644);
  await assert.rejects(runCalibration(async (...a) => fake(...a), { baseDir, runId: result.runId }), /Unsafe checkpoint file/);
  await chmod(path, 0o600);
  const text = await readFile(path);
  const target = join(baseDir, 'saved.json');
  await writeFile(target, text, { mode: 0o600 });
  await rm(path);
  await symlink(target, path);
  await assert.rejects(runCalibration(async (...a) => fake(...a), { baseDir, runId: result.runId }), /ELOOP/);
}));

const childScript = `
import { runCalibration } from './src/workflow.ts';
import { checkpoints } from './src/model.ts';
const fake = ${fake.toString().replace(/: Version|: Scenario|: number|: Trial/g, '')};
let calls = 0;
const result = await runCalibration(async (...args) => {
  calls++;
  if (process.env.PAUSE === 'yes' && calls === 5) {
    process.stdout.write('PAUSED\\n');
    await new Promise(() => { setInterval(() => {}, 1000); });
  }
  return fake(...args);
}, { baseDir: process.env.BASE, ...(process.env.RUN ? {runId: process.env.RUN} : {}), onStart: id => process.stdout.write(id + '\\n') });
process.stdout.write(JSON.stringify(result) + '\\n');
`;
function child(baseDir: string, runId?: string, pause = false) {
  return spawn(process.execPath, ['--input-type=module', '-e', childScript], { cwd: process.cwd(), env: { BASE: baseDir, RUN: runId ?? '', PAUSE: pause ? 'yes' : '' }, stdio: ['ignore', 'pipe', 'pipe'] });
}

test('SIGKILL releases cross-process lock; resume skips committed steps and preserves evidence', { timeout: 20000 }, async () => fixture(async baseDir => {
  const first = child(baseDir, undefined, true);
  let stdout = ''; let stderr = '';
  first.stderr.on('data', b => { stderr += b; });
  try {
    await new Promise<void>((resolve, reject) => {
      first.stdout.on('data', b => { stdout += b; if (stdout.includes('PAUSED\n')) resolve(); });
      first.once('error', reject); first.once('exit', () => reject(new Error(`Child exited before pause: ${stderr}`)));
    });
    const runId = stdout.split('\n')[0]!;
    assert.ok(validRunId(runId));
    await assert.rejects(runCalibration(async (...a) => fake(...a), { baseDir, runId }), /locked/);
    const saved = JSON.parse(JSON.parse(await readFile(join(baseDir, runId, 'checkpoint.json'), 'utf8')).payload);
    const prior = saved.checkpoint.state.steps.filter((s: any) => s.kind === 'tool' && s.status === 'succeeded').map((s: any) => s.output.content);
    assert.equal(prior.length, 4);
    const closed = once(first, 'close'); first.kill('SIGKILL'); await closed;
    for (const expected of [28, 0]) {
      const resumed = child(baseDir, runId); let out = ''; let errors = '';
      resumed.stdout.on('data', b => { out += b; }); resumed.stderr.on('data', b => { errors += b; });
      const [code] = await once(resumed, 'close'); assert.equal(code, 0, errors);
      const result = JSON.parse(out.trim().split('\n').at(-1)!);
      assert.equal(result.executed, expected); assert.equal(result.restored, 32 - expected);
      assert.deepEqual(result.trials.slice(0, 4), prior);
    }
  } finally { if (first.exitCode === null && first.signalCode === null) { const closed = once(first, 'close'); first.kill('SIGKILL'); await closed; } }
}));
