import type { Desk } from './desk.ts';
import { previousShift, type Decision } from './maintenance.ts';
import { complete } from './tirion.ts';
import { runWatch, type WatchEvidence } from './watch.ts';

type RecordEvent = (event: string, fields: object) => void;
const roles = ['observer', 'investigator', 'verifier'];

export function showJob(desk: Desk, job: WatchEvidence) {
  const confirmed = job.status === 'verified' && job.repeat?.confirmed === true;
  const status = job.status === 'hold' ? 'Held' : confirmed ? 'Repeat confirmed' : 'Awaiting independent repeat';
  desk.watch = { calls: job.calls, confirmed,
    summary: `${job.project} · ${job.package} ${job.from} → ${job.to ?? 'undecided'} · ${status}. ${job.reason}` };
}

export async function scheduledWatch(slot: number, d: Decision, signal: AbortSignal,
  desk: Desk, directory: string, record: RecordEvent) {
  if (slot !== 1 && slot !== 5) throw new Error('Unexpected repository slot');
  const previous = slot === 1 ? await previousShift({ ...d, seconds: 60 }) : undefined;
  let dispatches = 0;
  const job = await runWatch({
    runId: d.runId, directory, revision: desk.revision, previousRunId: previous?.runId, signal,
    async complete(prompt) {
      const role = roles[dispatches++];
      record('repository-call', { role, number: dispatches });
      const result = await complete(prompt, directory);
      if (result.receipt.requests !== 1) throw new Error('Unexpected model usage');
      record('repository-reply', { role, requests: result.receipt.requests });
      return result.text;
    },
  }, slot);
  showJob(desk, job);
  const { project, workspace, package: name, testScript, from, to, reason, status, selection, previousRunId } = job;
  const trials = slot === 1 ? job.trials : job.repeat?.trials;
  record(slot === 1 ? 'repository' : 'repository-repeat', {
    project, workspace, name, testScript, from, to, reason, status, selection, previousRunId,
    trials: trials?.map(({ version, outcome }) => ({ version, outcome })),
    confirmed: job.repeat?.confirmed, dispatches,
  });
  if (slot === 1) {
    for (const { role, action } of job.handoffs) {
      const row = { stage: 'repository ' + name, at: new Date().toISOString(), role, outcome: action };
      desk.events.push(row);
      record('repository-handoff', { ...row, restored: !dispatches });
    }
  }
}
