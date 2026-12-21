import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderDesk, renderReview, type Desk } from './desk.ts';
import { trackedExample } from './examples.ts';
import type { Decision, NightMode } from './maintenance.ts';
import type { SonarSignal } from './sonar-actions.ts';
import { priorityQueue } from './routing.ts';
import { projectPaths } from './local.ts';

export function createView(runId: string, mode: NightMode, signal: SonarSignal): Desk {
  const at = new Date().toISOString();
  return {
    runId, mode, state: 'running', startedAt: at, at, seconds: mode === 'live' ? 21_600 : 60,
    calls: 0, maxCalls: mode === 'offline-rehearsal' ? 0 : 9, completed: 0, peakRssBytes: 0, retained: 0,
    revision: signal.revision, analysisId: signal.analysisId, restored: 0,
    sonar: { action: signal.action, total: signal.total, reason: signal.reason,
      rules: signal.items.map(x => `${x.rule} · ${x.file}${x.line ? ':' + x.line : ''} · ${x.severity}`) },
    events: [], changes: [], history: [], note: 'Checking the queue baseline and installed releases.',
  };
}

type Change = Desk['changes'][number];
const scenario: Record<string, string> = {
  success: 'Success', mapper_error: 'Mapper error', pre_aborted: 'Already aborted', active_abort: 'Active abort',
};

function queueChanges(d: Decision, state: Desk['state']): Change[] {
  const from = '7.0.2';
  const releases = [...new Set(d.matrix.map(row => row.version))].filter(version => version !== from);
  return releases.map<Change>(to => {
    const candidates = d.matrix.filter(row => row.version === to);
    const tests = candidates.map(row => ({
      label: scenario[row.scenario] ?? row.scenario,
      before: d.matrix.some(r => r.version === from && r.scenario === row.scenario && r.classification === 'clean'),
      after: row.classification === 'clean',
    }));
    const failing = candidates.find(row => row.classification !== 'clean');
    const selected = d.candidate?.version === to;
    if (failing) return {
      name: 'p-map', from, to, tests, status: 'rejected',
      reason: `${scenario[failing.scenario] ?? failing.scenario} left ${failing.observed.join(' / ')} listeners in the two trials.`,
    };
    if (selected && state === 'verified') return {
      name: 'p-map', from, to, tests, status: 'accepted',
      reason: 'All four paths cleared the listener check in both trials and the sustained run.',
    };
    const pending = state === 'running';
    return { name: 'p-map', from, to, tests, status: pending ? 'pending' : 'held',
      reason: pending ? 'Awaiting the final queue verification.' : 'No completed verification for this pin.' };
  }).reverse();
}

export function syncView(desk: Desk, d: Decision) {
  desk.calls = d.calls + (desk.watch?.calls ?? 0);
  desk.changes = queueChanges(d, desk.state);
  const p = d.portfolio;
  if (!p) return;
  desk.plan = p.plan && {
    samples: p.plan.samples,
    queue: p.plan.queue.map(({ name, action, reason }) => ({ name, action, reason })),
  };
  for (const name of p.plan?.queue.map(row => row.name) ?? priorityQueue(p.signal)) {
    const job = p.reviews.find(item => item.trial.name === name);
    if (!job) {
      const [from, to] = name === 'ms' ? ['2.0.0', '2.1.3'] : ['3.0.0', '3.1.2'];
      const waiting = desk.state === 'running';
      desk.changes.push({ name, from, to, status: waiting ? 'pending' : 'held', tests: [],
        reason: waiting ? 'Scheduled for comparison during the queue workload.' : 'No completed comparison.' });
      continue;
    }
    const { from, to, cases } = job.trial;
    const accepted = job.status === 'accepted';
    const status = accepted && desk.state !== 'verified' ? (desk.state === 'running' ? 'pending' : 'held') : job.status;
    const failures = p.failures[name];
    const counts = `${failures.before} → ${failures.after} failures in ${p.samples} worker readings.`;
    const reason = accepted && status === 'held' ? 'Final verification incomplete.' : job.reason;
    desk.changes.push({ name, from, to, status, tests: cases, reason: `${reason} ${counts}` });
  }
}

// A reader refreshing the local HTML always sees a complete snapshot.
export function publishView(directory: string, desk: Desk) {
  function replace(name: string, content: string) {
    const path = join(directory, name);
    const temp = `${path}.${randomUUID()}.tmp`;
    writeFileSync(temp, content, { flag: 'wx', mode: 0o600 });
    renameSync(temp, path);
  }
  desk.at = new Date().toISOString();
  if (desk.state === 'verified') {
    const diff = desk.changes.filter(c => c.status === 'accepted').map(pinDiff).join('');
    if (diff) {
      replace('proposals.patch', diff);
      desk.patch = true;
    }
  }
  replace('dashboard.html', renderDesk(desk));
  replace('review.md', renderReview(desk));
}

// Produce reviewable one-line changes only for the three tracked example manifests.
function pinDiff(c: Change) {
  if ((c.name !== 'p-map' && c.name !== 'ms' && c.name !== 'bytes')
    || ![c.from, c.to].every(v => /^\d+\.\d+\.\d+$/u.test(v))) throw new Error('Unknown example edit');
  const path = 'examples/' + (c.name === 'p-map' ? 'queue' : c.name) + '/package.json';
  const raw = readFileSync(new URL(path, projectPaths().root), 'utf8');
  if (trackedExample(c.name, raw).dependencies[c.name] === c.to) return '';
  const lines = raw.trimEnd().split('\n');
  const index = lines.indexOf(`    "${c.name}": "${c.from}"`);
  if (index < 1 || index === lines.length - 1) throw new Error('The example manifest has changed');
  const body = lines.flatMap((line, i) => i === index
    ? ['-' + line, '+' + line.replace(c.from, c.to)] : [' ' + line]);
  return [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`,
    `@@ -1,${lines.length} +1,${lines.length} @@`, ...body, ''].join('\n');
}
