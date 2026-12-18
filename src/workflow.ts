import { randomUUID, createHash } from 'node:crypto';
import { mkdir, open, rename, unlink, lstat, readFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve, join, relative, sep } from 'node:path';
import { projectPaths } from './local.ts';
import { fileURLToPath } from 'node:url';
import { defineWorkflow, toolStep, AgentWorkflowRunner, type AgentWorkflowCheckpoint } from '@future-agi/omega-core';
import { versions, scenarios, checkpoints, trialIssues } from './model.ts';
import type { Version, Scenario, Trial } from './model.ts';

const plan = versions.flatMap(version => scenarios.flatMap(scenario => [1, 2].map(trial => ({ version, scenario, trial }))));
const identity = { schema: 1, workflow: 'ghostshift-a01-v1', omega: '1.5.0', versions, scenarios, checkpoints, trials: [1, 2] };
const limit = 8 * 1024 * 1024;
const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const stepId = (n: number) => `trial-${n}`;
const object = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export class CalibrationFailure extends Error {
  trials: Trial[] = [];
  runId = '';
  restored = 0;
  executed = 0;
  functionalFailures: string[] = [];
}

async function workloadDigest() {
  const hash = createHash('sha256');
  const suffix = import.meta.url.endsWith('.js') ? 'js' : 'ts';
  for (const name of ['worker', 'trial', 'model', 'protocol', 'cli', 'workflow']) {
    hash.update(name).update(await readFile(new URL(`./${name}.${suffix}`, import.meta.url)));
  }
  for (const version of versions) hash.update(version).update(await readFile(new URL(`node_modules/pmap-${version}/index.js`, projectPaths().root)));
  return hash.digest('hex');
}

export async function privateDirectory(path: string, create: boolean) {
  const root = fileURLToPath(projectPaths().root);
  const parts = relative(root, path).split(sep);
  if (parts.some(p => p === '..') || !parts[0]) throw new Error('State must be beneath project root');
  let current = root;
  for (const part of parts) {
    current = join(current, part);
    if (create) await mkdir(current, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
    const info = await lstat(current);
    if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o077) !== 0 || info.uid !== process.getuid!()) throw new Error(`Unsafe private state directory: ${current}`);
  }
}

export function validRunId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
}

function evidence(value: unknown, n: number): Trial {
  const p = plan[n];
  const issues = trialIssues(value);
  if (!p || !object(value) || value.version !== p.version || value.scenario !== p.scenario || value.trial !== p.trial
    || issues.length || (Array.isArray(value.evidenceErrors) && value.evidenceErrors.length)) {
    throw new Error(`Invalid Trial evidence at ${n} (${p?.version}/${p?.scenario}/${p?.trial}): ${issues.join('; ')}; ${object(value) && Array.isArray(value.evidenceErrors) ? value.evidenceErrors.join('; ') : ''}`);
  }
  return value as unknown as Trial;
}

// Failed attempts may precede the successful retry, but successes must be a complete ordered prefix.
function readSteps(steps: unknown): Trial[] {
  if (!Array.isArray(steps)) throw new Error('Invalid checkpoint steps');
  const trials: Trial[] = [];
  let final = false;
  let input = false;
  for (const s of steps) {
    if (!object(s)) throw new Error('Invalid step record');
    if (s.nodeId === 'input' && s.kind === 'input' && s.status === 'succeeded' && !input && !trials.length) { input = true; continue; }
    if (s.nodeId === 'final' && s.kind === 'output' && s.status === 'succeeded' && trials.length === plan.length && !final) { final = true; continue; }
    if (!input || final || s.nodeId !== stepId(trials.length) || s.kind !== 'tool') throw new Error('Invalid step ID/index or non-prefix evidence');
    if (s.status === 'failed') continue;
    if (s.status !== 'succeeded' || !object(s.output) || s.output.ok !== true || s.output.name !== 'job') throw new Error('Invalid successful tool output');
    trials.push(evidence(s.output.content, trials.length));
  }
  return trials;
}

