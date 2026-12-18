import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { checkpoints, classify, trialIssues, versions, scenarios } from '../src/model.ts';
import type { Trial } from '../src/model.ts';
import { parseWorkerResult } from '../src/protocol.ts';
import { projectPaths } from '../src/local.ts';
import { workflowError } from '../src/cli.ts';
import { buildResults, formatBenchmark, formatDoctor } from '../src/presentation.ts';
import type { Benchmark } from '../src/presentation.ts';

function trial(id = 1): Trial {
  return {
    version: '706', scenario: 'success', trial: id, node: process.version,
    calls: 1000,
    samples: checkpoints.map(calls => ({ calls, added: 0, missing: 0, stable: true })),
    inspectedSignals: 5, retainedSignals: 0, missingSignals: 0, unstableSignals: 0,
    functionalFailures: [], controls: { caller: true, noSignal: true },
  };
}

function malformedCases(): unknown[] {
  const changes: Record<string, unknown>[] = [
    { version: '999' }, { scenario: 'unknown' }, { trial: 0 }, { trial: '1' },
    { node: 'v0.0.0-invalid' }, { node: null }, { calls: '1000' }, { calls: 999 },
    { calls: Infinity }, { calls: NaN }, { calls: -1 },
    { samples: null }, { samples: [] }, { samples: [null] },
    { controls: null }, { controls: { caller: 'false', noSignal: true } },
    { controls: { caller: true, noSignal: 1 } }, { controls: {} },
    { functionalFailures: 'bad output' }, { functionalFailures: [1] },
    { inspectedSignals: '5' }, { inspectedSignals: 1000 },
    { retainedSignals: -1 }, { retainedSignals: 6 }, { retainedSignals: 0.5 },
    { retainedSignals: 1 }, { missingSignals: 1 }, { unstableSignals: 1 },
    { evidenceErrors: 'false' },
  ];
  const cases: unknown[] = [null, undefined, false, 'false', [], 1000, {}];
  for (const change of changes) cases.push({ ...trial(), ...change });
  for (const key of Object.keys(trial())) {
    const value: Record<string, unknown> = { ...trial() };
    delete value[key];
    cases.push(value);
  }
  for (const change of [
    { stable: 'false' }, { added: '0' }, { added: Infinity }, { added: 2 },
    { missing: -1 }, { calls: 2 }, { stable: null },
  ]) {
    const value = trial();
    Object.assign(value.samples[0]!, change);
    cases.push(value);
  }
  return cases;
}

test('untrusted evidence never throws or classifies as clean', () => {
  for (const value of malformedCases()) {
    assert.doesNotThrow(() => trialIssues(value));
    assert.equal(classify([value, trial(2)]), 'inconclusive');
  }
  for (const value of [null, {}, false, 'false', [], [trial()], [trial(), trial()]]) {
    assert.equal(classify(value), 'inconclusive');
  }
});

test('worker parser rejects malformed documents and retains functional failures', () => {
  const identity = { version: '706', scenario: 'success', trial: 1 } as const;
  const good = parseWorkerResult(JSON.stringify(trial()), identity);
  assert.equal(classify([good, trial(2)]), 'clean');
  for (const value of malformedCases()) {
    const parsed = parseWorkerResult(JSON.stringify(value) ?? '', identity);
    assert.equal(classify([parsed, trial(2)]), 'inconclusive');
    assert.ok(parsed.evidenceErrors?.length);
  }
  for (const text of ['', '{', '{}\n{}', 'null', '[]']) {
    const parsed = parseWorkerResult(text, identity);
    assert.equal(classify([parsed, trial(2)]), 'inconclusive');
  }
  const wrongIdentity = parseWorkerResult(JSON.stringify(trial(2)), identity);
  assert.ok(wrongIdentity.evidenceErrors?.includes('Worker identity mismatch'));
  const failure = { ...trial(), controls: null, functionalFailures: ['exact rejection failed', 4] };
  const parsed = parseWorkerResult(JSON.stringify(failure), identity);
  assert.deepEqual(parsed.functionalFailures, ['exact rejection failed']);
  const functional = parseWorkerResult(JSON.stringify({ ...trial(), functionalFailures: ['bad output'] }), identity);
  assert.deepEqual(functional.functionalFailures, ['bad output']);
  assert.equal(classify([functional, trial(2)]), 'inconclusive');
});

