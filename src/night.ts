import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { mkdir, open } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { launch } from './cli.ts';
import { projectPaths } from './local.ts';
import { startMonitoredShift, type Decision, type Monitor, type NightMode } from './maintenance.ts';
import { preflight } from './preflight.ts';
import { assessQuality } from './quality.ts';
import { readSonarSignal, validSignal, type SonarSignal } from './sonar-actions.ts';
import { priorityQueue, reviewConstraint } from './routing.ts';
import { portfolioComplete } from './portfolio.ts';
import { privateDirectory, validRunId } from './workflow.ts';
import { createView, publishView, syncView } from './view.ts';
import type { Desk } from './desk.ts';
import { scheduledWatch, showJob } from './scheduled-watch.ts';
import { readWatch } from './watch.ts';
import { loadWatchlist } from './watch-storage.ts';
import { writeBrief } from './brief.ts';

const roles = new Map([['observe', 'observer'], ['investigate', 'investigator'],
  ['authorize', 'verifier'], ['verify', 'verifier']]);

function validProvider(d: Decision, model: boolean) {
  if (!model) return d.mode === 'offline' && d.calls === 0 && d.receipts.length === 0 && d.maxCalls === 0;
  const stages = [...roles.keys(), 'ms', 'bytes'];
  return d.mode === 'local' && d.maxCalls === 6 && d.calls === stages.length
    && d.receipts.length === d.calls && stages.every(stage =>
      d.receipts.some(r => r.stage === stage && r.requests === 1));
}

// Only a fresh, single invocation can close a live log. Recovery has its own record.
export function finishedNight(d: Decision, mode: NightMode, minutes: number) {
  const seconds = mode === 'live' ? 21_600 : 60;
  const timed = d.endurance;
  return validProvider(d, mode !== 'offline-rehearsal') && d.status === 'verified'
    && d.trials === 32 && d.handoffs.length === 4 && d.seconds === seconds
    && d.portfolio?.samples === seconds && portfolioComplete(d.portfolio)
    && [...roles.values()].every((role, i) => d.handoffs[i].role === role)
    && d.events.length === 7 && minutes === seconds / 60 && timed?.seconds === seconds
    && timed.batches === seconds && timed.calls === seconds * 30 && timed.maxRetained === 0
    && timed.elapsedMs >= seconds * 1000 && Date.parse(timed.finishedAt) - Date.parse(timed.startedAt) >= seconds * 1000;
}

async function refresh(signal: SonarSignal) {
  const quality = await assessQuality({ project: 'Rituraj-13_GhostShift', region: 'eu' });
  const updated = await readSonarSignal(quality);
  if (!isDeepStrictEqual(signal, updated)) throw new Error('SonarQube evidence changed during the shift');
}

type RecordEvent = (event: string, fields: object) => void;
function watch(desk: Desk, signal: SonarSignal, directory: string, record: RecordEvent): Monitor {
  const show = (d: Decision) => {
    syncView(desk, d);
    publishView(directory, desk);
  };
  return {
    signal, refresh: () => refresh(signal),
    milestone: desk.mode === 'offline-rehearsal' ? undefined : async (slot, d, abort) => {
      await scheduledWatch(slot, d, abort, desk, directory, record);
      show(d);
    },
    restore(d) {
      desk.restored = d.events.length;
      if (d.endurance) {
        desk.completed = d.endurance.batches;
        desk.peakRssBytes = d.endurance.peakRssBytes;
        desk.history.push({ at: d.endurance.finishedAt, calls: d.endurance.calls, peakRssBytes: d.endurance.peakRssBytes });
      }
      desk.events = d.events.map(e => ({ ...e, role: roles.get(e.stage) }));
      record('restore', { stages: desk.restored, packageReviews: d.portfolio?.reviews.length });
      desk.note = 'Restored completed work. A restarted worker begins a fresh interval.';
      show(d);
    },
    stage(event, d) {
      const stage = event.stage;
      let role = roles.get(stage);
      if (stage.startsWith('compare ')) role = 'investigator';
      const row = { ...event, role };
      desk.events.push(row);
      record('stage', row);
      desk.note = event.outcome;
      show(d);
    },
    batch(point, d) {
      const { batches, calls, finishedAt, peakRssBytes } = point;
      if (batches !== desk.completed + 1) throw new Error('Missing worker batch');
      desk.completed = batches;
      desk.peakRssBytes = peakRssBytes;
      desk.retained = point.maxRetained;
      if (batches % 60 === 0) {
        record('endurance', { minute: batches / 60, ...point, telemetryFailures: d.portfolio?.failures });
      }
      if (batches === 1 || desk.seconds === 60 || batches % 60 === 0) {
        desk.history.push({ at: finishedAt, calls, peakRssBytes });
      }
      if (batches === 1 || batches % (desk.seconds === 60 ? 1 : 10) === 0) {
        desk.note = 'Checking queue cleanup, signed job offsets and memory display on the same worker readings.';
        show(d);
      }
    },
  };
}