function validateCheckpoint(raw: unknown): { checkpoint: AgentWorkflowCheckpoint; trials: Trial[] } {
  if (!object(raw) || !['after_superstep', 'failed', 'finished'].includes(String(raw.phase)) || !object(raw.state)
    || typeof raw.id !== 'string' || typeof raw.graphFingerprint !== 'string' || !Number.isInteger(raw.superstep)
    || !['completedNodeIds', 'scheduledNodeIds', 'matchedEdgeIds', 'nextNodeIds'].every(k => Array.isArray(raw[k]) && raw[k].every((v: unknown) => typeof v === 'string'))) {
    throw new Error('Invalid checkpoint structure');
  }
  const trials = readSteps(raw.state.steps);
  const completed = raw.completedNodeIds as string[];
  const expected = ['input', ...trials.map((_, n) => stepId(n))];
  if (completed.includes('final')) expected.push('final');
  if (JSON.stringify(completed) !== JSON.stringify(expected)) throw new Error('Checkpoint completed coverage mismatch');
  const next = raw.nextNodeIds as string[];
  const target = !completed.length ? 'input' : trials.length < plan.length ? stepId(trials.length) : 'final';
  if (next.length ? next.length !== 1 || next[0] !== target : raw.phase !== 'failed' && !completed.includes('final')) throw new Error('Checkpoint frontier mismatch');
  if (raw.phase === 'finished' && (trials.length !== plan.length || !completed.includes('final') || next.length)) throw new Error('Incomplete finished checkpoint');
  return { checkpoint: raw as unknown as AgentWorkflowCheckpoint, trials };
}

export interface CalibrationOptions {
  runId?: string;
  onStart?: (runId: string) => void | Promise<void>;
  /** Internal fixture storage override; not a CLI option. */
  baseDir?: string;
}

