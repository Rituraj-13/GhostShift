import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AgentWorkflowRunner, defineWorkflow, toolStep, type AgentWorkflowCheckpoint } from '@future-agi/omega-core';
import { invokeAgent, validate, type Context, type Handoff, type Role } from './crew.ts';
import { privateRuns, projectPaths } from './local.ts';
import { isRecord, scenarios, versions, valid } from './model.ts';
import { buildResults } from './presentation.ts';
import { renderMarkdown, renderReport } from './report.ts';
import { checkSample, previewSamples, verifySample } from './sample.ts';
import { runEndurance, verifyEndurance, type Endurance, type EnduranceProgress } from './endurance.ts';
import { complete, vortex } from './tirion.ts';
import { privateDirectory, runCalibration, validRunId } from './workflow.ts';
import { confirmReview, investigatePackage, measurePulse, milestone, newPortfolio, planReviews,
  portfolioComplete, verifyPortfolio, type Portfolio } from './portfolio.ts';
import { reviewConstraint } from './routing.ts';
import type { TrialPackage } from './package-trials.ts';
import type { SonarSignal } from './sonar-actions.ts';

const root = fileURLToPath(projectPaths().root);
const baseline = '7.0.2';
const pins = versions.map(id => `7.0.${id.slice(2)}`);
const plan = ['measure', 'observe', 'investigate', 'authorize', 'apply', 'endurance', 'verify'] as const;
type Stage = typeof plan[number];
const stageList = (seconds = 0): Stage[] => plan.filter(stage => stage !== 'endurance' || seconds > 0);
type Mode = 'offline' | 'local';
type Launch = Parameters<typeof runCalibration>[0];
type SampleSummary = Awaited<ReturnType<typeof verifySample>>;
type Matrix = ReturnType<typeof buildResults>;
type Options = { mode: Mode; runId?: string; maxCalls?: number; seconds?: number };
export interface Monitor {
  signal: SonarSignal;
  refresh: () => Promise<void>;
  milestone?: (slot: number, decision: Decision, signal: AbortSignal) => Promise<void>;
  restore: (decision: Decision) => void;
  batch: (point: EnduranceProgress, decision: Decision) => void;
  stage: (event: Decision['events'][number], decision: Decision) => void;
}
interface CallReceipt {
  stage: string; sessionPrefix: string; requests: number;
  inputTokens?: number; outputTokens?: number; providerAttempts?: number;
}

export interface Decision {
  schema: 1; runId: string; mode: Mode; status: 'verified' | 'blocked' | 'incomplete'; reason: string;
  baseline: SampleSummary | null; candidate: SampleSummary | null; matrix: Matrix;
  calibrationRunId: string | null; trials: number; handoffs: Handoff[];
  events: { stage: string; at: string; outcome: string }[];
  calls: number; maxCalls: number; receipts: CallReceipt[];
  seconds?: number; endurance?: Endurance;
  portfolio?: Portfolio;
  previews?: SampleSummary[];
  vortex: Awaited<ReturnType<typeof vortex>>; productionBlocked: true; reviewBlocked: true;
}
type Readings = Pick<Portfolio, 'samples' | 'failures'>;
interface State {
  identity: string; decision: Decision; checkpoint?: AgentWorkflowCheckpoint; pending?: string;
  reply?: { fingerprint: string; handoff: Handoff; readings?: Readings };
}
const reviewers = {
  observe: ['observer', 'investigate', 'stop'],
  investigate: ['investigator', 'challenge', 'stop'],
  authorize: ['verifier', 'repair', 'hold'],
  verify: ['verifier', 'verified', 'hold'],
} as const;
type Review = keyof typeof reviewers;
const reviews = Object.keys(reviewers) as Review[];

export function parseShift(args: string[]): Options | null {
  const flags = args.filter(arg => arg !== '--json');
  if (flags.length < args.length - 1) return null;
  const duration = flags.indexOf('--soak-seconds');
  if (duration >= 0) {
    const value = flags[duration + 1] ?? '';
    if (flags.includes('--resume') || flags.lastIndexOf('--soak-seconds') !== duration
      || !/^[1-9][0-9]{0,4}$/.test(value) || Number(value) > 21600) return null;
    flags.splice(duration, 2);
    const base = parseShift(flags);
    return base && { ...base, seconds: Number(value) };
  }
  const [flag, option, value] = flags;
  if (flag !== '--offline' && flag !== '--local') return null;
  const mode = flag === '--offline' ? 'offline' : 'local';
  if (mode === 'offline' && flags.length === 1) return { mode, maxCalls: 0 };
  if (flags.length !== 3) return null;
  if (option === '--resume' && validRunId(value)) return { mode, runId: value };
  if (mode === 'local' && option === '--max-calls' && /^(?:[1-9]|10)$/.test(value)) {
    return { mode, maxCalls: Number(value) };
  }
  return null;
}

