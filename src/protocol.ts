import { isRecord, trialIssues } from './model.ts';
import type { Trial, Version, Scenario } from './model.ts';

export interface TrialIdentity {
  version: Version;
  scenario: Scenario;
  trial: number;
}

// Invalid documents become explicit incomplete evidence, never trusted trial data.
// Retain all readable functional failures independently of validation errors.
export function parseWorkerResult(text: string, identity: TrialIdentity): Trial {
  let value: unknown;
  const errors: string[] = [];
  try {
    value = JSON.parse(text);
  } catch (error) {
    errors.push(`Invalid worker JSON. ${String(error)}`);
  }
  errors.push(...trialIssues(value));
  if (isRecord(value) && (value.version !== identity.version
    || value.scenario !== identity.scenario || value.trial !== identity.trial)) {
    errors.push('Worker identity mismatch');
  }
  if (errors.length === 0) return value as Trial;

  const functionalFailures = isRecord(value) && Array.isArray(value.functionalFailures)
    ? value.functionalFailures.filter((failure): failure is string => typeof failure === 'string')
    : [];
  return {
    ...identity,
    node: process.version,
    calls: 0,
    samples: [],
    inspectedSignals: 0,
    retainedSignals: 0,
    missingSignals: 0,
    unstableSignals: 0,
    functionalFailures,
    controls: { caller: false, noSignal: false },
    evidenceErrors: errors,
  };
}