test('fresh-signal totals must agree with checkpoint evidence', () => {
  const fresh = () => ({ ...trial(), scenario: 'active_abort' as const, inspectedSignals: 1000 });
  const first = fresh();
  const second = { ...fresh(), trial: 2 };
  assert.equal(classify([first, second]), 'clean');
  first.retainedSignals = 1;
  assert.equal(classify([first, second]), 'inconclusive');
  first.samples[0]!.added = 1;
  first.retainedSignals = 0;
  assert.ok(trialIssues(first).includes('Contradictory retainedSignals'));
  first.retainedSignals = 997;
  assert.ok(trialIssues(first).includes('Contradictory retainedSignals'));
  first.retainedSignals = 1000;
  first.samples[0]!.added = 2;
  assert.ok(trialIssues(first).some(issue => issue.startsWith('Invalid sample')));
});

test('native and compiled modules resolve the same project and matching worker suffix', () => {
  const native = projectPaths(new URL('src/cli.ts', projectPaths().root).href);
  const compiled = projectPaths(new URL('dist/src/cli.js', native.root).href);
  assert.equal(native.root.href, compiled.root.href);
  assert.equal(native.worker.href, new URL('src/worker.ts', native.root).href);
  assert.equal(compiled.worker.href, new URL('dist/src/worker.js', native.root).href);
});

function reportFixture(): Benchmark {
  const trials = versions.flatMap(version => scenarios.flatMap(scenario => [1, 2].map(id => ({
    ...trial(id), version, scenario,
    inspectedSignals: scenario === 'active_abort' ? 1000 : 5,
  }))));
  const results = buildResults(trials);
  return {
    command: 'benchmark', invocation: 'node src/cli.ts benchmark', runId: 'fixture',
    restored: 0, executed: 32, functionalFailures: [], runtimeScope: 'This invocation only',
    node: process.version, runtimeMs: 1250,
    calls: 32000, incomplete: false, matches: false,
    results, deviations: results.filter(result => !result.matches), errors: [], trials,
  };
}

test('human benchmark shows counts, classes, verdicts, deviations and next action', () => {
  const report = reportFixture();
  const output = formatBenchmark(report);
  for (const text of ['Release', 'Scenario', 'Trial 1', 'Trial 2', 'Expected', 'Actual / expected class',
    'MATCH', 'DEVIATION', '32000/32000 calls', '160/160 samples', '32/32 passing control pairs',
    process.version, '1.25 s', 'Next action', 'Deviation — 7.0.2 success']) assert.ok(output.includes(text), text);
  const result = report.results.find(item => item.version === '7.0.2' && item.scenario === 'success')!;
  assert.equal(result.classification, 'clean');
  assert.equal(result.expectedClassification, 'growth');
  assert.equal(result.matches, false);
  assert.deepEqual(result.observed, [0, 0]);
  const failed = formatBenchmark({ ...report, incomplete: true,
    functionalFailures: ['bad worker functional failure'], errors: ['bad worker schema diagnostic'] });
  assert.match(failed, /Functional failure — bad worker functional failure/);
  assert.match(failed, /1 functional failures/);
  assert.match(failed, /Incomplete evidence — bad worker schema diagnostic/);
  const doctorText = formatDoctor({ command: 'doctor', node: process.version, ok: true,
    checks: ['Node', '702', '703', '705', '706'].map(name => ({ name, ok: true, detail: 'verified' })) });
  assert.equal(doctorText.split('\n').length, 2);
  assert.match(doctorText, /4\/4 local controls verified/);
});

