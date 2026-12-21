import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { open, realpath, rename, unlink } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { publicPackage } from './discovery-policy.ts';
import { isRecord } from './model.ts';
import { validate } from './crew.ts';
import type { WatchEvidence } from './watch.ts';
import { privateDirectory, validRunId } from './workflow.ts';
import { omit, readJson, stable } from './repo-scan.ts';

export interface WatchJob {
  project: string;
  workspace: string;
  package: string;
  testScript: string;
  trusted: true;
}

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid watchlist or watch evidence');
}

function relativeFolder(value: unknown) {
  return typeof value === 'string' && value.length <= 250
    && value.split('/').every(p => /^[\w@-][\w@.-]*$/u.test(p) && !omit(p));
}

function validJob(value: unknown): value is WatchJob {
  return isRecord(value) && value.trusted === true && publicPackage(value.package)
    && relativeFolder(value.project) && (value.workspace === '.' || relativeFolder(value.workspace))
    && typeof value.testScript === 'string' && /^[\w][\w.:-]{0,127}$/u.test(value.testScript);
}

export async function loadWatchlist(root: string) {
  const config = await readJson(join(root, 'watchlist.json'));
  const projects = config.projects;
  check(config.schema === 1 && Object.keys(config).length === 2 && Array.isArray(projects)
    && projects.length > 0 && projects.length <= 8 && projects.every(validJob));
  const seen = new Set<string>();
  for (const job of projects) {
    const target = join(root, job.project, job.workspace);
    const id = target + ':' + job.package;
    check(Object.keys(job).length === 5 && !seen.has(id) && await realpath(target) === target);
    seen.add(id);
  }
  return projects;
}

export const digest = (value: string) => createHash('sha256').update(value).digest('hex');

export async function readPrivate(path: string) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    check(info.isFile() && info.nlink === 1 && info.uid === process.getuid!()
      && !(info.mode & 0o077) && info.size <= 8 * 1024 * 1024);
    return await handle.readFile('utf8');
  } finally { await handle.close(); }
}

function checkRoles(e: WatchEvidence) {
  const { runId, testHash, handoffs, calls, from, to } = e;
  check(Number.isInteger(calls) && calls >= 0 && calls <= 3 && Array.isArray(handoffs));
  if (!calls) return check(handoffs.length === 0 && e.status === 'hold');
  check(testHash && /^[a-f0-9]{64}$/u.test(testHash) && to && to === e.trials.at(-1)?.version
    && e.trials[0].outcome === 'passed' && e.trials.at(-1)?.outcome === 'passed'
    && e.trials.length >= 2 && e.trials.every(t => t.outcome !== 'inconclusive'));
  if (!handoffs.length) return check(e.status === 'hold');
  check(calls === handoffs.length);
  const order = ['observer', 'investigator', 'verifier'] as const;
  const ids = ['snapshot', 'baseline', 'comparison', 'proposal'];
  for (const [i, item] of handoffs.entries()) {
    const actions = [['investigate', 'stop'], ['challenge', 'stop'], ['verified', 'hold']][i];
    check(validate(item, order[i], {
      workflow: 'repository', runId, findingId: 'package-review', revision: testHash,
      evidence: '{"stage":"baseline"}', evidenceIds: ids.slice(0, i + 2),
      ...(i === 1 && { pin: { name: e.package, from, choices: [to] } }),
    }, actions));
    if (i + 1 < handoffs.length) check(item.action === actions[0]);
  }
  const final = handoffs.at(-1)?.action;
  check(final === 'verified' || final === 'hold' || final === 'stop');
  check((e.status === 'verified') === (final === 'verified' && e.repeat?.confirmed !== false));
}

function checkTrials(trials: WatchEvidence['trials'], from: string, candidates: string[]) {
  check(Array.isArray(trials) && trials.length <= candidates.length + 1);
  for (const [i, t] of trials.entries()) {
    check(t.phase === (i ? 'candidate' : 'baseline') && t.version === (i ? candidates[i - 1] : from)
      && (t.outcome === 'inconclusive' || (t.outcome === 'passed' && t.exitCode === 0)
        || (t.outcome === 'failed' && Number.isInteger(t.exitCode) && t.exitCode! > 0 && t.exitCode! < 126)));
  }
}

export async function readWatch(directory: string, runId: string, revision: string): Promise<WatchEvidence | undefined> {
  check(validRunId(runId) && basename(directory) === runId && /^[a-f0-9]{40}$/u.test(revision));
  await privateDirectory(directory, false);
  const text = await readPrivate(join(directory, 'watch.json')).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (text === undefined) return;
  const { sha256, ...data } = JSON.parse(text);
  const e = data as WatchEvidence;
  check(sha256 === digest(JSON.stringify(e)) && validJob(e) && e.runId === runId && e.revision === revision
    && /^[a-f0-9]{64}$/u.test(e.configHash) && stable.test(e.from)
    && ['verified', 'hold'].includes(e.status) && Array.isArray(e.candidates) && e.candidates.length <= 2
    && e.candidates.every(v => stable.test(v) && v !== e.from)
    && (!e.previousRunId || (validRunId(e.previousRunId) && e.previousRunId !== runId)));
  checkTrials(e.trials, e.from, e.candidates);
  checkRoles(e);
  if (e.repeat) {
    check(e.to && e.handoffs.at(-1)?.action === 'verified' && typeof e.repeat.confirmed === 'boolean');
    checkTrials(e.repeat.trials, e.from, [e.to]);
    if (e.repeat.confirmed) check(e.repeat.trials.length === 2 && e.repeat.trials.every(t => t.outcome === 'passed')
      && e.repeat.testHash === e.testHash && e.repeat.diffHash === e.diffHash);
  }
  if (e.status === 'verified') {
    check(e.patch === 'watch.patch' && e.diffHash === digest(await readPrivate(join(directory, e.patch))));
  } else check(!e.patch);
  return e;
}

export async function saveWatch(directory: string, e: WatchEvidence) {
  const tmp = join(directory, randomUUID() + '.tmp');
  const handle = await open(tmp, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(JSON.stringify({ ...e, sha256: digest(JSON.stringify(e)) }, null, 2) + '\n');
      await handle.sync();
    } finally { await handle.close(); }
    await rename(tmp, join(directory, 'watch.json'));
  } finally { await unlink(tmp).catch(() => {}); }
}
