import { readdirSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { privateDirectory } from './workflow.ts';
import { privateRuns, projectPaths } from './local.ts';

// The operator chooses the top-level folder by changing directory. Resolve
// descendants by matching real directory entries, never following symlinks.
export function selectedFolder(relative: string) {
  if (!relative || isAbsolute(relative)) throw new Error('Select a relative path');
  let folder = process.cwd();
  for (const part of relative.split(sep)) {
    if (!part || part === '.') continue;
    if (part === '..' || part.startsWith('.')) throw new Error('Unsupported directory');
    const entry = readdirSync(folder, { withFileTypes: true }).find(e => e.isDirectory() && e.name === part);
    if (!entry) throw new Error('Unknown directory');
    folder = join(folder, entry.name);
  }
  return folder;
}

export async function privateReview(area: 'runs' | '.ghostshift') {
  const root = join(fileURLToPath(projectPaths().root), area === 'runs' ? privateRuns : area);
  await privateDirectory(root, true);
  return mkdtemp(join(root, 'review-'));
}

export async function reportReview(folder: string, result: object) {
  await writeFile(join(folder, 'review.json'), JSON.stringify(result, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  console.log('Private results in GhostShift · ' + privateRuns + '/' + basename(folder) + '/review.json');
}