// Only measured counts and classifications can nominate a pin. The expectation table
// is a separate calibration gate, never a source of recommendations for the agents.
export function selectRelease(matrix: Matrix): string | null {
  if (matrix.length !== pins.length * scenarios.length) return null;
  const clean: string[] = [];
  for (const pin of pins) {
    const rows = matrix.filter(row => row.version === pin);
    if (rows.length !== scenarios.length || !scenarios.every(key => rows.some(row => row.scenario === key))
      || rows.some(row => !row.matches || row.functionalFailures.length || row.observed.length !== 2
        || !['growth', 'cleanup_defect', 'clean'].includes(row.classification)
        || row.observed.some(n => n === null || !Number.isSafeInteger(n) || n < 0 || (n === 0) !== (row.classification === 'clean')))) return null;
    if (rows.every(row => row.classification === 'clean')) clean.push(pin);
  }
  return clean.length === 1 && clean[0] !== baseline ? clean[0] : null;
}

function reproduced(result: SampleSummary | null): result is SampleSummary {
  return result?.version === baseline && result.functional === true && result.clean === false
    && result.retained.length === scenarios.length && result.retained.every(count => count === 1);
}

export function confirmed(before: SampleSummary | null, after: SampleSummary | null, matrix: Matrix): boolean {
  return reproduced(before) && after !== null && after.version === selectRelease(matrix)
    && after.functional === true && after.clean === true && after.testHash === before.testHash
    && after.manifestHash !== before.manifestHash && after.retained.length === scenarios.length
    && after.retained.every(count => count === 0);
}

function metadata(d: Decision, stage: Review) {
  const evidenceIds = ['queue-before', ...scenarios];
  if (d.portfolio) evidenceIds.push('sonar-main', 'queue-previews');
  if (stage !== 'observe') evidenceIds.push('matrix', 'controls');
  if (stage === 'investigate') evidenceIds.push('manifest', 'queue-source');
  if (stage === 'verify') {
    evidenceIds.push('queue-after');
    if (d.endurance) evidenceIds.push('endurance');
    if (d.portfolio) evidenceIds.push('package-reviews');
  }
  const revision = stage === 'verify' && d.candidate ? d.candidate.version : baseline;
  return { runId: d.runId, findingId: 'queue-abort', revision, evidenceIds };
}

export function eligiblePreviews(d: Pick<Decision, 'previews' | 'baseline' | 'matrix'>) {
  return (d.previews ?? []).filter(preview => confirmed(d.baseline, preview, d.matrix))
    .map(preview => preview.version);
}

function pinRequest(d: Decision, stage: Review) {
  if (!d.portfolio || stage !== 'investigate') return {};
  // Every preview is evidence. Only complete fixes may enter the typed proposal.
  const choices = eligiblePreviews(d);
  requireEvidence(choices.length === 1);
  return { pin: { name: 'p-map', from: baseline, choices } };
}

const reviewScope: Record<Review, string> = {
  observe: 'Identify a reproducible queue behavior after drain. Decide whether it warrants investigation.',
  investigate: 'Compare every preview with baseline and the controls. A proposal requires zero added listeners on ALL four paths in both trials and the preview, including jobs cancelled before submission. Reject any partial improvement. Decide whether the eligible release warrants an independent trial on a copy.',
  authorize: 'Independently challenge the proposed edit against the controls and previews. Decide whether to authorize the host to run a new local trial.',
  verify: 'Evaluate the completed independent trial against the original measurements, unchanged test and all applicable constraints. Hold on any missing or conflicting verification evidence.',
};

async function contextFor(d: Decision, stage: Review): Promise<Context> {
  const cases = d.matrix.filter(row => stage !== 'observe' || row.version === baseline)
    .map(({ version, scenario, observed, classification }) => ({ version, scenario, observed, classification }));
  const example = (name: string) => readFile(join(root, 'examples', 'queue', name), 'utf8');
  const evidence = {
    stage: stage === 'verify' ? 'candidate' : 'baseline',
    scope: reviewScope[stage], step: stage,
    measurement: 'Added abort listeners after drain, 1000 calls per trial. Shared signal except active_abort (last fresh signal). Queue counts follow case order, one operation each.',
    order: scenarios, cases, baseline: d.baseline, handoffs: d.handoffs,
    ...(d.portfolio && { sonarMain: d.portfolio.signal,
      queuePreviews: d.previews,
      scopeOfChange: 'Each preview used a separate disposable queue copy and the same regression as baseline. Compare testHash, functional results and retained counts. Only after a proposal and authorization does the host run the independent repeat required for final verification. Main is the project gate. A merge requires separate candidate analysis.',
      ...(stage === 'verify' && { telemetry: d.portfolio.failures,
        reviews: d.portfolio.reviews.map(({ trial, status, reason, confirmed }) => ({ trial, status, reason, confirmed })) }),
    }),
    controls: 'All trials passed behavior, caller callback identity, no-signal and stability checks.',
    ...(stage === 'investigate' && { manifest: await example('package.json'), queueSource: await example('queue.mjs') }),
    ...(reviewers[stage][0] === 'verifier' && {
      recommendedVersion: d.portfolio ? d.handoffs[1].edit?.to : selectRelease(d.matrix),
    }),
    ...(stage === 'verify' && { candidate: d.candidate }),
    ...(stage === 'verify' && d.endurance && { candidateOnly: {
      calls: d.endurance.calls, batches: d.endurance.batches, elapsedMs: d.endurance.elapsedMs,
      maxRetained: d.endurance.maxRetained,
    } }),
  };
  return { ...metadata(d, stage), ...pinRequest(d, stage), evidence: JSON.stringify(evidence) };
}

