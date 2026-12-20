import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readCloudGate, type CloudGate } from './cloud-gate.ts';
import { projectPaths } from './local.ts';
import { isRecord } from './model.ts';
import { vortex } from './tirion.ts';

const root = fileURLToPath(projectPaths().root);
const repository = 'Rituraj-13/GhostShift';

export interface QualityOptions {
  project?: string;
  region?: string;
  requireVortex?: boolean;
  request?: typeof fetch;
  checkBinding?: typeof vortex;
  checkCheckout?: (tree: string) => boolean;
}

export interface QualityReport {
  ok: boolean;
  repository: string;
  project: string;
  region: 'eu' | 'us';
  main: Awaited<ReturnType<typeof publicMain>> | null;
  matches: boolean;
  gate: CloudGate | null;
  vortex: Awaited<ReturnType<typeof vortex>> & { required: boolean };
}

class QualityUsageError extends Error {}

function gitId(value: unknown) {
  const id = typeof value === 'string' && /^[a-f0-9]{40}$/u.exec(value)?.[0];
  if (!id) throw new Error('Invalid GitHub commit');
  return id;
}

export async function publicMain(request: typeof fetch = fetch) {
  const response = await request(`https://api.github.com/repos/${repository}/commits/main`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'GhostShift' },
    redirect: 'error', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok || response.redirected) throw new Error('GitHub main is unavailable');
  const body: unknown = await response.json();
  if (!isRecord(body) || !isRecord(body.commit) || !isRecord(body.commit.tree)) throw new Error('Invalid GitHub commit');
  return { revision: gitId(body.sha), tree: gitId(body.commit.tree.sha) };
}

function checkoutMatches(tree: string) {
  const git = (...args: string[]) => execFileSync('/usr/bin/git', args, {
    cwd: root, env: { PATH: '/usr/bin:/bin', LANG: 'C', GIT_OPTIONAL_LOCKS: '0' },
    encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
  return git('rev-parse', 'HEAD^{tree}') === tree &&
    git('status', '--porcelain', '--untracked-files=normal', '--ignore-submodules=none') === '';
}

async function bindingStatus(checkBinding: typeof vortex, project: string) {
  try {
    const binding = await checkBinding(root, project);
    if (binding.ready === true && binding.project === project) return { ready: true, project, reason: 'Vortex is ready' };
    const reason = binding.ready ? 'Vortex project mismatch' : [
      'Vortex environment is incomplete or invalid', 'Vortex project mismatch', 'Vortex is disabled',
      'Vortex is not configured', 'Vortex is not ready',
    ].find(message => message === binding.reason) ?? 'Vortex status unavailable';
    return { ready: false, project: null, reason };
  } catch {
    return { ready: false, project: null, reason: 'Vortex status unavailable' };
  }
}

export async function assessQuality({
  project = process.env.SONAR_PROJECT_KEY ?? 'Rituraj-13_GhostShift',
  region = process.env.SONAR_REGION ?? 'eu',
  requireVortex = false, request = fetch, checkBinding = vortex, checkCheckout = checkoutMatches,
}: QualityOptions = {}): Promise<QualityReport> {
  if ((region !== 'us' && region !== 'eu') || typeof project !== 'string' || !/^[A-Za-z0-9_.:-]{1,256}$/u.test(project)) {
    throw new QualityUsageError('Check SONAR_PROJECT_KEY and SONAR_REGION (eu or us).');
  }
  const [connection, main] = await Promise.all([
    bindingStatus(checkBinding, project), publicMain(request).catch(() => null),
  ]);
  const gate = main ? await readCloudGate(project, main.revision, region, request) : null;
  let matches: boolean;
  try {
    matches = main !== null && checkCheckout(main.tree) === true;
  } catch {
    matches = false;
  }
  const ok = matches && gate?.ok === true && (!requireVortex || connection.ready);
  return { ok, repository, project, region, main, matches, gate, vortex: { required: requireVortex, ...connection } };
}

function usage(message: string) {
  console.error(`Usage: npm run quality -- [--json] [--require-vortex]. ${message}`);
  return 2;
}

export async function quality(args: string[], {
  write = (text: string) => { process.stdout.write(text); },
  ...options
}: Omit<QualityOptions, 'requireVortex'> & { write?: (text: string) => void } = {}) {
  if (new Set(args).size !== args.length || args.some(arg => arg !== '--json' && arg !== '--require-vortex')) {
    return usage('Unknown or duplicate option.');
  }
  let report: QualityReport;
  try {
    report = await assessQuality({ ...options, requireVortex: args.includes('--require-vortex') });
  } catch (error) {
    if (!(error instanceof QualityUsageError)) throw error;
    return usage(error.message);
  }
  const { ok, project, main, matches, gate, vortex: connection } = report;
  const output = args.includes('--json') ? JSON.stringify(report) : [
    `GitHub · ${repository} main · ${main?.revision ?? 'unavailable'}`,
    `Checkout · ${matches ? 'matches public main' : 'could not verify a clean match'}`,
    `SonarQube Cloud · ${gate?.status ?? 'UNKNOWN'} · ${gate?.reason ?? 'No public revision to check'}`,
    `Tirion Vortex (${connection.required ? 'required' : 'optional'}) · ${connection.reason} · expected project ${project}`,
    `Integration checks · ${ok ? 'passed' : 'incomplete'}`,
  ].join('\n');
  write(`${output}\n`);
  return ok ? 0 : 1;
}

if (fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = await quality(process.argv.slice(2));
