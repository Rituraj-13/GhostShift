import type { SonarSignal } from './sonar-actions.ts';
import { packages, type TrialPackage } from './package-trials.ts';

function affects(file: string, queue: boolean) {
  const area = file.replace(/^(src|tests)\//u, '').replace(/(\.test)?\.ts$/u, '');
  if (['crew', 'maintenance', 'night', 'monitored', 'preflight', 'sonar-actions', 'routing'].includes(area)) return true;
  return queue
    ? ['sample', 'trial', 'worker', 'endurance', 'endurance-worker'].includes(area)
    : ['telemetry', 'package-trials', 'portfolio'].includes(area);
}

export function findingsFor(
  signal: SonarSignal,
  name: TrialPackage | 'p-map',
): string[] {
  const folder = `examples/${name === 'p-map' ? 'queue' : name}/`;
  return [...new Set(
    signal.items
      .filter(({ file }) =>
        file.startsWith(folder) ||
        affects(file, name === 'p-map') ||
        file === 'package.json' ||
        file === 'package-lock.json',
      )
      .map(({ rule }) => rule),
  )];
}

export function priorityQueue(signal: SonarSignal): TrialPackage[] {
  if (signal.action === 'hold') {
    throw new Error('All dependency reviews are closed while analysis is on hold.');
  }
  return packages
    .map((name, index) => ({
      name,
      index,
      count: findingsFor(signal, name).length,
    }))
    .sort((a, b) => b.count - a.count || a.index - b.index)
    .map(({ name }) => name);
}

export function reviewConstraint(
  signal: SonarSignal,
  name: TrialPackage | 'p-map',
): string {
  if (signal.action === 'hold') {
    return 'All dependency reviews are closed while analysis is on hold.';
  }
  const rules = findingsFor(signal, name);
  return rules.length > 0
    ? `Resolve the matching SonarQube findings before accepting this pin · ${rules.join(', ')}.`
    : '';
}