// Explicit offline provider. Each role makes a narrow, deterministic check of
// its measurements. Its output still passes through the Omega handoff contract.
function offline(d: Decision, stage: Review, role: Role): string {
  const pin = selectRelease(d.matrix);
  const before = d.matrix.filter(row => row.version === baseline);
  const defects = before.filter(row => row.classification !== 'clean');
  const counterexamples = d.matrix.filter(row => row.scenario === 'pre_aborted' && row.classification !== 'clean');
  const proceed = stage === 'observe' ? reproduced(d.baseline) && defects.length > 0
    : stage === 'investigate' ? !!pin && counterexamples.length > 0
    : stage === 'authorize' ? !!pin && reproduced(d.baseline) && d.handoffs.at(-1)?.action === 'challenge'
    : confirmed(d.baseline, d.candidate, d.matrix);
  const details = {
    observe: `Added abort listeners per trial on ${baseline} (active_abort uses fresh signals) — ${defects.map(r => r.scenario + ' ' + r.observed.join('/')).join(', ')}.`,
    investigate: `The queue passes a signal to p-map. Check cleanup even when already aborted. Survivors on this path exclude ${counterexamples.map(r => r.version).join(', ')}. All paths clear on ${pin}.`,
    authorize: `Only ${pin} passed all four paths twice with caller and no-signal controls. Test this pin in a copy.`,
    verify: `Queue listeners changed from [${d.baseline?.retained}] to [${d.candidate?.retained}] under the same behavioral test on ${pin}.`,
  };
  return JSON.stringify({ schema: 1, role, ...metadata(d, stage), action: reviewers[stage][proceed ? 1 : 2],
    ...(stage === 'investigate' && d.portfolio && { edit: proceed ? { package: 'p-map', from: baseline, to: pin } : null }),
    justification: proceed ? details[stage] : 'Insufficient or contradictory evidence.',
    uncertainty: 'Offline policy only. Listener counts do not establish retained bytes or production safety.' });
}

const limit = 1024 * 1024;
const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
function requireEvidence(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid shift evidence');
}

async function identity(runId: string, mode: Mode, maxCalls: number, seconds = 0) {
  const ext = import.meta.url.endsWith('.js') ? 'js' : 'ts';
  const hash = createHash('sha256').update(JSON.stringify({ runId, mode, maxCalls, seconds, plan, node: process.version }));
  for (const name of ['cli', 'maintenance', 'local', 'model', 'protocol', 'trial', 'worker', 'workflow', 'crew', 'tirion', 'sample', 'presentation',
    ...(seconds ? ['endurance', 'endurance-worker', 'portfolio', 'telemetry', 'routing', 'sonar-actions', 'package-trials'] : [])]) {
    hash.update(name).update(await readFile(new URL(`./${name}.${ext}`, import.meta.url)));
  }
  for (const name of ['package.json', 'package-lock.json', 'examples/queue/package.json',
    'examples/queue/queue.mjs', 'examples/queue/regression.mjs', ...versions.map(id => `node_modules/pmap-${id}/index.js`)]) {
    hash.update(name).update(await readFile(join(root, name)));
  }
  return hash.digest('hex');
}

async function atomic(path: string, text: string) {
  const temp = `${path}.${randomUUID()}.tmp`;
  const handle = await open(temp, 'wx', 0o600);
  try {
    try { await handle.writeFile(text); await handle.sync(); } finally { await handle.close(); }
    await rename(temp, path);
    const directory = await open(dirname(path), constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    try { await directory.sync(); } finally { await directory.close(); }
  } finally { await unlink(temp).catch(() => {}); }
}

async function readPrivate(path: string, maxBytes: number) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    requireEvidence(info.isFile() && info.nlink === 1 && info.uid === process.getuid!() && !(info.mode & 0o077) && info.size <= maxBytes);
    return await file.readFile('utf8');
  } finally { await file.close(); }
}

async function readState(path: string): Promise<State> {
  const envelope = JSON.parse(await readPrivate(path, limit));
  requireEvidence(typeof envelope.payload === 'string' && envelope.sha256 === digest(envelope.payload));
  return JSON.parse(envelope.payload);
}

function memoryPath(d: Decision) {
  const revision = d.portfolio!.signal.revision;
  requireEvidence(/^[a-f0-9]{40}$/u.test(revision));
  return join(root, '.ghostshift', 'shifts', `latest-${d.mode}-${d.seconds}-${revision}`);
}

