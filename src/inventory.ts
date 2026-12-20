import { parseArgs } from 'node:util';
import { join } from 'node:path';
import { privateReview, reportReview, selectedFolder } from './review-storage.ts';
import { isRecord } from './model.ts';
import { retryRead } from './recovery.ts';
import { scanRepository, stable, type Project } from './repo-scan.ts';
import { trialUpdates, type Installer, type Trial } from './repo-trials.ts';

export interface RepositoryOptions {
  workspace?: string;
  package?: string;
  testScript?: string;
  patch?: string;
}

export interface RepositoryReview {
  projects: Project[];
  lockfileVersion: number | null;
  verdict: 'inventory' | 'planned' | 'blocked' | 'review';
  reason: string;
  candidates: string[];
  trials: Trial[];
  testHash?: string;
  proposal?: { workspace: string; package: string; section: string; spec: string; from: string; to: string; testScript: string };
}

function compare(a: string, b: string) {
  const [x, y, z] = a.split('.').map(Number);
  const [i, j, k] = b.split('.').map(Number);
  return x - i || y - j || z - k;
}

async function releases(name: string, request: typeof fetch) {
  const response = await request('https://registry.npmjs.org/' + encodeURIComponent(name), {
    signal: AbortSignal.timeout(15000), redirect: 'error', credentials: 'omit',
    headers: { Accept: 'application/vnd.npm.install-v1+json' },
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {});
    throw Object.assign(new Error('Registry unavailable'), { status: response.status });
  }
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 16 * 1024 * 1024) throw new Error('Registry limit exceeded');
    parts.push(Buffer.from(chunk));
  }
  const data: unknown = JSON.parse(Buffer.concat(parts).toString());
  if (!isRecord(data) || data.name !== name || !isRecord(data.versions)) throw new Error('Invalid registry evidence');
  return Object.entries(data.versions).filter(([v, info]) =>
    stable.test(v) && isRecord(info) && !info.deprecated && (!info.version || info.version === v)).map(([v]) => v);
}

function compatibleLock(spec: string, from: string) {
  const base = spec.replace(/^[~^]/u, '');
  if (!stable.test(base) || !stable.test(from) || compare(base, from) > 0) return false;
  if (base === from) return true;
  if (spec === base) return false;
  const [major, minor] = base.split('.');
  if (spec.startsWith('~')) return from.startsWith(major + '.' + minor + '.');
  if (major === '0') return minor !== '0' && from.startsWith('0.' + minor + '.');
  return from.startsWith(major + '.');
}

function prioritize(versions: string[], from: string, spec: string) {
  if (spec.startsWith('^0.0.')) return [];
  const [major, minor] = from.split('.');
  const patches: string[] = [];
  const minors: string[] = [];
  for (const version of versions) {
    const [nextMajor, nextMinor] = version.split('.');
    if (nextMajor !== major || compare(version, from) <= 0) continue;
    if (minor === nextMinor) patches.push(version);
    else if (major !== '0' && !spec.startsWith('~')) minors.push(version);
  }
  patches.sort(compare).reverse();
  minors.sort(compare).reverse();
  return patches.length && minors.length ? [patches[0], minors[0]] : [...patches, ...minors].slice(0, 2);
}

export async function reviewRepository(directory: string, options: RepositoryOptions = {},
  services: { request?: typeof fetch; install?: Installer } = {}): Promise<RepositoryReview> {
  const { root, projects, lockfileVersion } = await scanRepository(directory);
  const result: RepositoryReview = {
    projects, lockfileVersion, candidates: [], trials: [], verdict: 'inventory',
    reason: 'Local manifests only. No registry request or script execution.',
  };
  const block = (reason: string): RepositoryReview => ({ ...result, verdict: 'blocked', reason });
  const { package: name, workspace = '.', testScript, patch } = options;
  const project = projects.find(p => p.path === workspace);
  if (!project) return block('Select a discovered workspace.');
  if (!name) return testScript || patch ? block('Select a public dependency first.') : result;
  const matches = project.dependencies.filter(d => d.name === name);
  if (matches.length !== 1 || matches[0].section === 'peerDependencies') {
    return block('Select one unambiguous, directly installed dependency.');
  }
  const dep = matches[0];
  if (dep.nonPublic) return block('Selected dependency is linked locally or resolved outside public npm.');
  const from = dep.locked ?? dep.spec;
  if (!compatibleLock(dep.spec, from)) {
    return block('Need an exact stable pin or a locked caret or tilde range.');
  }
  if (patch && !testScript) return block('A patch requires an explicit test script.');
  if (testScript && (!dep.locked || !project.scripts.includes(testScript))) {
    return block('Need a declared test script and a locked version in a v2 or v3 package-lock.json.');
  }
  try {
    result.candidates = prioritize(await retryRead(() => releases(name, services.request ?? fetch)), from, dep.spec);
  } catch {
    return block('Public npm release evidence unavailable.');
  }
  if (!result.candidates.length) return block('No newer stable release within the supported range.');
  if (!testScript) return { ...result, verdict: 'planned', reason: 'Latest patch first, then a compatible fallback. Untested.' };

  await trialUpdates(root, project, dep, testScript, result, patch, services.install);
  return result;
}

export function parseInventory(args: string[]) {
  const { positionals, values, tokens } = parseArgs({ args, allowPositionals: true, tokens: true, options: {
    package: { type: 'string' }, workspace: { type: 'string' },
    'test-script': { type: 'string' }, patch: { type: 'boolean' },
  } });
  const flags = tokens.filter(token => token.kind === 'option');
  if (flags.length !== Object.keys(values).length || positionals.length !== 1 || !positionals[0] || Object.values(values).some(value => !value) ||
      (values['test-script'] && !values.package) || (values.patch && !values['test-script'])) {
    throw new Error('Invalid inventory arguments');
  }
  return { root: selectedFolder(positionals[0]), exportPatch: values.patch === true, options: {
    package: values.package, workspace: values.workspace, testScript: values['test-script'],
  } };
}

async function main(args: string[]) {
  let parsed;
  try {
    parsed = parseInventory(args);
  } catch {
    console.error('Usage: node src/inventory.ts <relative-directory> [--workspace <dir>] [--package <public-name> [--test-script <name> [--patch]]]');
    return 2;
  }
  try {
    const folder = await privateReview('runs');
    const patch = parsed.exportPatch ? join(folder, 'proposal.patch') : undefined;
    const report = await reviewRepository(parsed.root, { ...parsed.options, patch });
    await reportReview(folder, report);
    console.log(`${report.projects.length} projects · ${report.candidates.length} candidates · ${report.trials.length} trials · ${report.verdict}`);
    if (patch && report.proposal) console.log('The private review folder includes proposal.patch');
    return report.verdict === 'blocked' ? 1 : 0;
  } catch {
    console.error('Could not safely read the repository, run tests or write a new patch outside the repository.');
    return 3;
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
