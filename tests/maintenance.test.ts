import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { projectPaths } from '../src/local.ts';
import { confirmed, eligiblePreviews, parseShift, selectRelease, shiftMain, type Decision } from '../src/maintenance.ts';
import { checkpoints, expected, scenarios, versions, type Scenario, type Trial, type Version } from '../src/model.ts';
import { buildResults } from '../src/presentation.ts';
import { validRunId } from '../src/workflow.ts';

function fixture(version: Version, scenario: Scenario, trial: number): Trial {
  const final = expected[version][scenarios.indexOf(scenario)];
  const inspectedSignals = scenario === 'active_abort' ? 1000 : checkpoints.length;
  return {
    version, scenario, trial, node: process.version, calls: 1000,
    samples: checkpoints.map(calls => ({ calls, added: Math.min(calls, final), stable: true, missing: 0 })),
    inspectedSignals, retainedSignals: final ? inspectedSignals : 0, unstableSignals: 0, missingSignals: 0,
    controls: { caller: true, noSignal: true }, functionalFailures: [],
  };
}

function matrix() {
  return buildResults(versions.flatMap(pin => scenarios.flatMap(key => [fixture(pin, key, 1), fixture(pin, key, 2)])));
}

test('shift requires an explicit mode and bounds new live budgets without permitting a reset', async t => {
  const id = randomUUID();
  assert.deepEqual(parseShift(['--offline', '--json']), { mode: 'offline', maxCalls: 0 });
  assert.deepEqual(parseShift(['--local', '--resume', id]), { mode: 'local', runId: id });
  assert.deepEqual(parseShift(['--local', '--max-calls', '5', '--soak-seconds', '21600']),
    { mode: 'local', maxCalls: 5, seconds: 21600 });
  for (const n of ['0', '21601', '-1', '2.5', '01', '']) assert.equal(parseShift(['--offline', '--soak-seconds', n]), null);
  assert.equal(parseShift(['--offline', '--soak-seconds', '2', '--soak-seconds', '4']), null);
  assert.equal(parseShift(['--offline', '--resume', id, '--soak-seconds', '2']), null);
  for (const n of [1, 5, 10]) {
    assert.deepEqual(parseShift(['--local', '--max-calls', String(n)]), { mode: 'local', maxCalls: n });
  }
  for (const n of ['0', '-1', '1.5', '1e1', '11', '01', '']) assert.equal(parseShift(['--local', '--max-calls', n]), null);
  for (const args of [[], ['--local'], ['--offline', '--local'], ['--offline', '--max-calls', '1'],
    ['--local', '--resume', id, '--max-calls', '10'], ['--offline', '--resume', '../escape'],
    ['--offline', '--json', '--json'], ['--local', '--target', '/tmp']]) assert.equal(parseShift(args), null);
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'error', () => {});
  assert.equal(await shiftMain(['--offline', '--resume', '../escape'], async () => assert.fail('unexpected trial')), 2);
});

test('only a unique, fully observed clean upgrade is eligible', () => {
  const rows = matrix();
  assert.equal(selectRelease(rows), '7.0.6');
  assert.equal(selectRelease(rows.slice(1)), null);
  for (const bad of [
    { scenario: 'success' }, { matches: false }, { classification: 'inconclusive' },
    { observed: [0, null] }, { observed: [0, 1] }, { functionalFailures: ['wrong abort reason'] },
  ]) {
    const copy = matrix();
    Object.assign(copy.at(-1)!, bad);
    assert.equal(selectRelease(copy), null);
  }
  const excluded = rows.find(row => row.version === '7.0.5' && row.scenario === 'pre_aborted')!;
  Object.assign(excluded, { classification: 'clean', observed: [0, 0] });
  assert.equal(selectRelease(rows), null);
});

