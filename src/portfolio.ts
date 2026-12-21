import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { invokeAgent, validate, type Context, type Handoff } from './crew.ts';
import { applyPackage, checkPackage, comparePackage, verifyPackage, type PackageTrial, type TrialPackage } from './package-trials.ts';
import { findingsFor, priorityQueue, reviewConstraint } from './routing.ts';
import { validSignal, type SonarSignal } from './sonar-actions.ts';
import { validRunId } from './workflow.ts';
import { checkPulse, type Pulse } from './telemetry.ts';

export interface PackageReview {
  trial: PackageTrial;
  handoff: Handoff;
  status: 'accepted' | 'rejected' | 'held';
  reason: string;
  confirmed: boolean;
  measurementHash?: string;
}
export interface PlannedReview {
  name: TrialPackage;
  action: 'investigate' | 'reassess';
  reason: string;
  findings: number;
  delta: number;
  previousRunId?: string;
}

export interface Portfolio {
  plan?: { samples: number; failures: Portfolio['failures']; queue: PlannedReview[] };
  signal: SonarSignal;
  reviews: PackageReview[];
  samples: number;
  failures: Record<TrialPackage, { before: number; after: number }>;
}

export function newPortfolio(signal: SonarSignal): Portfolio {
  return { signal, reviews: [], samples: 0, failures: {
    ms: { before: 0, after: 0 }, bytes: { before: 0, after: 0 },
  } };
}

export function measurePulse(p: Portfolio, point: Pulse, seconds: number) {
  const readings = checkPulse(point, seconds);
  for (const name of ['ms', 'bytes'] as const) {
    const f = p.failures[name];
    if (!readings[name].before) f.before++;
    if (!readings[name].after) f.after++;
  }
  p.samples++;
  if (!readings.ms.after || !readings.bytes.after) throw new Error('Telemetry regression');
  return readings;
}

interface PreviousShift {
  runId: string;
  portfolio: Portfolio;
}

function measurementHash(trial: PackageTrial, confirmed: boolean) {
  return createHash('sha256').update(JSON.stringify({ trial, confirmed })).digest('hex');
}

async function matchesRejection(previous: PreviousShift, current: Portfolio, name: TrialPackage) {
  const prior = previous.portfolio;
  const rejection = prior.reviews.find(job => job.trial?.name === name);
  const matches = validRunId(previous.runId) && rejection?.confirmed === true
    && rejection.status === 'rejected' && !rejection.trial.eligible
    && isDeepStrictEqual(prior.signal, current.signal) && prior.plan?.samples === current.samples
    && isDeepStrictEqual(prior.plan.failures?.[name], current.failures[name])
    && rejection.measurementHash === measurementHash(rejection.trial, true);
  if (!matches) return false;
  await checkPackage(rejection.trial);
  return true;
}

// Compare the same window of worker observations, not full-night totals against
// an in-progress worker. A match only changes what the investigator must check.
export async function planReviews(p: Portfolio, previous?: PreviousShift) {
  const { signal, samples, failures } = p;
  const queue: PlannedReview[] = [];
  for (const name of priorityQueue(signal)) {
    const findings = findingsFor(signal, name).length;
    const delta = failures[name].before - failures[name].after;
    if (previous && await matchesRejection(previous, p, name)) {
      queue.push({ name, action: 'reassess', findings, delta, previousRunId: previous.runId,
        reason: 'The same evidence led to a confirmed rejection. Check for counterevidence.' });
    } else {
      const reason = findings ? `Matching SonarQube rules need review (${findings}).`
        : `Worker failures changed from ${failures[name].before} to ${failures[name].after} in ${samples} readings.`;
      queue.push({ name, action: 'investigate', findings, delta, reason });
    }
  }
  queue.sort((a, b) => b.findings - a.findings
    || Number(a.action === 'reassess') - Number(b.action === 'reassess') || b.delta - a.delta);
  return { samples, failures: structuredClone(failures), queue };
}

function trialContext(p: Portfolio, runId: string, trial: PackageTrial): Context {
  const { name, from, to } = trial;
  const reassess = p.plan?.queue.some(item => item.name === name && item.action === 'reassess');
  return {
    runId, findingId: `telemetry-${name}`, revision: from,
    evidenceIds: ['sonar-main', 'regression', 'worker-readings', ...(reassess ? ['prior-rejection'] : [])],
    pin: { name, from, choices: [to] },
    evidence: JSON.stringify({
      stage: 'baseline', sonar: p.signal,
      ...(reassess && { reviewQuestion: 'A prior comparison with matching evidence was rejected. What fresh counterevidence, if any, shows a new benefit? Reassess the tests and current readings independently.' }),
      scope: 'Local telemetry display. The comparison ran identical regression files on both releases, identified by trial.testHash. Only propose a local copy if the new pin fixes a failure without losing passing behavior. SonarQube main governs the project. A merge needs a separate candidate analysis.',
      trial, samples: p.samples, telemetryFailures: p.failures[name],
      constraint: reviewConstraint(p.signal, name) || 'No matching open findings',
    }),
  };
}

