import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { versions, scenarios } from './model.ts';
import type { Trial, Version, Scenario } from './model.ts';
import { checkInstallation, projectPaths } from './local.ts';
import { parseWorkerResult } from './protocol.ts';
import { buildResults, formatBenchmark, formatDoctor } from './presentation.ts';
import type { Benchmark } from './presentation.ts';

export function workflowError(error: unknown): string {
  let cause = error;
  while (cause instanceof Error && cause.cause instanceof Error) cause = cause.cause;
  if (cause instanceof SyntaxError) return 'Invalid checkpoint JSON';
  const root = fileURLToPath(projectPaths().root);
  return (error instanceof Error ? error.message : String(error))
    .replace(/\bError:\s*/g, '').split(root).join('');
}

export async function doctor() {
  return checkInstallation();
}

export async function launch(version: Version, scenario: Scenario, trial: number): Promise<Trial> {
  if (!versions.includes(version) || !scenarios.includes(scenario) || (trial !== 1 && trial !== 2)) {
    throw new Error('Invalid internal trial arguments');
  }
  const health = await doctor();
  if (!health.ok) throw new Error(health.checks.filter(check => !check.ok).map(check => check.detail).join('\n'));
  const { root, worker } = projectPaths();
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [
      '--max-old-space-size=128', fileURLToPath(worker), version, scenario, String(trial),
    ], {
      cwd: fileURLToPath(root),
      env: { LANG: 'C', TZ: 'UTC' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let bytes = 0;
    let problem = '';
    const timer = setTimeout(() => {
      problem = 'Trial exceeded 20 second parent deadline';
      child.kill('SIGKILL');
    }, 20000);
    for (const [stream, isOutput] of [[child.stdout, true], [child.stderr, false]] as const) {
      stream.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > 256 * 1024) {
          problem = 'Trial exceeded combined 256 KiB output limit';
          child.kill('SIGKILL');
          return;
        }
        if (isOutput) stdout += chunk.toString();
        else stderr += chunk.toString();
      });
    }
    child.on('error', error => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (stderr) process.stderr.write(`[${version}/${scenario}/${trial}] ${stderr}`);
      if (problem || code !== 0) {
        reject(new Error(problem || `Worker exited ${code}, signal ${signal}`));
        return;
      }
      resolve(parseWorkerResult(stdout, { version, scenario, trial }));
    });
  });
}

export async function main(args: string[]): Promise<number> {
  const started = performance.now();
  const [command, ...options] = args;
  const json = options.includes('--json');
  if (command === 'shift') {
    const { shiftMain } = await import('./maintenance.ts');
    return shiftMain(options, launch);
  }
  const runId = command === 'resume' ? options[0] : undefined;
  const flags = command === 'resume' ? options.slice(1) : options;
  if (!['doctor', 'benchmark', 'resume'].includes(command ?? '') || flags.length > 1
    || flags.some(option => option !== '--json')
    || (command === 'resume' && !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(runId ?? ''))) {
    console.error('Usage: npm run ghostshift -- <doctor|benchmark|resume <run-id>|shift --offline|shift --local --max-calls N> [--json]');
    console.log(json ? JSON.stringify({ error: 'invalid usage', node: process.version }) : 'Invalid usage. Choose doctor, benchmark, resume <run-id> or shift.');
    return 2;
  }
  const health = await doctor();
  for (const check of health.checks) {
    if (!check.ok) console.error(`${check.name}: ${check.detail}`);
  }
  if (command === 'doctor') {
    console.log(json ? JSON.stringify(health) : formatDoctor(health));
    return health.ok ? 0 : 3;
  }
  if (!health.ok) {
    console.log(json ? JSON.stringify({ command, node: process.version, incomplete: true, doctor: health }) : formatDoctor(health));
    return 3;
  }
  let trials: Trial[] = [];
  const errors: string[] = [];
  let logicalId = runId ?? '';
  let restored = 0;
  let executed = 0;
  let functionalFailures: string[] = [];
  try {
    const { runCalibration, CalibrationFailure } = await import('./workflow.ts');
    try {
      const result = await runCalibration(launch, { ...(runId ? { runId } : {}), onStart: id => {
        logicalId = id;
        console.error(`Run ID: ${id}`);
      } });
      ({ trials, restored, executed } = result);
    } catch (error) {
      if (error instanceof CalibrationFailure) {
        ({ trials, restored, executed, functionalFailures } = error);
      }
      throw error;
    }
  } catch (error) {
    const detail = workflowError(error);
    errors.push(detail);
    console.error(detail);
  }
  console.error(`Trials: ${restored} restored, ${executed} newly executed`);
  const results = buildResults(trials);
  const incomplete = errors.length > 0 || results.some(result => result.classification === 'inconclusive');
  const deviations = results.filter(result => !result.matches);
  const report: Benchmark = {
    command: command as 'benchmark' | 'resume',
    invocation: `node ${import.meta.url.endsWith('.js') ? 'dist/src/cli.js' : 'src/cli.ts'} ${args.join(' ')}`,
    runId: logicalId, restored, executed, functionalFailures,
    runtimeScope: 'This invocation only (including restoration); not cumulative run time',
    node: process.version,
    runtimeMs: performance.now() - started,
    calls: trials.reduce((total, trial) => total + trial.calls, 0),
    incomplete,
    matches: !incomplete && deviations.length === 0,
    results,
    deviations,
    errors,
    trials,
  };
  console.log(json ? JSON.stringify(report) : formatBenchmark(report));
  return incomplete ? 3 : deviations.length ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    console.error(error);
    const failure = { error: String(error), incomplete: true, node: process.version };
    console.log(process.argv.includes('--json') ? JSON.stringify(failure) : `Incomplete execution. ${String(error)}`);
    process.exitCode = 3;
  }
}