test('partial fixes stay visible as evidence but never become editable choices', () => {
  const baseline = { version: '7.0.2', retained: [1, 1, 1, 1], functional: true as const, clean: false,
    testHash: 'regression', manifestHash: 'old' };
  const partial = { ...baseline, version: '7.0.3', retained: [0, 0, 1, 0], manifestHash: 'partial' };
  const fixed = { ...baseline, version: '7.0.6', retained: [0, 0, 0, 0], clean: true, manifestHash: 'new' };
  const d = { baseline, matrix: matrix(), previews: [partial, { ...partial, version: '7.0.5' }, fixed] };
  assert.deepEqual(eligiblePreviews(d), ['7.0.6']);
  assert.deepEqual(eligiblePreviews({ ...d, previews: [partial] }), []);
  assert.deepEqual(eligiblePreviews({ ...d, previews: [{ ...fixed, testHash: 'changed' }] }), []);
  assert.deepEqual(eligiblePreviews({ ...d, matrix: d.matrix.slice(1) }), []);
});

test('a clean flag cannot waive the unchanged regression or measured counts', () => {
  const before = { version: '7.0.2', retained: [1, 1, 1, 1], functional: true as const, clean: false, testHash: 'regression', manifestHash: 'old' };
  const after = { ...before, version: '7.0.6', retained: [0, 0, 0, 0], clean: true, manifestHash: 'new' };
  assert.ok(confirmed(before, after, matrix()));
  assert.equal(confirmed(null, after, matrix()), false);
  for (const change of [{ retained: [] }, { retained: [0, 0, 1, 0] }, { testHash: 'modified' }, { version: '7.0.5' }, { manifestHash: 'old' }]) {
    assert.equal(confirmed(before, { ...after, ...change }, matrix()), false);
  }
});

test('offline Omega resumes a failed calibration and reuses the final decision without any model calls', async t => {
  const root = fileURLToPath(projectPaths().root);
  const output: Decision[] = [];
  t.mock.method(console, 'log', (line: string) => output.push(JSON.parse(line)));
  t.mock.method(console, 'error', () => {});
  let launched = 0;
  const launch = async (...args: Parameters<typeof fixture>) => {
    if (++launched === 5) throw new Error('interrupted fixture');
    return fixture(...args);
  };
  const code = await shiftMain(['--offline', '--json'], launch);
  const { runId, calibrationRunId } = output[0];
  assert.ok(validRunId(runId) && validRunId(calibrationRunId));
  const folder = join(root, '.ghostshift', 'shifts', runId);
  const reports = join(root, '.ghostshift', 'runs', runId);
  for (const path of [folder, reports, join(root, '.ghostshift', calibrationRunId)]) {
    t.after(() => rm(path, { recursive: true, force: true }));
  }
  assert.equal(code, 3);
  assert.equal(output[0].status, 'incomplete');
  const resume = ['--offline', '--resume', runId, '--json'];
  assert.equal(await shiftMain(resume, launch), 0);
  const result = output[1];
  assert.equal(launched, 33);
  assert.equal(result.status, 'verified');
  assert.equal(result.mode, 'offline');
  assert.equal(result.calls, 0);
  assert.deepEqual(result.receipts, []);
  assert.ok(result.productionBlocked && result.reviewBlocked);
  assert.deepEqual(result.handoffs.map(h => h.action), ['investigate', 'challenge', 'repair', 'verified']);
  assert.deepEqual(result.candidate?.retained, [0, 0, 0, 0]);
  assert.deepEqual(JSON.parse(await readFile(join(reports, 'decision.json'), 'utf8')), result);
  const log = (await readFile(join(reports, 'events.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(log, result.events.map(e => ({runId, mode:'offline', ...e})));
  assert.match(await readFile(join(reports, 'report.md'), 'utf8'), /7\.0\.6/);
  assert.equal((await stat(join(reports, 'report.html'))).mode & 0o777, 0o600);
  assert.equal(await shiftMain(resume, launch), 0);
  assert.deepEqual(output[2], result);
  assert.equal(launched, 33);
  const copy = join(folder, '7.0.6', 'package.json');
  const original = await readFile(copy);
  await writeFile(copy, '{}');
  assert.equal(await shiftMain(resume, launch), 3);
  await writeFile(copy, original);
  const state = join(folder, 'state.json');
  assert.equal((await stat(state)).mode & 0o777, 0o600);
  await writeFile(state, '{}');
  assert.equal(await shiftMain(resume, launch), 3);
  assert.equal(launched, 33);
});
