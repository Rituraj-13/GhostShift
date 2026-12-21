import type { Decision, NightMode } from './maintenance.ts';
import { portfolioComplete } from './portfolio.ts';

export const roles = new Map([['observe', 'observer'], ['investigate', 'investigator'],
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
