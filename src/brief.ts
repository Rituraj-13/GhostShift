import { randomUUID } from 'node:crypto';
import { rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Report } from './candidate.ts';
import type { Desk } from './desk.ts';
import { handoverHtml, handoverMarkdown, type Handover } from './handover.ts';
import type { Decision } from './maintenance.ts';
import type { WatchEvidence } from './watch.ts';

export function proofFor(report: Report): NonNullable<Handover['proof']> {
  const pass = report.status === 'pass' && report.gate === 'OK' && report.pr === 1
    && report.ci && report.check && report.sha && report.provenance;
  if (!pass) return { pr: 1, sha: report.sha ?? 'unconfirmed', status: 'hold',
    reason: report.reason ?? 'Incomplete check evidence. Keep changes local.' };
  const source = report.provenance === 'original' ? 'Original candidate commit' : 'Same files, separate run';
  return { pr: 1, sha: report.sha!, status: 'pass',
    reason: source + '. Tests and SonarQube passed on this head. Review p-map and ms before merging.' };
}

function memory(d: Decision, job?: WatchEvidence) {
  const previous = d.portfolio?.plan?.queue.find(item => item.previousRunId);
  return [
    previous ? `Reassessed ${previous.name} after ${previous.previousRunId}.` : 'No prior package rejection selected.',
    job?.previousRunId ? `Compared repository evidence with ${job.previousRunId}.` : '',
    job?.selection ?? '',
  ].filter(Boolean).join(' ');
}

function watchSummary(job?: WatchEvidence) {
  if (!job) return 'Review each local change against the measurements below.';
  const trials = job.trials.map(t => t.version + ' ' + t.outcome).join(', ');
  const repeat = job.repeat?.confirmed ? 'Repeat confirmed' : 'No confirmed repeat';
  return `${job.project} · ${job.testScript} · ${job.package} · ${trials || 'No trials'} · ${repeat}. ${job.nextAction} Outside draft #1.`;
}

export function buildBrief(desk: Desk, d: Decision, job?: WatchEvidence, report?: Report): Handover {
  const changes = (status: string) => desk.changes.filter(c => c.status === status)
    .map(c => `${c.name} ${c.from} → ${c.to} · ${c.reason}`);
  const verified = desk.state === 'verified';
  const actors = [...d.handoffs, ...d.portfolio?.reviews.map(j => j.handoff) ?? [], ...job?.handoffs ?? []];
  const roles = ['observer', 'investigator', 'verifier'].map(role =>
    role + ' × ' + actors.filter(h => h.role === role).length).join(' · ');
  const proof = report && proofFor(report);
  const held = [...changes('held'), ...changes('pending')];
  if (job && (job.status === 'hold' || !job.repeat?.confirmed)) held.push(job.package + ' · ' + job.reason);
  if (proof?.status === 'hold') held.push('Draft #1 · Check the current head and required checks before review.');
  return {
    mode: desk.mode, status: verified ? 'verified' : 'incomplete', runId: desk.runId,
    log: desk.recoveryLog ?? 'night.jsonl', roles: 'Omega handoffs · ' + roles, seconds: desk.seconds,
    startedAt: d.endurance?.startedAt ?? desk.startedAt, finishedAt: d.endurance?.finishedAt ?? desk.at,
    calls: desk.calls, requests: d.endurance?.calls ?? 0, peak: desk.peakRssBytes / 1048576,
    analysis: desk.analysisId, retained: d.endurance?.maxRetained, repositoryEvidence: !!job,
    batches: desk.completed, revision: desk.revision, accepted: changes('accepted'), rejected: changes('rejected'),
    held, plan: d.portfolio?.plan?.queue.map(j => `${j.action} ${j.name} · ${j.reason}`) ?? [],
    watch: watchSummary(job), memory: memory(d, job), proof,
    incidents: [...(verified ? [] : [d.reason]), ...(desk.recoveryLog ? ['Recovered run. Preserve the original log.'] : []),
      ...(job?.repeat?.confirmed === false ? ['Repository repeat failed. Patch withdrawn.'] : [])],
  };
}

export async function writeBrief(directory: string, desk: Desk, d: Decision, job?: WatchEvidence,
  compare = async (id: string) => (await import('./candidate.ts')).candidate(['compare', id, '1'])) {
  async function save(file: string, body: string) {
    const temp = join(directory, randomUUID() + '.tmp');
    await writeFile(temp, body, { mode: 0o600, flag: 'wx' });
    await rename(temp, join(directory, file));
  }
  const eligible = desk.state === 'verified' && desk.mode !== 'offline-rehearsal' && !desk.recoveryLog;
  const report = eligible ? await compare(desk.runId).catch((): Report =>
    ({ status: 'hold', pr: 1, reason: 'Draft comparison unavailable. Retry the read-only check.' })) : undefined;
  if (report) await save('candidate-gate.json', JSON.stringify({ ...report, runId: desk.runId,
    checkedAt: new Date().toISOString() }, null, 2) + '\n');
  const brief = buildBrief(desk, d, job, report);
  await save('handover.md', handoverMarkdown(brief));
  await save('handover.html', handoverHtml(brief));
  desk.brief = true;
  if (brief.proof) {
    desk.compared = true;
    desk.note = `Draft #1 · ${brief.proof.status} · ${brief.proof.reason}`;
  }
  return brief;
}
