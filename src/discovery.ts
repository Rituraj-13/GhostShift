import { randomUUID } from 'node:crypto';
import { invokeAgent, type Context, type Handoff } from './crew.ts';
import { publicPackage } from './discovery-policy.ts';

// Deliberately omit paths, script strings, package scripts, install logs and other dependencies.
export interface ReviewEvidence {
  verdict: string;
  testHash?: string;
  proposal?: { package: string; to: string };
  trials: { version: string; phase: string; outcome: string }[];
}

const version = /^\d{1,9}\.\d{1,9}\.\d{1,9}$/u;
function measuredTrial(t: ReviewEvidence['trials'][number]) {
  return version.test(t.version) && ['baseline', 'candidate'].includes(t.phase)
    && ['passed', 'failed', 'inconclusive'].includes(t.outcome);
}

function projection({ verdict, testHash, proposal, trials }: ReviewEvidence) {
  if (verdict !== 'review' || !testHash || !/^[a-f0-9]{64}$/u.test(testHash)
    || !publicPackage(proposal?.package) || trials.length < 2 || trials.length > 3
    || !trials.every(measuredTrial)) return;
  const [baseline, ...candidates] = trials.map(({ version, phase, outcome }) => ({ version, phase, outcome }));
  const last = candidates.at(-1)!;
  if (baseline.phase !== 'baseline' || baseline.outcome !== 'passed'
    || candidates.some(t => t.phase !== 'candidate' || t.version === baseline.version)
    || last.version !== proposal.to || last.outcome !== 'passed') return;
  return { name: proposal.package, from: baseline.version, to: last.version, baseline, candidates, testHash };
}

export async function reviewWithAgents(report: ReviewEvidence, complete: (prompt: string) => Promise<string>,
  runId: string = randomUUID()) {
  const handoffs: Handoff[] = [];
  const hold = { status: 'hold' as const, handoffs };
  const data = projection(report);
  if (!data) return hold;
  const { name, from, to, baseline, candidates, testHash } = data;
  const scope = 'Compare stable npm updates for freshness under a declared test. All trials use separate copies of one snapshot and the same script. Success means exit 0. No Cloud assessment or merge authority.';
  const evidence = { stage: 'baseline', name, baseline, allowedCandidate: to, testHash, scope };
  const context: Context = {
    workflow: 'repository', findingId: 'package-review', runId, revision: testHash,
    evidenceIds: ['snapshot', 'baseline'], evidence: JSON.stringify(evidence),
  };
  const observation = await invokeAgent('observer', context, complete, 'tirion', 1);
  handoffs.push(observation);
  if (observation.action !== 'investigate') return hold;
  const comparison = { ...evidence, candidates, observer: observation.action };
  const challenge = await invokeAgent('investigator', {
    ...context, pin: { name, from, choices: [to] }, evidenceIds: [...context.evidenceIds, 'comparison'],
    evidence: JSON.stringify(comparison),
  }, complete, 'tirion', 1);
  handoffs.push(challenge);
  if (!challenge.edit || challenge.action !== 'challenge') return hold;
  const verdict = await invokeAgent('verifier', {
    ...context, evidenceIds: [...context.evidenceIds, 'comparison', 'proposal'],
    evidence: JSON.stringify({ ...comparison, stage: 'candidate', proposal: challenge.edit }),
  }, complete, 'tirion', 1);
  handoffs.push(verdict);
  return verdict.action === 'verified' ? { status: 'verified' as const, handoffs } : hold;
}