// The index is only a hint. On recovery use the original source, even if a
// newer run has since completed. No historical text goes into a model prompt.
export async function previousShift(d: Decision, pinned?: string) {
  try {
    const runId = pinned ?? await readPrivate(memoryPath(d), 36);
    requireEvidence(validRunId(runId) && runId !== d.runId);
    const folder = join(root, '.ghostshift', 'shifts', runId);
    await privateDirectory(folder, false);
    const state = await readState(join(folder, 'state.json'));
    const prior = state.decision;
    requireEvidence(prior.schema === 1 && prior.runId === runId && prior.mode === d.mode
      && prior.seconds === d.seconds && prior.maxCalls === d.maxCalls && prior.calls === prior.maxCalls
      && prior.status === 'verified' && state.checkpoint?.phase === 'finished' && !state.pending
      && prior.endurance?.seconds === d.seconds && prior.portfolio && prior.portfolio.samples === d.seconds
      && prior.portfolio.plan?.samples === d.seconds! / 3 && portfolioComplete(prior.portfolio)
      && same(prior.portfolio.signal, d.portfolio?.signal) && prior.receipts.length === prior.calls
      && (d.mode === 'offline' || [...reviews, 'ms', 'bytes'].every(stage =>
        prior.receipts.some(r => r.stage === stage && r.requests === 1)))
      && state.identity === await identity(runId, d.mode, d.maxCalls, d.seconds));
    return { runId, portfolio: prior.portfolio };
  } catch {
    return undefined;
  }
}

async function restore(path: string, runId: string, mode: Mode): Promise<State> {
  const state = await readState(path);
  const d = state.decision;
  const stages = stageList(d.seconds);
  requireEvidence(d.schema === 1 && d.runId === runId && d.mode === mode && d.productionBlocked && d.reviewBlocked
    && (d.seconds === undefined || (Number.isInteger(d.seconds) && d.seconds >= 1 && d.seconds <= 21600))
    && state.identity === await identity(runId, mode, d.maxCalls, d.seconds) && (!d.calibrationRunId || validRunId(d.calibrationRunId))
    && ['incomplete', 'blocked', 'verified'].includes(d.status)
    && Number.isInteger(d.calls) && d.calls >= 0 && d.calls <= d.maxCalls
    && (mode === 'offline' ? d.maxCalls === 0 : Number.isInteger(d.maxCalls) && d.maxCalls >= 1 && d.maxCalls <= 10)
    && d.receipts.length <= d.calls && d.receipts.every(r => r.requests === 1 && /^sess_[a-f0-9]{1,10}$/.test(r.sessionPrefix)));
  const done = d.events.length;
  requireEvidence(done <= stages.length && d.events.every((e, i) => e.stage === stages[i] && Number.isFinite(Date.parse(e.at))
    && (i === 0 || Date.parse(e.at) >= Date.parse(d.events[i - 1].at)))
    && !!d.baseline === (done >= 1) && !!d.candidate === (done >= 5)
    && !!d.endurance === (Boolean(d.seconds) && done >= 6)
    && (d.status !== 'verified' || (done === stages.length && state.checkpoint?.phase === 'finished')));
  if (d.status === 'incomplete' && mode === 'local' && !state.pending) {
    const stagesWithReplies: string[] = [...reviews.filter(stage => stages.indexOf(stage) < done),
      ...(d.portfolio?.reviews.map(job => job.trial.name) ?? [])];
    requireEvidence(d.calls === d.receipts.length && d.receipts.every(r => stagesWithReplies.includes(r.stage))
      && (!d.portfolio || d.calls === stagesWithReplies.length));
  }
  if (state.pending !== undefined) {
    const next = stages[done] === 'endurance' && d.portfolio
      ? d.portfolio.plan?.queue[d.portfolio.reviews.length]?.name : stages[done];
    requireEvidence(mode === 'local' && d.calls > 0 && state.pending === next);
  }
  if (state.reply) {
    requireEvidence(state.pending && d.calls === d.receipts.length && d.receipts.at(-1)?.stage === state.pending
      && Boolean(state.reply.readings) === (stages[done] === 'endurance'));
  }
  const completed = state.checkpoint?.completedNodeIds ?? [];
  const graph = ['input', ...stages, 'final'];
  requireEvidence(same(completed, graph.slice(0, completed.length)) && completed.length >= done
    && completed.length <= done + (done === stages.length ? 2 : 1));
  const reviewed = reviews.filter(stage => stages.indexOf(stage) < done);
  requireEvidence(d.handoffs.length === reviewed.length);
  reviewed.forEach((stage, i) => {
    const [role, pass, stop] = reviewers[stage];
    const handoff = d.handoffs[i];
    const index = stages.indexOf(stage);
    requireEvidence(validate(handoff, role, { ...metadata(d, stage), ...pinRequest(d, stage), evidence: '{"stage":"baseline"}' }, [pass, stop])
      && d.events[index].outcome === handoff.action
      && (handoff.action === pass || (d.status === 'blocked' && index === done - 1))
      && (mode === 'offline' || d.receipts.some(r => r.stage === stage)));
  });
  if (d.baseline) {
    requireEvidence(d.calibrationRunId && d.trials === 32 && reproduced(d.baseline) && selectRelease(d.matrix));
    const saved = await runCalibration(async () => { throw new Error('Missing trial'); }, { runId: d.calibrationRunId });
    requireEvidence(saved.restored === d.trials && same(buildResults(saved.trials), d.matrix));
    if (d.candidate) requireEvidence(confirmed(d.baseline, d.candidate, d.matrix));
    for (const sample of [d.baseline, d.candidate]) {
      if (!sample) continue;
      const folder = join(root, '.ghostshift', 'shifts', runId);
      await privateDirectory(join(folder, sample.version), false);
      await checkSample(folder, sample);
    }
  }
  if (d.endurance) {
    requireEvidence(d.endurance.seconds === d.seconds
      && Date.parse(d.endurance.startedAt) >= Date.parse(d.events[4].at)
      && Date.parse(d.endurance.finishedAt) <= Date.parse(d.events[5].at));
    const out = join(root, privateRuns, runId);
    await privateDirectory(out, false);
    await verifyEndurance(out, d.endurance);
  }
  if (d.portfolio) {
    if (d.baseline) {
      requireEvidence(d.previews?.length === pins.length - 1 && d.previews.every((item, index) =>
        item.version === pins[index + 1] && item.testHash === d.baseline?.testHash && item.functional));
      if (d.candidate) requireEvidence(same(d.candidate, d.previews.find(item => item.version === d.candidate?.version)));
    }
    const source = d.portfolio.plan?.queue.find(item => item.previousRunId)?.previousRunId;
    const previous = source ? await previousShift(d, source) : undefined;
    requireEvidence(!d.portfolio.plan || d.portfolio.plan.samples === d.seconds! / 3);
    await verifyPortfolio(d.portfolio, runId, join(root, '.ghostshift', 'shifts', runId), !!d.endurance, previous);
    if (d.candidate) requireEvidence(d.handoffs[1].edit?.to === d.candidate.version);
  }
  return state;
}