export async function runCalibration(launch: (version: Version, scenario: Scenario, trial: number) => Promise<Trial>, options: CalibrationOptions = {}) {
  const runId = options.runId ?? randomUUID();
  if (!validRunId(runId)) throw new Error('Invalid run ID (expected lowercase UUID v4)');
  if (process.platform !== 'linux') throw new Error('Calibration requires Linux and util-linux /usr/bin/flock on a local filesystem');
  const base = resolve(options.baseDir ?? fileURLToPath(new URL('.ghostshift/', projectPaths().root)));
  const directory = join(base, runId);
  await options.onStart?.(runId);
  await privateDirectory(base, options.runId === undefined);
  if (options.runId === undefined) await mkdir(directory, { mode: 0o700 });
  await privateDirectory(directory, false);
  const lock = await open(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  let persistenceError: unknown;
  let launchError: unknown;
  let executed = 0;
  let restored = 0;
  const committed: Trial[] = [];
  const functionalFailures: string[] = [];
  try {
    const held = spawnSync('/usr/bin/flock', ['-n', '3'], { stdio: ['ignore', 'ignore', 'pipe', lock.fd], env: {} });
    if (held.error || held.signal || held.status !== 0) throw new Error(held.status === 1 ? `Run ${runId} is locked` : `Linux util-linux /usr/bin/flock prerequisite failed: ${held.error ?? held.signal ?? held.stderr?.toString() ?? held.status}`);
    const workload = await workloadDigest();
    const path = join(directory, 'checkpoint.json');
    let checkpoint: AgentWorkflowCheckpoint | undefined;
    if (options.runId !== undefined) {
      const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      let text: string;
      try {
        const info = await handle.stat();
        if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid!() || (info.mode & 0o077)) throw new Error('Unsafe checkpoint file');
        if (info.size > limit) throw new Error('Oversized checkpoint');
        const bytes = Buffer.alloc(limit + 1);
        const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
        if (bytesRead > limit) throw new Error('Oversized checkpoint');
        text = bytes.subarray(0, bytesRead).toString('utf8');
      } finally { await handle.close(); }
      const envelope: unknown = JSON.parse(text);
      if (!object(envelope) || typeof envelope.payload !== 'string' || envelope.sha256 !== digest(envelope.payload)) throw new Error('Checkpoint checksum mismatch');
      const saved: unknown = JSON.parse(envelope.payload);
      if (!object(saved) || saved.runId !== runId || saved.node !== process.version || saved.workload !== workload || JSON.stringify(saved.identity) !== JSON.stringify(identity)) throw new Error('Incompatible checkpoint identity/runtime');
      const validated = validateCheckpoint(saved.checkpoint);
      checkpoint = validated.checkpoint; restored = validated.trials.length;
      committed.push(...validated.trials);
    }
    let next = restored;
    const workflow = defineWorkflow({ id: identity.workflow, name: 'GhostShift calibration', steps: plan.map((_, n) => toolStep(stepId(n), 'job', { arguments: { n } })) }).workflow;
    const runner = new AgentWorkflowRunner({ journal: false, durability: 'sync', onCheckpoint: async cp => {
      if (persistenceError) throw persistenceError;
      const temporary = join(directory, `.checkpoint-${randomUUID()}.tmp`);
      try {
        const validated = validateCheckpoint(cp);
        const payload = JSON.stringify({ runId, identity, workload, node: process.version, checkpoint: cp });
        const text = JSON.stringify({ sha256: digest(payload), payload });
        if (Buffer.byteLength(text) > limit) throw new Error('Oversized checkpoint');
        const handle = await open(temporary, 'wx', 0o600);
        try { await handle.writeFile(text); } finally { await handle.close(); }
        await rename(temporary, path);
        committed.splice(0, committed.length, ...validated.trials);
      } catch (error) { persistenceError = error; throw error; }
      finally { await unlink(temporary).catch(() => {}); }
    } });
    runner.runtime.tools.register({ name: 'job', description: 'Run one local calibration trial', inputSchema: {
      type: 'object', properties: { n: { type: 'integer', minimum: 0, maximum: plan.length - 1 } }, required: ['n'], additionalProperties: false,
    }, execute: async args => {
      if (persistenceError) throw persistenceError;
      if (!object(args) || Object.keys(args).some(k => k !== 'n' && k !== 'callId') || (args.callId !== undefined && typeof args.callId !== 'string') || !Number.isInteger(args.n) || args.n !== next || next >= plan.length) throw new Error(`Invalid job index: ${JSON.stringify(args)} expected ${next}`);
      const p = plan[next]!;
      try {
        executed++;
        const raw = await launch(p.version, p.scenario, p.trial);
        try { evidence(raw, next); } catch (error) {
          if (object(raw) && Array.isArray(raw.functionalFailures)) functionalFailures.push(...raw.functionalFailures.filter((f): f is string => typeof f === 'string'));
          throw error;
        }
        const trial = raw;
        // Detach mutable caller evidence before handing it to Omega.
        const json = JSON.parse(JSON.stringify(trial));
        next++;
        return json;
      } catch (error) { launchError = new Error(`Trial ${next} (${p.version}/${p.scenario}/${p.trial}) failed: ${String(error)}`, { cause: error }); throw launchError; }
    } });
    const result = checkpoint ? await runner.resume(workflow, { input: {} }, { checkpoint }) : await runner.run(workflow, { input: {} });
    if (persistenceError) throw new Error(`Checkpoint persistence failed: ${String(persistenceError)}`, { cause: persistenceError });
    if (launchError) throw launchError;
    if (result.status !== 'succeeded') throw new Error(`Incomplete calibration workflow: ${result.status}; ${result.steps.filter(s => s.status === 'failed').map(s => s.error).join('; ')}`);
    const trials = readSteps(result.steps);
    if (trials.length !== plan.length || next !== plan.length) throw new Error('Incomplete calibration coverage');
    return { runId, trials, restored, executed };
  } catch (error) {
    const failure = new CalibrationFailure(String(error), { cause: error });
    Object.assign(failure, { runId, trials: committed, restored, executed, functionalFailures });
    throw failure;
  } finally {
    await lock.close();
  }
}
