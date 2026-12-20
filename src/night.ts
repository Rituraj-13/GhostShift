import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { mkdir, open } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from './cli.ts';
import { projectPaths } from './local.ts';
import { startMonitoredShift, type Decision } from './maintenance.ts';
import { preflight } from './preflight.ts';
import type { QualityReport } from './quality.ts';
import { privateDirectory } from './workflow.ts';

const roles = new Map([['observe', 'observer'], ['investigate', 'investigator'],
  ['authorize', 'verifier'], ['verify', 'verifier']]);

function validProvider(d: Decision, live: boolean) {
  if (!live) return d.mode === 'offline' && !d.calls && d.receipts.length === 0 && d.maxCalls === 0;
  return d.mode === 'local' && d.maxCalls === 6 && d.calls >= 4 && d.calls <= d.maxCalls
    && d.receipts.length === d.calls && [...roles.keys()].every(stage =>
      d.receipts.some(r => r.stage === stage && r.requests === 1));
}

// Only a fresh, single invocation can close a night log. Resume never opens it.
export function finishedNight(d: Decision, live: boolean, minutes: number) {
  const seconds = live ? 21_600 : 60;
  const timed = d.endurance;
  return validProvider(d, live) && d.status === 'verified' && d.trials === 32 && d.handoffs.length === 4
    && d.seconds === seconds && [...roles.values()].every((role, i) => d.handoffs[i].role === role)
    && d.events.length === 7 && minutes === seconds / 60 && timed?.seconds === seconds
    && timed.batches === seconds && timed.calls === seconds * 30 && timed.maxRetained === 0
    && timed.elapsedMs >= seconds * 1000 && Date.parse(timed.finishedAt) - Date.parse(timed.startedAt) >= seconds * 1000;
}

async function recordShift(live: boolean, quality: QualityReport) {
  const runId = randomUUID();
  const root = fileURLToPath(projectPaths().root);
  const directory = join(root, 'runs', runId);
  await privateDirectory(join(root, 'runs'), true);
  await mkdir(directory, { mode: 0o700 });
  const file = await open(join(directory, 'night.jsonl'), 'wx', 0o600);
  const mode = live ? 'live' : 'offline-rehearsal';
  function record(event: string, fields: object) {
    const line = JSON.stringify({ at: new Date().toISOString(), runId, mode, event, ...fields });
    writeFileSync(file.fd, line + '\n');
    console.log(line);
  }
  let minutes = 0;
  try {
    record('start', { pid: process.pid, node: process.version, revision: quality.main?.revision,
      gate: quality.gate?.status, analysisId: quality.gate?.analysisId, vortexOptional: true,
      vortexReady: quality.vortex.ready, maxCalls: live ? 6 : 0, seconds: live ? 21_600 : 60 });
    const decision = await startMonitoredShift(runId, live, launch, {
      stage: event => record('stage', { ...event, role: roles.get(event.stage) }),
      batch: point => {
        if (point.batches !== (minutes + 1) * 60) throw new Error('Missing progress interval');
        minutes++;
        record('endurance', { minute: minutes, ...point });
      },
    });
    const ok = finishedNight(decision, live, minutes);
    record(ok ? 'complete' : 'incomplete', { status: decision.status, reason: decision.reason,
      modelCalls: decision.calls, handoffs: decision.handoffs.length, minutes, endurance: decision.endurance });
    console.log(`runs/${runId}/night.jsonl · runs/${runId}/report.html`);
    return ok ? 0 : 1;
  } catch {
    record('incomplete', { minutes, reason: 'Execution interrupted or missing evidence' });
    return 3;
  } finally {
    try { await file.sync(); } finally { await file.close(); }
  }
}

export async function night(args: string[], check = preflight, run = recordShift) {
  const [action] = args;
  if (args.length !== 1 || !['check', 'rehearse', 'start'].includes(action)) {
    console.error('Choose npm run preflight, night:rehearse or night:start.');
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
  if (action === 'check') {
    console.log('Preflight passed. No shift started or model called.');
    return 0;
  }
  return run(action === 'start', quality);
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = await night(process.argv.slice(2)).catch(() => {
    console.error('Night Shift did not finish. Check the service logs and private run directory.');
    return 3;
  });
}