function bridgeFailure(error: unknown) {
  const message = error instanceof Error && /^Tirion (profile unavailable|command failed|invalid response|unsafe completion|isolation cleanup failed)$/.test(error.message)
    ? error.message : 'Tirion unavailable';
  const attempts = isRecord(error) && isRecord(error.error) ? error.error.providerAttempts : undefined;
  return Number.isSafeInteger(attempts) ? `${message} (provider attempts ${attempts})` : message;
}

async function review(state: State, stage: Review, folder: string, save: () => Promise<void>) {
  const d = state.decision;
  const [role] = reviewers[stage];
  const context = await contextFor(d, stage);
  if (d.mode === 'offline') return invokeAgent(role, context, async () => offline(d, stage, role), 'offline');
  d.reason = `${stage} handoff failed validation`;
  const ask = provider(state, stage, folder, save);
  return invokeAgent(role, context, prompt => ask(prompt, context), 'tirion', d.portfolio ? 1 : 2);
}

// Keep only the narrow handoff contract. Malformed output can still follow
// the original format-correction policy, but is never saved for replay.
function parsedReply(text: string, stage: Review | TrialPackage, context: Context) {
  if (text.length > 16_000) return;
  const fenced = /^\x60{3}(?:json)?[ \t]*\r?\n([\s\S]+)\r?\n\x60{3}$/i.exec(text.trim());
  const [role, pass, stop] = stage === 'ms' || stage === 'bytes' ? reviewers.investigate : reviewers[stage];
  try {
    const value: unknown = JSON.parse(fenced?.[1] ?? text);
    if (validate(value, role, context, [pass, stop])) return value;
  } catch { /* The agent will reject invalid JSON. */ }
}

function provider(state: State, stage: Review | TrialPackage, folder: string, save: () => Promise<void>,
  signal?: AbortSignal, readings?: Readings) {
  const d = state.decision;
  const replay = state.reply;
  return async (prompt: string, context: Context) => {
    const fingerprint = (handoff: Handoff) => digest(JSON.stringify([
      state.identity, stage, d.calls, d.receipts.at(-1), context, handoff, readings,
    ]));
    if (replay) {
      requireEvidence(state.pending === stage && replay.fingerprint === fingerprint(replay.handoff));
      // Omega still validates the handoff. This branch can never dispatch a correction.
      return JSON.stringify(replay.handoff);
    }
    if (d.calls >= d.maxCalls) {
      d.reason = 'Model call limit reached';
      throw new Error(d.reason);
    }
    state.pending = stage;
    d.calls++;
    await save(); // Charge the attempt before dispatch, including format corrections.
    signal?.throwIfAborted();
    const { text, receipt } = await complete(prompt, folder).catch(error => {
      d.reason = bridgeFailure(error);
      throw new Error(d.reason);
    });
    const safe: CallReceipt = { stage, sessionPrefix: receipt.sessionId.slice(0, 15), requests: receipt.requests };
    for (const key of ['inputTokens', 'outputTokens', 'providerAttempts'] as const) {
      if (typeof receipt[key] === 'number' && Number.isSafeInteger(receipt[key])) safe[key] = receipt[key];
    }
    d.receipts.push(safe);
    const handoff = parsedReply(text, stage, context);
    if (handoff) state.reply = { handoff, fingerprint: fingerprint(handoff), readings };
    await save();
    return text;
  };
}