const root = projectPaths().root;
const nativeCli = fileURLToPath(new URL('src/cli.ts', root));
const compiledCli = fileURLToPath(new URL('dist/src/cli.js', root));
function cli(entry: string, args: string[], preload?: string) {
  const flags = preload ? ['--import', `data:text/javascript,${encodeURIComponent(preload)}`] : [];
  const result = spawnSync(process.execPath, [...flags, entry, ...args], {
    cwd: fileURLToPath(root), env: { LANG: 'C', TZ: 'UTC' }, encoding: 'utf8',
    timeout: 120000, maxBuffer: 1024 * 1024,
  });
  if (args[0] === 'benchmark') {
    const id = /Run ID: ([0-9a-f-]+)/.exec(result.stderr)?.[1];
    assert.ok(id, result.stderr);
    try {
      const resumed = cli(entry, ['resume', id, '--json']);
      const report = JSON.parse(resumed.stdout);
      assert.equal(report.command, 'resume');
      assert.equal(report.invocation, `node ${entry === nativeCli ? 'src/cli.ts' : 'dist/src/cli.js'} resume ${id} --json`);
      assert.equal(report.runId, id);
      assert.equal(report.restored, 32);
      assert.equal(report.executed, 0);
      assert.equal(report.matches, true);
      assert.match(report.runtimeScope, /invocation only/);
      const again = JSON.parse(cli(entry, ['resume', id, '--json']).stdout);
      assert.equal(again.restored, 32);
      assert.equal(again.executed, 0);
    } finally { rmSync(new URL(`.ghostshift/${id}/`, root), { recursive: true, force: true }); }
  }
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
  return result;
}

