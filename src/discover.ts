import { rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { privateReview, reportReview } from './review-storage.ts';
import { reviewWithAgents } from './discovery.ts';
import { parseInventory, reviewRepository } from './inventory.ts';
import { complete } from './tirion.ts';

export async function assess(args: string[]) {
  let parsed;
  try {
    if (args.at(-1) !== '--tirion') throw new Error('Missing provider opt-in');
    parsed = parseInventory(args.slice(0, -1));
    if (!parsed.options.testScript) throw new Error('Missing regression script');
  } catch {
    console.error('Usage: npm run assess -- <root> [--workspace <dir>] --package <public-name> --test-script <name> [--patch] --tirion');
    return 2;
  }
  const { root, options } = parsed;
  const folder = await privateReview('runs');
  const patch = parsed.exportPatch ? join(folder, 'pending.patch') : undefined;
  let progress = 'preparing the local trials';
  try {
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
    const exportPatch = verified && !!patch;
    if (verified && patch) await rename(patch, join(folder, 'proposal.patch'));
    const { trials, testHash, reason } = report;
    const selection = { workspace: options.workspace ?? '.', script: options.testScript, package: options.package };
    await reportReview(folder, { ...decision, selection, requests, trials, testHash, testSummary: reason, exported: exportPatch });
    console.log(decision.status, '·', requests, 'Tirion requests');
    if (exportPatch) console.log('The private review folder includes proposal.patch');
    return verified ? 0 : 1;
  } catch {
    console.error('Review stopped while ' + progress + '. No automatic retry.');
    return 3;
  } finally {
    if (patch) await rm(patch, { force: true });
  }
}

if (import.meta.main) process.exitCode = await assess(process.argv.slice(2)).catch(() => {
  console.error('Review stopped. Check the repository, destination and Tirion connection before retrying.');
  return 3;
});