type Checkpoint = () => Promise<void>;

async function runScheduledReview(state: State, folder: string, monitor: Monitor, save: Checkpoint, slot: number, signal: AbortSignal, snapshot?: Portfolio) {
  signal.throwIfAborted();
  const d = state.decision;
  const p = d.portfolio!;
  const report = (stage: string, outcome: string) => monitor.stage({ at: new Date().toISOString(), stage, outcome }, d);
  const task = slot === 1 || slot === 5 ? monitor.milestone : undefined;
  if (slot === 1 || slot === 6 || d.seconds === 21_600 || task) {
    await monitor.refresh();
    signal.throwIfAborted();
    report('sonar', p.signal.reason);
    if (task) {
      await task(slot, d, signal);
      signal.throwIfAborted();
    }
  }
  if (slot === 1 || slot === 6) return;
  const index = slot < 4 ? 0 : 1;
  if (!p.plan) {
    requireEvidence(slot === 2 && snapshot);
    p.plan = await planReviews(snapshot, await previousShift(d));
    signal.throwIfAborted();
    await save();
    report('plan', p.plan.queue.map(item => `${item.action} ${item.name} · ${item.reason}`).join(' → '));
  }
  const name = p.plan.queue[index].name;
  const existing = p.reviews[index];
  if (slot % 2 === 0) {
    if (existing) return;
    report(`assess ${name}`, 'Comparing the installed and proposed releases');
    // Preserve the exact readings seen by the investigator even when the new
    // worker reaches this slot at a different pace. Its own clock stays fresh.
    const { samples, failures } = state.reply?.readings ?? p;
    const readings = { samples, failures: structuredClone(failures) };
    const ask = d.mode === 'local' ? provider(state, name, folder, save, signal, readings) : undefined;
    const job = await investigatePackage({ ...p, ...readings }, d.runId, folder, name, ask, signal);
    signal.throwIfAborted();
    p.reviews.push(job);
    delete state.pending;
    delete state.reply;
    await save();
    const action = job.status === 'accepted' ? 'Local trial passed' : job.status;
    report(`compare ${name}`, `${action} · ${job.reason}`);
  } else {
    requireEvidence(existing?.trial.name === name);
    if (existing.confirmed) return;
    await confirmReview(folder, existing);
    await save();
    report(`recheck ${name}`, 'Repeated the regression and confirmed the decision');
  }
}

async function supervisedEndurance(state: State, folder: string, monitor: Monitor, save: Checkpoint) {
  const d = state.decision;
  const p = d.portfolio!;
  const seconds = d.seconds!;
  const out = join(root, privateRuns, d.runId);
  // A recovered shift keeps finished reviews, never the previous worker's clock.
  const { samples, failures } = newPortfolio(p.signal);
  Object.assign(p, { samples, failures });
  let scheduled = Promise.resolve();
  const controller = new AbortController();
  const { signal } = controller;
  function progress(point: EnduranceProgress) {
    signal.throwIfAborted();
    measurePulse(p, point, seconds);
    monitor.batch(point, d);
    const slot = milestone(point.batches, seconds);
    if (!slot) return;
    // A network lookup or model turn may take longer than the batch watchdog.
    // Serialize those jobs off the reader and join them before final verification.
    const snapshot = slot === 2 && !p.plan ? structuredClone(p) : undefined;
    scheduled = scheduled.then(() => runScheduledReview(state, folder, monitor, save, slot, signal, snapshot))
      .catch(() => { controller.abort(); });
  }
  let result: Endurance;
  try {
    result = await runEndurance(out, seconds, progress);
  } catch (error) {
    controller.abort();
    throw error;
  } finally {
    await scheduled;
  }
  requireEvidence(!signal.aborted && p.samples === seconds && portfolioComplete(p));
  return result;
}

