import { lstat, link, mkdtemp, realpath, rm } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { reviewWithAgents } from './discovery.ts';
import { parseInventory, reviewRepository } from './inventory.ts';
import { complete } from './tirion.ts';

async function acquireStage(root: string, destination: string) {
  const parent = dirname(destination);
  const inside = destination.startsWith(await realpath(root) + sep);
  if (inside || await realpath(parent) !== parent) throw new Error('Choose a path outside the project');
  try {
    await lstat(destination);
    throw new Error('Patch already exists');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  return mkdtemp(join(parent, '.ghostshift-review-'));
}

export async function assess(args: string[]) {
  let parsed;
  try {
    if (args.at(-1) !== '--tirion') throw new Error('Missing provider opt-in');
    parsed = parseInventory(args.slice(0, -1));
    if (!parsed.options.testScript) throw new Error('Missing regression script');
  } catch {
    console.error('Usage: npm run assess -- <root> [--workspace <dir>] --package <public-name> --test-script <name> [--patch <new-file>] --tirion');
    return 2;
  }
  const { root, options } = parsed;
  const destination = options.patch && resolve(options.patch);
  const stage = destination ? await acquireStage(root, destination) : undefined;
  let progress = 'preparing the local trials';
  try {
    const patch = stage && join(stage, 'proposal.patch');
    const report = await reviewRepository(root, { ...options, patch });
    progress = 'validating the selected pin';
    if (report.proposal && report.proposal.spec !== report.proposal.from) {
      console.error('A range would change the update policy. Use the inventory command to inspect the proposed exact pin locally.');
      return 1;
    }
    let requests = 0;
    const decision = await reviewWithAgents(report, async prompt => {
      progress = 'requesting the ' + ['Observer', 'Investigator', 'Verifier'][requests] + ' handoff';
      const { text, receipt } = await complete(prompt, process.cwd());
      if (receipt.requests !== 1) throw new Error('Expected one request per role');
      requests++;
      progress = 'validating handoff ' + requests;
      return text;
    });
    progress = 'exporting the verified patch';
    const verified = decision.status === 'verified';
    const exportPatch = !!(verified && patch && destination);
    // A same-filesystem link publishes the complete private file only if the name is free.
    if (verified && patch && destination) await link(patch, destination);
    const { trials, testHash, reason } = report;
    const selection = { workspace: options.workspace ?? '.', script: options.testScript, package: options.package };
    console.log(JSON.stringify({ ...decision, selection, requests, trials, testHash, testSummary: reason, exported: exportPatch }, null, 2));
    return verified ? 0 : 1;
  } catch {
    console.error('Review stopped while ' + progress + '. No automatic retry.');
    return 3;
  } finally {
    if (stage) await rm(stage, { recursive: true, force: true });
  }
}

if (import.meta.main) process.exitCode = await assess(process.argv.slice(2)).catch(() => {
  console.error('Review stopped. Check the repository, destination and Tirion connection before retrying.');
  return 3;
});
