import { randomUUID } from 'node:crypto';
import { rename, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { validRunId } from './workflow.ts';
import type { Handoff } from './crew.ts';
import { reviewWithAgents } from './discovery.ts';
import { reviewRepository, type RepositoryReview } from './inventory.ts';
import { projectPaths } from './local.ts';
import { scanRepository } from './repo-scan.ts';
import { trialUpdates, type Installer, type Trial } from './repo-trials.ts';
export { readWatch } from './watch-storage.ts';
import { digest, readPrivate, readWatch, saveWatch, loadWatchlist, type WatchJob } from './watch-storage.ts';

export interface WatchEvidence extends WatchJob {
  runId: string;
  revision: string;
  status: 'verified' | 'hold';
  reason: string;
  selection: string;
  nextAction: string;
  from: string;
  to?: string;
  candidates: string[];
  trials: Trial[];
  testHash?: string;
  handoffs: Handoff[];
  calls: number;
  patch?: string;
  diffHash?: string;
  configHash: string;
  previousRunId?: string;
  repeat?: { trials: Trial[]; confirmed: boolean; testHash?: string; diffHash?: string };
}

interface WatchOptions {
  runId: string;
  directory: string;
  revision: string;
  previousRunId?: string;
  complete: (prompt: string) => Promise<string>;
  signal?: AbortSignal;
}

interface Services {
  root?: string;
  request?: typeof fetch;
  install?: Installer;
}

// Verify all opted-in targets before the first public request. Changing a
// range to a pin or running a different script requires separate consent.
async function target(root: string, job: WatchJob) {
  const directory = join(root, job.project);
  const scan = await scanRepository(directory);
  const project = scan.projects.find(p => p.path === job.workspace);
  const deps = project?.dependencies.filter(d => d.name === job.package);
  const dep = deps?.[0];
  if (!project?.scripts.includes(job.testScript) || deps?.length !== 1 || !dep?.locked
    || dep.nonPublic || dep.locked !== dep.spec || dep.section === 'peerDependencies') {
    throw new Error('Watch requires an exact direct public pin, matching lock and declared test');
  }
  return { directory, job, project, dep, from: dep.locked, ...scan };
}
type Target = Awaited<ReturnType<typeof target>>;

async function select(projects: Target[], configHash: string, options: WatchOptions, services: Services) {
  for (const [index, entry] of projects.entries()) {
    const { job, from, directory } = entry;
    const { workspace, package: name } = job;
    const report = await reviewRepository(directory, { workspace, package: name }, services);
    if (!report.candidates.length && index + 1 < projects.length) continue;
    const evidence: WatchEvidence = {
      ...job, configHash, runId: options.runId, revision: options.revision, status: 'hold', from,
      reason: report.reason, candidates: report.candidates, trials: [], handoffs: [], calls: 0,
      selection: `Watchlist priority ${index + 1} of ${projects.length}. Prefer the latest stable patch, then a same-major fallback.`,
      nextAction: 'Check the public release list and baseline lock before another run.',
    };
    return { entry, report, evidence };
  }
  throw new Error('Empty watchlist');
}

async function testUpdates(entry: Target, report: RepositoryReview, pending: string, install?: Installer) {
  const { directory, project, dep, job } = entry;
  await trialUpdates(directory, project, dep, job.testScript, report, pending, install);
  return report;
}

// The scheduler supplies only a completed, compatible diagnostic. Its local
// recommendation is never authority to export a patch in a different run.
async function priorRejection(e: WatchEvidence, options: WatchOptions) {
  const id = options.previousRunId;
  if (!validRunId(id) || id === e.runId) return false;
  const previous = await readWatch(join(dirname(options.directory), id), id, e.revision).catch(() => undefined);
  if (!previous || previous.configHash !== e.configHash || previous.project !== e.project
    || previous.workspace !== e.workspace || previous.package !== e.package || previous.testScript !== e.testScript) {
    return false;
  }
  e.previousRunId = id;
  if (previous.from !== e.from || previous.testHash !== e.testHash || previous.to !== e.to
    || previous.diffHash !== e.diffHash || !isDeepStrictEqual(previous.candidates, e.candidates)
    || !isDeepStrictEqual(previous.trials, e.trials)) {
    e.selection += ' Reassess because the releases, source or trial evidence changed.';
    return false;
  }
  const decision = previous.handoffs.at(-1)?.action;
  if (decision !== 'stop' && decision !== 'hold') {
    e.selection += ' Prior measurements match. A fresh decision is still required.';
    return false;
  }
  e.selection += ' The prior rejection matches the repeated measurements and exact change.';
  e.reason = 'Unchanged rejected proposal. Skipped another model review.';
  e.nextAction = 'Review the prior rejection or reassess when releases or evidence change.';
  return true;
}

async function assess(e: WatchEvidence, report: RepositoryReview, options: WatchOptions, pending: string) {
  e.trials = report.trials;
  if (report.testHash) e.testHash = report.testHash;
  e.reason = report.reason;
  e.nextAction = 'Inspect the installation and test results before retrying.';
  if (!report.proposal) return;
  if (e.trials.some(t => t.outcome === 'inconclusive')) {
    e.reason = 'An inconclusive comparison requires human review.';
    return;
  }
  e.to = report.proposal.to;
  e.diffHash = digest(await readPrivate(pending));
  if (await priorRejection(e, options)) return;
  e.nextAction = 'Review the local measurements and the agent decision before retrying.';
  try {
    const review = await reviewWithAgents(report, async prompt => {
      options.signal?.throwIfAborted();
      if (e.calls >= 3) throw new Error('Watch call budget exhausted');
      e.calls++;
      e.reason = 'Interrupted agent call has no committed result. No automatic retry.';
      await saveWatch(options.directory, e);
      return options.complete(prompt);
    }, e.runId);
    e.handoffs = review.handoffs;
    if (review.status === 'hold') {
      e.reason = 'The ' + e.handoffs.at(-1)?.role + ' declined the tested update.';
      return;
    }
  } catch {
    e.reason = 'Agent response unavailable or invalid. No automatic retry.';
    return;
  }
  options.signal?.throwIfAborted();
  if (e.diffHash !== digest(await readPrivate(pending))) throw new Error('Watch change was modified');
  await rename(pending, join(options.directory, 'watch.patch'));
  e.patch = 'watch.patch';
  e.status = 'verified';
  e.reason = 'Baseline and selected update passed. All three roles verified the local proposal.';
  e.nextAction = 'Inspect watch.patch and obtain a separate candidate quality gate before merging.';
}

async function repeat(e: WatchEvidence, job: WatchJob, root: string, options: WatchOptions, install?: Installer) {
  const pending = join(options.directory, randomUUID() + '.pending');
  try {
    options.signal?.throwIfAborted();
    const entry = await target(root, job).catch(() => undefined);
    const report: RepositoryReview = {
      projects: entry?.projects ?? [], lockfileVersion: entry?.lockfileVersion ?? null,
      candidates: [e.to!], trials: [], verdict: 'blocked', reason: 'Original target unavailable.',
    };
    if (entry?.from === e.from) await testUpdates(entry, report, pending, install);
    const hash = report.proposal ? digest(await readPrivate(pending)) : undefined;
    const confirmed = !!hash && hash === e.diffHash && report.testHash === e.testHash;
    e.repeat = { trials: report.trials, confirmed, ...(report.testHash && { testHash: report.testHash }),
      ...(hash && { diffHash: hash }) };
    if (!confirmed) {
      delete e.patch;
      e.status = 'hold';
      e.reason = 'The independent repeat did not confirm the original tests and patch.';
      e.nextAction = 'Check for source, install or test changes before a new review.';
      await unlink(join(options.directory, 'watch.patch'));
    } else e.reason = 'Fresh copies confirmed the same regression, exact pin and lock change.';
    await saveWatch(options.directory, e);
    return e;
  } finally { await unlink(pending).catch(() => {}); }
}

export async function runWatch(options: WatchOptions, slot: 1 | 5, services: Services = {}): Promise<WatchEvidence> {
  const root = services.root ?? fileURLToPath(projectPaths().root);
  const jobs = await loadWatchlist(root);
  const configHash = digest(JSON.stringify(jobs));
  const saved = await readWatch(options.directory, options.runId, options.revision);
  if (saved) {
    const job = jobs.find(j => j.project === saved.project && j.workspace === saved.workspace
      && j.package === saved.package && j.testScript === saved.testScript);
    if (!job || saved.configHash !== configHash) throw new Error('Watchlist changed');
    if (slot === 5 && !saved.repeat && saved.status === 'verified') {
      return repeat(saved, job, root, options, services.install);
    }
    return saved;
  }
  if (slot !== 1) throw new Error('Missing initial watch job');
  options.signal?.throwIfAborted();
  const projects = await Promise.all(jobs.map(job => target(root, job)));
  const { entry, report, evidence } = await select(projects, configHash, options, services);
  if (!report.candidates.length) {
    await saveWatch(options.directory, evidence);
    return evidence;
  }
  const pending = join(options.directory, randomUUID() + '.pending');
  try {
    await testUpdates(entry, report, pending, services.install);
    await assess(evidence, report, options, pending);
    await saveWatch(options.directory, evidence);
    return evidence;
  } finally {
    await unlink(pending).catch(() => {});
  }
}