async function recordShift(mode: NightMode, signal: SonarSignal, resume?: string) {
  if (mode !== 'offline-rehearsal') await loadWatchlist(fileURLToPath(projectPaths().root));
  if (mode === 'live') {
    const gate = await (await import('./candidate.ts')).candidate(['check-public', '1']);
    if (gate.status !== 'pass' || gate.base !== signal.revision) {
      console.error('No shift started. Draft #1 must pass on current main.', gate.reason);
      return 1;
    }
  }
  const runId = resume ?? randomUUID();
  const directory = join(fileURLToPath(projectPaths().root), 'runs', runId);
  await privateDirectory(join(directory, '..'), true);
  if (!resume) await mkdir(directory, { mode: 0o700 });
  await privateDirectory(directory, false);
  const log = resume ? `recovery-${randomUUID()}.jsonl` : 'night.jsonl';
  const file = await open(join(directory, log), 'wx', 0o600);
  const desk = createView(runId, mode, signal);
  if (resume) desk.recoveryLog = log;
  function record(event: string, fields: object) {
    const line = JSON.stringify({ at: new Date().toISOString(), runId, mode, event, ...fields });
    writeFileSync(file.fd, line + '\n');
    console.log(line);
  }
  let closed = false;
  try {
    record('start', { pid: process.pid, node: process.version, revision: signal.revision, gate: 'OK',
      analysisId: signal.analysisId, findings: signal.total, action: signal.action, initialOrder: priorityQueue(signal),
      maxCalls: desk.maxCalls, seconds: desk.seconds });
    console.log(`runs/${runId}/dashboard.html`);
    if (!resume) publishView(directory, desk);
    const d = await startMonitoredShift(runId, mode, launch, watch(desk, signal, directory, record), !!resume);
    const minutes = desk.completed / 60;
    const offline = mode === 'offline-rehearsal';
    const job = offline ? undefined : await readWatch(directory, runId, signal.revision);
    if (job) showJob(desk, job);
    const ok = finishedNight(d, mode, minutes) && (offline || !!job && (job.status === 'hold' || !!job.repeat?.confirmed));
    desk.state = ok ? 'verified' : d.status === 'blocked' ? 'blocked' : 'interrupted';
    const last = d.handoffs.at(-1);
    const explanation = last && ['stop', 'hold'].includes(last.action) ? last.justification : d.reason;
    desk.note = ok ? 'Local results only. Review the proposed edits and candidate checks before merging.' : explanation;
    syncView(desk, d);
    publishView(directory, desk);
    record(ok ? 'complete' : 'incomplete', { status: d.status, reason: d.reason,
      modelCalls: desk.calls, coreCalls: d.calls, repositoryCalls: job?.calls ?? 0,
      handoffs: d.handoffs.length + (d.portfolio?.reviews.length ?? 0) + (job?.handoffs.length ?? 0), minutes,
      changes: desk.changes.map(({ name, from, to, status }) => ({ name, from, to, status })), endurance: d.endurance });
    closed = true;
    await file.sync();
    const brief = await writeBrief(directory, desk, d, job);
    publishView(directory, desk);
    console.log(`runs/${runId}/${log} · runs/${runId}/dashboard.html · runs/${runId}/handover.html`);
    if (brief.proof) console.log(desk.note);
    return ok && brief.proof?.status !== 'hold' ? 0 : 1;
  } catch {
    if (closed) {
      console.error('The run log is preserved. Handover generation failed.');
      return 3;
    }
    desk.state = 'interrupted';
    desk.note = 'Execution stopped before final verification. Preserve the log and inspect the last completed stage.';
    record('incomplete', { batches: desk.completed, reason: desk.note });
    if (!resume || desk.restored) publishView(directory, desk);
    return 3;
  } finally {
    try { await file.sync(); } finally { await file.close(); }
  }
}

export async function night(args: string[], check = preflight, run = recordShift, read = readSonarSignal) {
  const [action, id] = args;
  const normal = args.length === 1 && ['check', 'rehearse', 'diagnose', 'start'].includes(action);
  if (!normal && !(['recover', 'resume-diagnostic'].includes(action) && args.length === 2 && validRunId(id))) {
    console.error('Choose npm run preflight, night:rehearse, night:recover, night:diagnose or night:start.');
    return 2;
  }
  const { ok, checks, quality } = await check();
  for (const item of checks) console.log(`${item.ok ? 'PASS' : 'FAIL'} · ${item.name} · ${item.detail}`);
  console.log(`Optional Vortex · ${quality?.vortex.reason ?? 'Unavailable'}`);
  if (!ok || !quality?.ok || !quality.matches || !quality.main || !quality.gate?.ok
    || !quality.gate.analysisId || quality.gate.revision !== quality.main.revision) {
    console.error('Preflight failed. No shift started.');
    return 1;
  }
  const signal = await read(quality).catch(() => null);
  if (!validSignal(signal) || signal.revision !== quality.main.revision || signal.analysisId !== quality.gate.analysisId) {
    console.error('Missing or stale SonarQube findings. No shift started.');
    return 1;
  }
  console.log(`SonarQube · ${signal.total} open · ${signal.action} · ${signal.reason}`);
  const stop = reviewConstraint(signal, 'p-map');
  if (stop) { console.error(stop); return 1; }
  if (action === 'check') {
    console.log('Preflight passed. No shift started or model called.');
    return 0;
  }
  const mode = action === 'start' ? 'live' : ['diagnose', 'resume-diagnostic'].includes(action) ? 'live-diagnostic' : 'offline-rehearsal';
  return run(mode, signal, id);
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = await night(process.argv.slice(2)).catch(() => {
    console.error('Night Shift did not finish. Check the service logs and private run directory.');
    return 3;
  });
}
