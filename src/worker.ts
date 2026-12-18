import { runTrial } from './trial.ts';
import { scenarios, versions } from './model.ts';
import type { Scenario, Version } from './model.ts';

const [version, scenario, trial] = process.argv.slice(2);
if (process.argv.length !== 5 || !versions.includes(version as Version)
  || !scenarios.includes(scenario as Scenario) || !['1', '2'].includes(trial ?? '')) {
  console.error('Invalid internal trial arguments');
  process.exitCode = 2;
} else {
  // Keep a deadline alive even if work stalls on a promise with no active handles.
  const deadline = setTimeout(() => {
    console.error('Trial deadline exceeded');
    process.exit(3);
  }, 15000);
  try {
    const result = await runTrial(version as Version, scenario as Scenario, Number(trial));
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(error);
    process.exitCode = 3;
  } finally {
    clearTimeout(deadline);
  }
}