function offline(c: Context, trial: PackageTrial, constraint: string) {
  const { runId, findingId, revision, evidenceIds } = c;
  const change = !constraint && trial.eligible;
  return JSON.stringify({ schema: 1, runId, findingId, revision, evidenceIds, role: 'investigator',
    action: change ? 'challenge' : 'stop', justification: constraint || trial.reason,
    uncertainty: 'Deterministic example-only comparison.',
    edit: change ? { package: trial.name, from: trial.from, to: trial.to } : null });
}

function disposition(signal: SonarSignal, trial: PackageTrial, handoff: Handoff) {
  const constraint = reviewConstraint(signal, trial.name);
  if (constraint) return { status: 'held', reason: constraint } as const;
  if (!trial.eligible) return { status: 'rejected', reason: trial.reason } as const;
  if (!handoff.edit) return { status: 'held', reason: 'Investigator declined the change after reviewing the evidence.' } as const;
  return { status: 'accepted', reason: trial.reason } as const;
}

export async function investigatePackage(p: Portfolio, runId: string, folder: string, name: TrialPackage,
  complete?: (prompt: string, context: Context) => Promise<string>, signal?: AbortSignal): Promise<PackageReview> {
  signal?.throwIfAborted();
  const trial = await comparePackage(name);
  signal?.throwIfAborted();
  const c = trialContext(p, runId, trial);
  const handoff = await invokeAgent('investigator', c,
    complete ? prompt => complete(prompt, c) : async () => offline(c, trial, reviewConstraint(p.signal, name)),
    complete ? 'tirion' : 'offline', 1);
  signal?.throwIfAborted();
  const result = disposition(p.signal, trial, handoff);
  if (result.status === 'accepted' && handoff.edit) await applyPackage(folder, trial, handoff.edit, signal);
  return { trial, handoff, ...result, confirmed: false, measurementHash: measurementHash(trial, false) };
}

export async function confirmReview(folder: string, job: PackageReview) {
  if (job.status === 'accepted') await verifyPackage(folder, job.trial);
  else if (!isDeepStrictEqual(await comparePackage(job.trial.name), job.trial)) throw new Error('Comparison changed');
  job.measurementHash = measurementHash(job.trial, true);
  job.confirmed = true;
}

export async function verifyPortfolio(p: Portfolio, runId: string, folder: string, done: boolean, previous?: PreviousShift) {
  if (!validSignal(p.signal)) throw new Error('Missing project evidence');
  if (p.plan) {
    const { samples, failures } = p.plan;
    for (const name of priorityQueue(p.signal)) {
      const { before, after } = failures[name];
      if (!Number.isSafeInteger(before) || before < 0 || before > samples || after !== 0) throw new Error('Invalid readings');
    }
    const expected = await planReviews({ ...p, samples, failures }, previous);
    if (!isDeepStrictEqual(p.plan, expected)) throw new Error('Invalid review plan');
  }
  const queue = p.plan?.queue.map(item => item.name) ?? [];
  if (p.reviews.length > queue.length || (done && !portfolioComplete(p))) throw new Error('Incomplete review queue');
  for (const [i, job] of p.reviews.entries()) {
    const { trial, handoff } = job;
    const match = disposition(p.signal, trial, handoff);
    if (trial.name !== queue[i] || !validate(handoff, 'investigator', trialContext(p, runId, trial), ['challenge', 'stop'])
      || job.status !== match.status || job.reason !== match.reason || typeof job.confirmed !== 'boolean'
      || job.measurementHash !== measurementHash(trial, job.confirmed)) {
      throw new Error('Inconsistent review');
    }
    // Check saved outputs without advancing the persisted schedule.
    await checkPackage(trial, job.status === 'accepted' ? folder : undefined);
  }
}

export function portfolioComplete(p: Portfolio) {
  return p.reviews.length === 2 && p.reviews.every(job => job.confirmed)
    && p.samples > 0 && p.failures.bytes.after === 0 && p.failures.ms.after === 0;
}

// Every sample comes from an actual batch. Live milestones are one hour apart.
// The rehearsal compresses the same six intervals into a minute.
export function milestone(batches: number, seconds: number) {
  const interval = seconds / 6;
  return batches > 0 && batches <= seconds && batches % interval === 0 ? batches / interval : 0;
}