async function runStages(state: State, folder: string, launch: Launch, save: () => Promise<void>, monitor?: Monitor) {
  const d = state.decision;
  const stages = stageList(d.seconds);
  if (d.status !== 'incomplete') return;
  if (state.pending && !state.reply) {
    d.status = 'blocked';
    d.reason = `Interrupted ${state.pending} call has no confirmed reply. Check provider usage and authorize a new budget for a separate run. This call will not be repeated.`;
    return;
  }
  const workflow = defineWorkflow({ id: `queue-${d.mode}`, name: 'Queue dependency maintenance',
    steps: stages.map(stage => toolStep(stage, 'maintain', { arguments: { stage } })) }).workflow;
  const runner = new AgentWorkflowRunner({ journal: false, durability: 'sync', onCheckpoint: async cp => {
    state.checkpoint = cp;
    await save();
  } });
  runner.runtime.tools.register({
    name: 'maintain', description: 'Run one fixed queue maintenance stage',
    inputSchema: { type: 'object', properties: { stage: { type: 'string', enum: [...stages] } }, required: ['stage'], additionalProperties: false },
    execute: async args => {
      requireEvidence(isRecord(args) && stages.includes(args.stage as Stage) && d.status === 'incomplete');
      const stage = args.stage as Stage;
      const index = stages.indexOf(stage);
      // A kill between committing the result and Omega's checkpoint must not
      // repeat a completed agent or trial.
      if (index < d.events.length) return { stage };
      requireEvidence(index === d.events.length);
      console.error(`[${index + 1}/${stages.length}] ${stage}`);
      d.reason = `${stage} did not complete`;
      let outcome: string;
      if (stage === 'measure') {
        const result = await runCalibration(launch, d.calibrationRunId ? { runId: d.calibrationRunId }
          : { onStart: async id => { d.calibrationRunId = id; await save(); } });
        console.error(`Calibration · ${result.restored} restored, ${result.executed} newly executed`);
        const matrix = buildResults(result.trials);
        requireEvidence(result.trials.length === 32 && result.trials.every(valid) && selectRelease(matrix));
        const sample = await verifySample(folder, baseline);
        requireEvidence(reproduced(sample));
        if (d.portfolio) {
          const previews = await previewSamples(folder);
          requireEvidence(previews.every(item => item.testHash === sample.testHash && item.functional)
            && previews.some(item => confirmed(sample, item, matrix)));
          d.previews = previews;
        }
        if (d.mode === 'local') d.vortex = await vortex(join(folder, baseline), process.env.SONAR_PROJECT_KEY ?? 'Rituraj-13_GhostShift');
        d.baseline = sample;
        d.matrix = matrix;
        d.trials = result.trials.length;
        outcome = 'reproduced';
      } else if (stage === 'apply') {
        const selected = selectRelease(d.matrix);
        const pin = d.portfolio ? d.handoffs[1].edit?.to : selected;
        requireEvidence(pin && pin === selected && d.handoffs.at(-1)?.action === 'repair');
        if (d.portfolio) {
          requireEvidence(!reviewConstraint(d.portfolio.signal, 'p-map'));
          await monitor!.refresh();
        }
        const sample = await verifySample(folder, pin);
        requireEvidence(confirmed(d.baseline, sample, d.matrix));
        if (d.portfolio) requireEvidence(same(sample, d.previews?.find(item => item.version === pin)));
        d.candidate = sample;
        outcome = pin;
      } else if (stage === 'endurance') {
        requireEvidence(d.seconds && d.candidate?.version === '7.0.6' && confirmed(d.baseline, d.candidate, d.matrix));
        const out = join(root, privateRuns, d.runId);
        const summary = monitor ? await supervisedEndurance(state, folder, monitor, save)
          : await runEndurance(out, d.seconds);
        await verifyEndurance(out, summary);
        requireEvidence(summary.seconds === d.seconds && summary.maxRetained === 0
          && Date.parse(summary.startedAt) >= Date.parse(d.events[4].at) && Date.parse(summary.finishedAt) <= Date.now());
        d.endurance = summary;
        outcome = `${summary.calls} candidate calls across ${summary.batches} batches`;
      } else {
        const handoff = await review(state, stage, folder, save).catch(() => {
          d.status = 'blocked';
          delete state.pending;
          delete state.reply;
          throw new Error('Review unavailable');
        });
        delete state.pending;
        delete state.reply;
        d.handoffs.push(handoff);
        outcome = handoff.action;
        if (outcome !== reviewers[stage][1]) {
          d.status = 'blocked';
          d.reason = `${stage} returned ${outcome}`;
        }
      }
      const event = { stage, at: new Date().toISOString(), outcome };
      d.events.push(event);
      await save();
      monitor?.stage(event, d);
      requireEvidence(d.status === 'incomplete');
      return { stage };
    },
  });
  const result = state.checkpoint
    ? await runner.resume(workflow, { input: {} }, { checkpoint: state.checkpoint })
    : await runner.run(workflow, { input: {} });
  if (result.status === 'succeeded' && state.checkpoint?.phase === 'finished' && d.events.length === stages.length
    && reviews.every((stage, i) => d.handoffs[i]?.action === reviewers[stage][1]) && confirmed(d.baseline, d.candidate, d.matrix)) {
    d.status = 'verified';
    d.reason = d.mode === 'offline' ? 'Local checks passed under deterministic offline policy. No model was called.'
      : `Local checks passed with ${d.handoffs.length + (d.portfolio?.reviews.length ?? 0)} validated Tirion handoffs.`;
  }
}

