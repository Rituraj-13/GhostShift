import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readCloudGate } from './cloud-gate.ts';
import { projectPaths } from './local.ts';
import { isRecord } from './model.ts';
import { vortex } from './tirion.ts';

const root = fileURLToPath(projectPaths().root);
const repository = 'Rituraj-13/GhostShift';
const gitId = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9]{40}$/.test(id);

export async function publicMain(request: typeof fetch = fetch) {
  const response = await request(`https://api.github.com/repos/${repository}/commits/main`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'GhostShift' },
    redirect: 'error', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok || response.redirected) throw new Error('GitHub main is unavailable');
  const body: unknown = await response.json();
  if (!isRecord(body) || !gitId(body.sha) || !isRecord(body.commit)
    || !isRecord(body.commit.tree) || !gitId(body.commit.tree.sha)) throw new Error('Invalid GitHub commit');
  return { revision: body.sha, tree: body.commit.tree.sha };
}

function checkoutMatches(tree: string) {
  const git = (...args: string[]) => execFileSync('git', args, {
    cwd: root, env: { PATH: process.env.PATH, LANG: 'C', GIT_OPTIONAL_LOCKS: '0' },
    encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
  try {
    return git('rev-parse', 'HEAD^{tree}') === tree && git('status', '--porcelain') === '';
  } catch { return false; }
}

export async function quality(args: string[]) {
  const project = process.env.SONAR_PROJECT_KEY ?? 'Rituraj-13_GhostShift';
  const region = process.env.SONAR_REGION ?? 'eu';
  if ((region !== 'us' && region !== 'eu') || !/^[A-Za-z0-9_.:-]{1,256}$/.test(project)
    || (args.length && (args.length !== 1 || args[0] !== '--json'))) {
    console.error('Usage: npm run quality -- [--json]. Check SONAR_PROJECT_KEY and SONAR_REGION (eu or us).');
    return 2;
  }
  const [binding, main] = await Promise.all([
    vortex(root, project), publicMain().catch(() => null),
  ]);
  const gate = main ? await readCloudGate(project, main.revision, region) : null;
  const matches = main !== null && checkoutMatches(main.tree);
  const ok = matches && binding.ready && gate?.ok === true;
  const report = { ok, repository, project, region, main, matches, gate, vortex: binding };
  console.log(args.includes('--json') ? JSON.stringify(report) : [
    `GitHub · ${repository} main · ${main?.revision ?? 'unavailable'}`,
    `Checkout · ${matches ? 'matches public main' : 'could not verify a clean match'}`,
    `SonarQube Cloud · ${gate?.status ?? 'UNKNOWN'} · ${gate?.reason ?? 'No public revision to check'}`,
    `Tirion · ${binding.reason} · expected project ${project}`,
    `Integration checks · ${ok ? 'passed' : 'incomplete'}`,
  ].join('\n'));
  return ok ? 0 : 1;
}

if (fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = await quality(process.argv.slice(2));