test('resume rejects invalid IDs and missing state without creating it', () => {
  const missing = randomUUID();
  for (const [id, status] of [['../escape', 2], [missing, 3]] as const) {
    const result = spawnSync(process.execPath, [nativeCli, 'resume', id, '--json'], {
      cwd: fileURLToPath(root), env: { LANG: 'C', TZ: 'UTC' }, encoding: 'utf8', timeout: 10000,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, status, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.node, process.version);
    assert.match(result.stderr, status === 2 ? /Usage:/ : /ENOENT/);
    if (status === 3) {
      assert.match(report.errors[0], /ENOENT/);
      assert.equal(report.runId, missing);
      assert.ok(report.errors[0].includes("'.ghostshift'") || report.errors[0].includes(`'.ghostshift/${missing}'`));
      assert.doesNotMatch(report.errors[0], /Error:/);
      assert.ok(!JSON.stringify(report).includes(fileURLToPath(root)));
    }
  }
  assert.equal(existsSync(new URL(`.ghostshift/${missing}/`, root)), false);
});

test('workflow diagnostics omit prefixes, private roots and malformed JSON snippets', () => {
  const detail = `Error: Error: ENOENT at ${fileURLToPath(root)}.ghostshift/logical-id/checkpoint.json`;
  assert.equal(workflowError(new Error(detail)), 'ENOENT at .ghostshift/logical-id/checkpoint.json');
  for (const text of ['private checkpoint contents', '{"secret":', '']) {
    let error: unknown;
    try { JSON.parse(text); } catch (caught) { error = caught; }
    assert.equal(workflowError(new Error(String(error), { cause: error })), 'Invalid checkpoint JSON');
  }
});

test('doctor does not execute package entry files in the parent', () => {
  const guard = `import { registerHooks } from 'node:module';
    registerHooks({ resolve(specifier, context, next) {
      if (specifier.includes('pmap-') || specifier.includes('node_modules')) {
        throw new Error('Package execution forbidden in doctor');
      }
      return next(specifier, context);
    }});`;
  const result = cli(nativeCli, ['doctor', '--json'], guard);
  assert.equal(JSON.parse(result.stdout).ok, true);
});

test('native benchmark JSON is one document and package code stays out of the parent', { timeout: 120000 }, () => {
  const guard = `import { registerHooks } from 'node:module';
    registerHooks({ resolve(specifier, context, next) {
      if (specifier.includes('pmap-')) {
        throw new Error('Package execution forbidden in parent');
      }
      return next(specifier, context);
    }});`;
  const result = cli(nativeCli, ['benchmark', '--json'], guard);
  const report = JSON.parse(result.stdout);
  assert.equal(report.matches, true);
  assert.equal(report.invocation, 'node src/cli.ts benchmark --json');
  assert.equal(report.calls, 32000);
  assert.equal(report.trials.length, 32);
  assert.equal(report.trials.reduce((total: number, item: Trial) => total + item.samples.length, 0), 160);
  assert.ok(report.results.every((item: { classification: string; expectedClassification: string }) =>
    item.classification === item.expectedClassification));
});

test('CLI retains committed evidence and bad-worker diagnostics, then resumes the failed trial', { timeout: 120000 }, () => {
  const fixture = `import { registerHooks } from 'node:module';
    registerHooks({ load(url, context, next) {
      const loaded = next(url, context);
      if (!url.endsWith('/src/protocol.ts')) return loaded;
      return { ...loaded, source: String(loaded.source).replace('export function parseWorkerResult(', 'function original(') +
        '\\nlet count = 0; export function parseWorkerResult(text, identity) { return original(++count === 4 ? JSON.stringify({functionalFailures:["fixture functional failure"]}) : text, identity); }' };
    }});`;
  const result = spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(fixture)}`, nativeCli, 'benchmark', '--json'], {
    cwd: fileURLToPath(root), env: { LANG: 'C', TZ: 'UTC' }, encoding: 'utf8', timeout: 120000, maxBuffer: 1024 * 1024,
  });
  const id = /Run ID: ([0-9a-f-]+)/.exec(result.stderr)?.[1];
  assert.ok(id, result.stderr);
  try {
    assert.equal(result.error, undefined);
    assert.equal(result.status, 3, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.trials.length, 3);
    assert.equal(report.executed, 4);
    assert.equal(report.restored, 0);
    assert.deepEqual(report.functionalFailures, ['fixture functional failure']);
    assert.match(report.errors.join('; '), /Incomplete or invalid call count/);
    assert.ok(report.trials.every((t: Trial) => t.calls === 1000));
    const resumed = JSON.parse(cli(nativeCli, ['resume', id, '--json']).stdout);
    assert.equal(resumed.restored, 3);
    assert.equal(resumed.executed, 29);
    assert.deepEqual(resumed.trials.slice(0, 3), report.trials);
    assert.equal(resumed.matches, true);
  } finally { rmSync(new URL(`.ghostshift/${id}/`, root), { recursive: true, force: true }); }
});

test('native CLI benchmark has a readable table, not a JSON dump', { timeout: 120000 }, () => {
  const result = cli(nativeCli, ['benchmark']);
  assert.match(result.stdout, /^GhostShift calibration MATCH/);
  assert.match(result.stdout, /Actual \/ expected class/);
  assert.match(result.stdout, /32000\/32000 calls/);
  assert.match(result.stdout, /Next action/);
  assert.doesNotMatch(result.stdout, /"samples"/);
});

test('compiled CLI doctor and benchmark JSON work after the existing build', {
  skip: !existsSync(compiledCli), timeout: 120000,
}, () => {
  const health = JSON.parse(cli(compiledCli, ['doctor', '--json']).stdout);
  assert.equal(health.ok, true);
  const report = JSON.parse(cli(compiledCli, ['benchmark', '--json']).stdout);
  assert.equal(report.matches, true);
  assert.equal(report.node, process.version);
  assert.equal(report.invocation, 'node dist/src/cli.js benchmark --json');
  assert.equal(report.calls, 32000);
  assert.equal(report.trials.length, 32);
  assert.equal(report.results.length, 16);
  assert.ok(report.results.every((result: { expectedClassification: unknown }) =>
    typeof result.expectedClassification === 'string'));
});