async function runShift(options: Options, runId: string, launch: Launch, monitor?: Monitor) {
  const mode = options.mode;
  const base = join(root, '.ghostshift', 'shifts');
  const folder = join(base, runId);
  const path = join(folder, 'state.json');
  await privateDirectory(base, !options.runId);
  if (!options.runId) await mkdir(folder, { mode: 0o700 });
  await privateDirectory(folder, false);
  const lock = await open(folder, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    const held = spawnSync('/usr/bin/flock', ['-n', '3'], { stdio: ['ignore', 'ignore', 'pipe', lock.fd], env: {} });
    requireEvidence(held.status === 0);
    const maxCalls = options.maxCalls ?? 0;
    const state: State = options.runId ? await restore(path, runId, mode) : {
      identity: await identity(runId, mode, maxCalls, options.seconds),
      decision: { schema: 1, runId, mode, status: 'incomplete', reason: 'Shift started',
        ...(options.seconds && { seconds: options.seconds }),
        ...(monitor && { portfolio: newPortfolio(monitor.signal) }),
        baseline: null, candidate: null, matrix: [], calibrationRunId: null, trials: 0, events: [], handoffs: [],
        calls: 0, maxCalls, receipts: [], productionBlocked: true, reviewBlocked: true,
        vortex: { ready: false, project: null, reason: mode === 'offline' ? 'Offline mode skips Vortex' : 'Vortex not checked' } },
    };
    const d = state.decision;
    requireEvidence(Boolean(monitor) === Boolean(d.portfolio));
    if (monitor) {
      requireEvidence(same(monitor.signal, d.portfolio?.signal));
      requireEvidence(d.seconds === options.seconds && d.maxCalls === options.maxCalls);
      if (options.runId) monitor.restore(d);
    }
    const out = join(root, privateRuns, runId);
    await privateDirectory(out, true);
    if (options.runId) console.error(`Restored ${d.events.length} completed stages · ${d.calls} model calls already used`);
    const save = async () => {
      const payload = JSON.stringify(state);
      const text = JSON.stringify({ payload, sha256: digest(payload) });
      requireEvidence(Buffer.byteLength(text) <= limit);
      await atomic(path, text);
      await atomic(join(out, 'events.jsonl'), d.events.map(event => JSON.stringify({ runId, mode, ...event }) + '\n').join(''));
    };
    await save();
    const wasVerified = d.status === 'verified';
    await runStages(state, folder, launch, save, monitor);
    await save();
    await atomic(join(out, 'decision.json'), JSON.stringify(d, null, 2) + '\n');
    await atomic(join(out, 'report.html'), renderReport(d));
    await atomic(join(out, 'report.md'), renderMarkdown(d));
    if (monitor && !wasVerified && d.status === 'verified' && portfolioComplete(d.portfolio!)) {
      await atomic(memoryPath(d), runId);
    }
    return d;
  } finally { await lock.close(); }
}

export type NightMode = 'live' | 'offline-rehearsal' | 'live-diagnostic';
export async function startMonitoredShift(runId: string, mode: NightMode, launch: Launch, monitor: Monitor, resume = false) {
  requireEvidence(validRunId(runId));
  requireEvidence(!resume || mode !== 'live');
  const options: Options = mode === 'offline-rehearsal'
    ? { mode: 'offline', maxCalls: 0, seconds: 60, ...(resume && { runId }) }
    : { mode: 'local', maxCalls: 6, seconds: mode === 'live' ? 21_600 : 60, ...(resume && { runId }) };
  return runShift(options, runId, launch, monitor);
}

export async function shiftMain(args: string[], launch: Launch): Promise<number> {
  const options = parseShift(args);
  const json = args.includes('--json');
  if (!options) {
    console.error('Usage: shift (--offline | --local --max-calls 1..10) [--soak-seconds 1..21600] [--json] | shift (--offline | --local) --resume <run-id> [--json]');
    console.log(json ? JSON.stringify({ error: 'invalid usage' }) : 'Invalid shift options.');
    return 2;
  }
  const runId = options.runId ?? randomUUID();
  console.error(`Shift ID: ${runId} (${options.mode})`);
  try {
    const d = await runShift(options, runId, launch);
    console.log(json ? JSON.stringify(d) : [
      `GhostShift ${d.mode} | ${runId} | ${d.status}`, d.reason,
      `${d.trials}/32 trials | ${d.handoffs.length}/4 handoffs | ${d.calls}/${d.maxCalls} model calls`,
      ...[d.baseline, d.candidate].flatMap(s => s ? [`p-map ${s.version} | retained [${s.retained.join(', ')}]`] : []),
      ...(d.endurance ? [`Candidate endurance | ${d.endurance.calls} calls over ${d.endurance.elapsedMs} ms | ${privateRuns}/${runId}/${d.endurance.log}`] : []),
      `Optional Vortex · ${d.vortex.reason} | Production and review blocked`,
      `${privateRuns}/${runId}/decision.json`, `${privateRuns}/${runId}/report.md`, `${privateRuns}/${runId}/report.html`,
    ].join('\n'));
    return d.status === 'verified' ? 0 : d.status === 'blocked' ? 1 : 3;
  } catch {
    const reason = 'Shift incomplete. Check prerequisites, run mode, lock and private evidence.';
    console.log(json ? JSON.stringify({ runId, mode: options.mode, status: 'incomplete', reason, productionBlocked: true, reviewBlocked: true }) : reason);
    return 3;
  }
}
