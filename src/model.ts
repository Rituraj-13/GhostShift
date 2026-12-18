export const versions = ['702', '703', '705', '706'] as const;
export const scenarios = ['success', 'mapper_error', 'pre_aborted', 'active_abort'] as const;
export type Version = typeof versions[number];
export type Scenario = typeof scenarios[number];
export const checkpoints = [1, 10, 100, 500, 1000];

export interface Sample {
  calls: number;
  added: number;
  missing: number;
  stable: boolean;
}

export interface Trial {
  version: Version;
  scenario: Scenario;
  trial: number;
  node: string;
  calls: number;
  samples: Sample[];
  inspectedSignals: number;
  retainedSignals: number;
  missingSignals: number;
  unstableSignals: number;
  functionalFailures: string[];
  controls: { caller: boolean; noSignal: boolean };
  evidenceErrors?: string[];
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function count(value: unknown, maximum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= maximum;
}

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string');
}

// Validate untrusted worker documents before reading nested fields or doing arithmetic.
export function trialIssues(value: unknown): string[] {
  if (!isRecord(value)) return ['Trial must be an object'];
  const issues: string[] = [];
  if (!versions.includes(value.version as Version)) issues.push('Invalid release ID');
  if (!scenarios.includes(value.scenario as Scenario)) issues.push('Invalid scenario ID');
  if (value.trial !== 1 && value.trial !== 2) issues.push('Invalid trial ID');
  if (value.node !== process.version) issues.push('Runtime mismatch');
  if (value.calls !== 1000) issues.push('Incomplete or invalid call count');
  if (!strings(value.functionalFailures)) issues.push('Invalid functional failures');
  if (value.evidenceErrors !== undefined && !strings(value.evidenceErrors)) issues.push('Invalid evidence errors');
  if (!isRecord(value.controls) || typeof value.controls.caller !== 'boolean'
    || typeof value.controls.noSignal !== 'boolean') issues.push('Invalid control flags');

  const fresh = value.scenario === 'active_abort';
  const inspected = fresh ? 1000 : checkpoints.length;
  if (value.inspectedSignals !== inspected) issues.push('Incomplete signal inspection count');
  for (const key of ['retainedSignals', 'missingSignals', 'unstableSignals'] as const) {
    if (!count(value[key], inspected)) issues.push(`Invalid ${key}`);
  }
  if (!Array.isArray(value.samples) || value.samples.length !== checkpoints.length) {
    issues.push('Incomplete samples');
    return issues;
  }
  const samples: Sample[] = [];
  for (const [index, sample] of value.samples.entries()) {
    if (!isRecord(sample) || sample.calls !== checkpoints[index]
      || !count(sample.added, fresh ? 1 : checkpoints[index]!)
      || !count(sample.missing, 1000) || typeof sample.stable !== 'boolean') {
      issues.push(`Invalid sample ${index + 1}`);
    } else {
      samples.push(sample as unknown as Sample);
    }
  }
  if (samples.length !== checkpoints.length) return issues;

  const retained = samples.filter(sample => sample.added > 0).length;
  const missing = samples.filter(sample => sample.missing > 0).length;
  const unstable = samples.filter(sample => !sample.stable).length;
  for (const [key, observed] of [
    ['retainedSignals', retained], ['missingSignals', missing], ['unstableSignals', unstable],
  ] as const) {
    const total = value[key];
    if (typeof total === 'number' && (fresh
      ? total < observed || total > 1000 - checkpoints.length + observed
      : total !== observed)) issues.push(`Contradictory ${key}`);
  }
  return issues;
}

export function valid(value: unknown): value is Trial {
  if (trialIssues(value).length > 0) return false;
  const trial = value as Trial;
  return trial.samples.every(sample => sample.missing === 0 && sample.stable === true)
    && trial.missingSignals === 0 && trial.unstableSignals === 0
    && trial.functionalFailures.length === 0 && trial.controls.caller === true
    && trial.controls.noSignal === true && (trial.evidenceErrors?.length ?? 0) === 0;
}

export function classify(value: unknown): string {
  if (!Array.isArray(value) || value.length !== 2 || !value.every(valid)) return 'inconclusive';
  const trials = value as Trial[];
  const [first, second] = trials as [Trial, Trial];
  if (first.trial === second.trial || first.version !== second.version
    || first.scenario !== second.scenario) return 'inconclusive';

  const growing = (trial: Trial) => {
    let distinct = 1;
    for (let index = 1; index < trial.samples.length; index++) {
      const previous = trial.samples[index - 1]!.added;
      const current = trial.samples[index]!.added;
      if (current < previous) return false;
      if (current > previous) distinct++;
    }
    return distinct >= 3;
  };
  if (first.scenario !== 'active_abort') {
    if (trials.every(growing)) return 'growth';
    if (trials.some(growing)) return 'inconclusive';
  }
  const repeatedRetention = (trial: Trial) => trial.retainedSignals > 1;
  if (trials.every(repeatedRetention)) return 'cleanup_defect';
  if (trials.every(trial => trial.samples.every(sample => sample.added === 0)
    && trial.retainedSignals === 0)) return 'clean';
  return 'inconclusive';
}

// Expectations are consulted only after evidence classification.
export const expected: Record<Version, number[]> = {
  '702': [1000, 1000, 1000, 1],
  '703': [0, 0, 1000, 0],
  '705': [0, 0, 1000, 0],
  '706': [0, 0, 0, 0],
};
