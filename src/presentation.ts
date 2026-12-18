import { versions, scenarios, classify, expected } from './model.ts';
import type { Trial } from './model.ts';
import type { Health } from './local.ts';

export function buildResults(trials: Trial[]) {
  return versions.flatMap(version => scenarios.map((scenario, index) => {
    const evidence = [1, 2].map(id => trials.find(trial => trial.version === version
      && trial.scenario === scenario && trial.trial === id));
    // Classification sees the full group so duplicate identities cannot be hidden.
    const group = trials.filter(trial => trial.version === version && trial.scenario === scenario);
    const classification = classify(group);
    const observed = evidence.map(trial => trial?.samples.at(-1)?.added ?? null);
    const wanted = expected[version][index]!;
    const expectedClassification = wanted === 0 ? 'clean'
      : scenario === 'active_abort' ? 'cleanup_defect' : 'growth';
    return {
      version: `7.0.${Number(version.slice(2))}`,
      scenario,
      classification,
      expectedClassification,
      observed,
      expected: wanted,
      matches: classification === expectedClassification && observed.every(count => count === wanted),
      functionalFailures: group.flatMap(trial => trial.functionalFailures),
    };
  }));
}

export interface Benchmark {
  command: 'benchmark' | 'resume';
  invocation: string;
  runId: string;
  restored: number;
  executed: number;
  functionalFailures: string[];
  runtimeScope: string;
  node: string;
  runtimeMs: number;
  calls: number;
  incomplete: boolean;
  matches: boolean;
  results: ReturnType<typeof buildResults>;
  deviations: ReturnType<typeof buildResults>;
  errors: string[];
  trials: Trial[];
}

export function formatDoctor(health: Health): string {
  const verified = health.checks.slice(1).filter(check => check.ok).length;
  const lines = [`Doctor ${health.ok ? 'PASS' : 'INCOMPLETE'} | Node ${health.node} | ${verified}/4 local controls verified`];
  for (const check of health.checks.filter(check => !check.ok)) lines.push(`${check.name} FAIL — ${check.detail}`);
  lines.push(health.ok ? 'Next action — run the calibration benchmark.' : 'Next action — resolve prerequisite errors and rerun doctor.');
  return lines.join('\n');
}

export function formatBenchmark(report: Benchmark): string {
  const rows = report.results.map(result => [
    result.version,
    result.scenario,
    ...result.observed.map(count => count === null ? '?' : String(count)),
    String(result.expected),
    `${result.classification} / ${result.expectedClassification}`,
    result.matches ? 'MATCH' : 'DEVIATION',
  ]);
  const headers = ['Release', 'Scenario', 'Trial 1', 'Trial 2', 'Expected', 'Actual / expected class', 'Verdict'];
  const widths = headers.map((header, index) => Math.max(header.length, ...rows.map(row => row[index]!.length)));
  const line = (row: string[]) => row.map((cell, index) => cell.padEnd(widths[index]!)).join('  ').trimEnd();
  const samples = report.trials.reduce((total, trial) => total + trial.samples.length, 0);
  const controls = report.trials.filter(trial => trial.controls.caller && trial.controls.noSignal).length;
  const failures = [...report.functionalFailures, ...report.results.flatMap(result => result.functionalFailures)];
  const lines = [
    `GhostShift calibration ${report.incomplete ? 'INCOMPLETE' : report.matches ? 'MATCH' : 'MISMATCH'}`,
    `Command — ${report.invocation}`,
    `Run ID — ${report.runId} | ${report.restored} restored, ${report.executed} newly executed trials`,
    `Runtime scope — ${report.runtimeScope}`,
    ...report.functionalFailures.map(failure => `Functional failure — ${failure}`),
    line(headers),
    ...rows.map(line),
    `Totals — ${report.calls}/32000 calls, ${report.trials.length}/32 trial documents, ${samples}/160 samples, ${controls}/32 passing control pairs`,
    `Node ${report.node} | Runtime ${(report.runtimeMs / 1000).toFixed(2)} s | ${report.deviations.length} deviations | ${failures.length} functional failures`,
  ];
  for (const deviation of report.deviations) {
    lines.push(`Deviation — ${deviation.version} ${deviation.scenario}, observed ${deviation.observed.map(count => count ?? '?').join('/')}, expected ${deviation.expected}, class ${deviation.classification}, expected ${deviation.expectedClassification}`);
    for (const failure of deviation.functionalFailures) lines.push(`Functional failure — ${failure}`);
  }
  for (const error of report.errors) lines.push(`Incomplete evidence — ${error}`);
  lines.push(report.matches
    ? 'Next action — keep this calibration as the local baseline. Known defects matched expectations.'
    : 'Next action — inspect deviations and diagnostics, resolve incomplete evidence, then rerun doctor and benchmark.');
  return lines.join('\n');
}
