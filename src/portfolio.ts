import { isDeepStrictEqual } from 'node:util';
import { invokeAgent, validate, type Context, type Handoff } from './crew.ts';
import { applyPackage, comparePackage, verifyPackage, type PackageTrial, type TrialPackage } from './package-trials.ts';
import { priorityQueue, reviewConstraint } from './routing.ts';
import { validSignal, type SonarSignal } from './sonar-actions.ts';
import { checkPulse, type Pulse } from './telemetry.ts';

export interface PackageReview {
  trial: PackageTrial;
  handoff: Handoff;
  status: 'accepted' | 'rejected' | 'held';
  reason: string;
  confirmed: boolean;
}
export interface Portfolio {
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

function trialContext(p: Portfolio, runId: string, trial: PackageTrial): Context {
  const { name, from, to } = trial;
  return {
    runId, findingId: `telemetry-${name}`, revision: from,
    evidenceIds: ['sonar-main', 'regression', 'worker-readings'],
    pin: { name, from, choices: [to] },
    evidence: JSON.stringify({
      stage: 'baseline', sonar: p.signal,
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
  complete?: (prompt: string) => Promise<string>, signal?: AbortSignal): Promise<PackageReview> {
  signal?.throwIfAborted();
  const trial = await comparePackage(name);
  signal?.throwIfAborted();
  const c = trialContext(p, runId, trial);
  const handoff = await invokeAgent('investigator', c,
    complete ?? (async () => offline(c, trial, reviewConstraint(p.signal, name))), complete ? 'tirion' : 'offline', 1);
  signal?.throwIfAborted();
  const result = disposition(p.signal, trial, handoff);
  if (result.status === 'accepted' && handoff.edit) await applyPackage(folder, trial, handoff.edit, signal);
  return { trial, handoff, ...result, confirmed: false };
}

export async function confirmReview(folder: string, job: PackageReview) {
  if (job.status === 'accepted') await verifyPackage(folder, job.trial);
  else if (!isDeepStrictEqual(await comparePackage(job.trial.name), job.trial)) throw new Error('Comparison changed');
  job.confirmed = true;
}

export async function verifyPortfolio(p: Portfolio, runId: string, folder: string, done: boolean) {
  if (!validSignal(p.signal)) throw new Error('Missing project evidence');
  const queue = priorityQueue(p.signal);
  if (p.reviews.length > queue.length || (done && !portfolioComplete(p))) throw new Error('Incomplete review queue');
  for (const [i, job] of p.reviews.entries()) {
    const { trial, handoff } = job;
    const match = disposition(p.signal, trial, handoff);
    if (trial.name !== queue[i] || !validate(handoff, 'investigator', trialContext(p, runId, trial), ['challenge', 'stop'])
      || job.status !== match.status || job.reason !== match.reason || typeof job.confirmed !== 'boolean') {
      throw new Error('Inconsistent review');
    }
    // Check saved outputs without advancing the persisted schedule.
    await confirmReview(folder, { ...job });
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
