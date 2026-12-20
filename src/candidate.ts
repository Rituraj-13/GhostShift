import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { projectPaths } from './local.ts';
import type { Decision } from './maintenance.ts';
import { finishedNight } from './night.ts';
import { assessQuality, publicMain } from './quality.ts';
import { publicJson } from './recovery.ts';
import { readSonarSignal, validSignal, type SonarSignal } from './sonar-actions.ts';
import { privateDirectory, validRunId } from './workflow.ts';

const repository = 'Rituraj-13/GhostShift';
const remote = 'https://github.com/' + repository + '.git';
const title = 'Update the example queue to p-map 7.0.6 and job offsets to ms 2.1.3';
const email = '90104572+Rituraj-13@users.noreply.github.com';
const pins = [
  { name: 'p-map', from: '7.0.2', to: '7.0.6', folder: 'queue' },
  { name: 'ms', from: '2.0.0', to: '2.1.3', folder: 'ms' },
];

class Hold extends Error {}
function requireMatch(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Hold(reason);
}

async function evidence(dir: string, name: string) {
  await privateDirectory(dir, false);
  const file = await open(join(dir, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    requireMatch(info.isFile() && info.nlink === 1 && info.uid === process.getuid!()
      && !(info.mode & 0o077) && info.size <= 8 * 1024 * 1024, 'Unsafe run evidence');
    return await file.readFile('utf8');
  } finally { await file.close(); }
}

type Refresh = () => Promise<SonarSignal>;

async function refreshEvidence() {
  const quality = await assessQuality({ project: 'Rituraj-13_GhostShift', region: 'eu' });
  return readSonarSignal(quality);
}

async function verifiedRun(root: string, id: string, base: string, patch: string, refresh?: Refresh) {
  const dir = join(root, 'runs', id);
  const saved = JSON.parse(await evidence(join(root, '.ghostshift', 'shifts', id), 'state.json'));
  requireMatch(createHash('sha256').update(saved.payload).digest('hex') === saved.sha256, 'Checkpoint changed');
  const state = JSON.parse(saved.payload);
  const d: Decision = state.decision;
  requireMatch(state.checkpoint?.phase === 'finished' && d.schema === 1 && d.runId === id
    && await evidence(dir, 'decision.json') === JSON.stringify(d, null, 2) + '\n', 'Decision and checkpoint disagree');
  const log = (await evidence(dir, 'night.jsonl')).trimEnd().split('\n').map(line => JSON.parse(line));
  const first = log[0], last = log.at(-1);
  const signal = d.portfolio?.signal;
  requireMatch(validSignal(signal) && signal.action !== 'hold' && signal.revision === base
    && first.revision === base && first.analysisId === signal.analysisId && first.gate === 'OK',
  'Run evidence must match origin/main');
  const mode = first.mode;
  requireMatch((mode === 'live' || mode === 'live-diagnostic') && first.event === 'start'
    && log.every(row => row.mode === mode && row.runId === id)
    && last.event === 'complete' && last.status === 'verified' && isDeepStrictEqual(last.endurance, d.endurance)
    && finishedNight(d, mode, last.minutes), 'Expected a completed live shift or live diagnostic');
  const ms = d.portfolio!.reviews.find(job => job.trial.name === 'ms');
  const changes = pins.map(({ name, from, to }) => ({ name, from, to, status: 'accepted' }));
  const edits = pins.map(({ name, from, to }) => ({ package: name, from, to }));
  requireMatch(d.candidate?.version === pins[0].to && d.candidate.clean && d.handoffs.at(-1)?.action === 'verified'
    && ms?.status === 'accepted' && ms.trial.from === pins[1].from && ms.trial.to === pins[1].to
    && d.portfolio!.reviews.filter(job => job.status === 'accepted').length === 1
    && isDeepStrictEqual([d.handoffs[1].edit, ms.handoff.edit], edits)
    && isDeepStrictEqual(last.changes.filter((c: { status: string }) => c.status === 'accepted'), changes)
    && await evidence(dir, 'proposals.patch') === patch, 'Expected exactly the two verified manifest edits');
  if (refresh) requireMatch(isDeepStrictEqual(await refresh(), signal), 'Main analysis or issue evidence changed');
  return new Date(last.at).toISOString();
}

function localGit(root: string, env: NodeJS.ProcessEnv = {}) {
  return (args: string[], input?: string) => execFileSync('/usr/bin/git', ['--no-replace-objects', ...args], {
    cwd: root, input, encoding: 'utf8', timeout: 10000, stdio: ['pipe', 'pipe', 'ignore'],
    env: { PATH: '/usr/bin:/bin', LANG: 'C', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', ...env },
  }).trimEnd();
}

// Reconstruct the exact proposal from public blobs. Never apply bytes supplied by a run.
function approvedPatch(git: ReturnType<typeof localGit>, base: string) {
  return pins.map(({ folder, name, from, to }) => {
    const path = 'examples/' + folder + '/package.json';
    const lines = git(['show', base + ':' + path]).split('\n');
    const old = '    "' + name + '": "' + from + '"';
    requireMatch(lines.filter(line => line === old).length === 1, 'Public manifest pin has changed');
    const body = lines.flatMap(line => line === old ? ['-' + line, '+' + line.replace(from, to)] : [' ' + line]);
    return [`diff --git a/${path} b/${path}`, '--- a/' + path, '+++ b/' + path,
      `@@ -1,${lines.length} +1,${lines.length} @@`, ...body, ''].join('\n');
  }).join('');
}

async function prepare(root: string, id?: string, refresh?: Refresh) {
  const git = localGit(root);
  const base = git(['rev-parse', '--verify', 'refs/remotes/origin/main^{commit}']);
  const branch = candidateRef;
  const patch = approvedPatch(git, base);
  const date = id ? await verifiedRun(root, id, base, patch, refresh) : undefined;
  const parent = join(root, '.ghostshift');
  await privateDirectory(parent, true);
  const tmp = await mkdtemp(join(parent, 'candidate-'));
  try {
    const isolated = localGit(root, {
      GIT_INDEX_FILE: join(tmp, 'index'), GIT_AUTHOR_NAME: 'Rituraj-13', GIT_COMMITTER_NAME: 'Rituraj-13',
      GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_EMAIL: email, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date,
    });
    isolated(['read-tree', base]);
    isolated(['apply', '--cached', '-'], patch);
    const tree = isolated(['write-tree']);
    if (!date) return { base, branch, tree, sha: '' };
    const sha = isolated(['commit-tree', tree, '-p', base, '-m', title]);
    requireMatch(git(['show', '-s', '--format=%P %T %ae %ce', sha]) === [base, tree, email, email].join(' '),
      'Unexpected candidate commit');
    return { base, branch, tree, sha };
  } finally { await rm(tmp, { recursive: true, force: true }); }
}

type Plan = Awaited<ReturnType<typeof prepare>>;
type Run = (cmd: string, args: string[]) => string;
interface Options { root?: string; request?: typeof fetch; run?: Run; refresh?: Refresh }
interface Report extends Partial<Plan> {
  status: 'prepared' | 'opened' | 'pass' | 'hold' | 'usage';
  reason?: string; pr?: number; url?: string; gate?: string; check?: number; sonar?: string;
}

const github = 'https://api.github.com/repos/' + repository;
const candidateRef = 'codex/verified-pins-pmap-706-ms-213';
const candidateCommit = github + '/commits/' + encodeURIComponent(candidateRef);
interface GitRef { repo: { full_name: string }; ref: string; sha: string }
interface Draft { number: number; state: string; draft: boolean; base: GitRef; head: GitRef }
interface Commit {
  sha: string; parents: { sha: string }[];
  commit: { tree: { sha: string }; author: { email: string }; committer: { email: string } };
}
interface Checks {
  total_count: number;
  check_runs: { app?: { slug: string; id: number }; head_sha: string; id: number; status: string;
    conclusion: string; pull_requests: { number: number }[] }[];
}
interface Cloud {
  pullRequests: { key: string; branch: string; base: string; commit?: { sha: string };
    status?: { qualityGateStatus: string } }[];
}

async function read<T>(request: typeof fetch, url: string): Promise<T> {
  return await publicJson(request, url, { 'User-Agent': 'GhostShift' }) as T;
}

function command(root: string): Run {
  return (cmd, args) => execFileSync(cmd, args, {
    cwd: root, encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'],
    env: { HOME: process.env.HOME, PATH: '/usr/bin:/bin:/home/linuxbrew/.linuxbrew/bin', GH_HOST: 'github.com', GH_PROMPT_DISABLED: '1',
      GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' },
  }).trim();
}

async function publish(plan: Plan, request: typeof fetch, run: Run): Promise<Report> {
  const { base, sha, branch } = plan;
  const pulls = await read(request, github + '/pulls?state=all&head=Rituraj-13%3A' + encodeURIComponent(branch));
  requireMatch(Array.isArray(pulls) && pulls.length === 0, 'A draft already exists or was closed');
  const ref = 'refs/heads/' + branch;
  const git = ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential',
    '-c', 'core.hooksPath=/dev/null', '-c', 'http.followRedirects=false'];
  requireMatch(run('/usr/bin/git', [...git, 'ls-remote', '--get-url', remote]) === remote
    && !run('/usr/bin/git', [...git, 'ls-remote', '--heads', remote, ref]), 'Unexpected remote or existing branch');
  requireMatch((await publicMain(request)).revision === base, 'GitHub main changed');
  // An empty lease requires the remote branch to be absent at creation time.
  const pushed = run('/usr/bin/git', [...git, 'push', '--porcelain', '--no-follow-tags', '--force-with-lease=' + ref + ':',
    '--recurse-submodules=no', remote, sha + ':' + ref]);
  requireMatch(pushed.split('\n').some(line => line.startsWith('*\t')), 'No new candidate branch created');
  try {
    const url = run('gh', ['pr', 'create', '--repo', repository, '--draft', '--base', 'main',
      '--head', branch, '--title', title, '--body', 'Two example dependency pins passed local regression checks. '
        + 'This draft is for independent SonarQube Cloud analysis and human review. Production changes remain blocked.']);
    const match = /^https:\/\/github\.com\/Rituraj-13\/GhostShift\/pull\/([1-9]\d*)$/u.exec(url);
    if (match) return { ...plan, status: 'opened', pr: Number(match[1]), url };
  } catch { /* A timeout may follow a successful creation. Do not retry. */ }
  return { ...plan, status: 'hold', reason: 'Branch pushed. Inspect GitHub for the draft before proceeding.' };
}


const project = 'Rituraj-13_GhostShift';

async function draftHead(request: typeof fetch, pr: number, plan: Plan) {
  const pull = await read<Draft>(request, github + '/pulls/' + pr);
  const { base, head } = pull;
  requireMatch(pull.number === pr && pull.state === 'open' && pull.draft === true
    && base.repo.full_name === repository && head.repo.full_name === repository
    && base.ref === 'main' && base.sha === plan.base && head.ref === plan.branch
    && typeof head.sha === 'string' && /^[a-f0-9]{40}$/u.test(head.sha)
    && (!plan.sha || head.sha === plan.sha), 'Expected the exact open candidate draft on main');
  return head.sha;
}

async function passingCheck(request: typeof fetch, pr: number, sha: string) {
  const checks = await read<Checks>(request, candidateCommit + '/check-runs?per_page=100');
  const matches = checks.check_runs.filter(item => item.app?.id === 12526 && item.app.slug === 'sonarqubecloud');
  const check = matches[0];
  requireMatch(checks.total_count === checks.check_runs.length && matches.length === 1 && check.head_sha === sha
    && Number.isSafeInteger(check.id) && check.status === 'completed' && check.conclusion === 'success'
    && check.pull_requests.some(pull => pull.number === pr),
  'No successful GitHub SonarCloud check for this PR and head');
  return check.id;
}

async function cloudGate(request: typeof fetch, pr: number, plan: Plan) {
  const cloud = await read<Cloud>(request, 'https://sonarcloud.io/api/project_pull_requests/list?project=' + project);
  const matches = cloud.pullRequests.filter(item => item.key === String(pr));
  const pull = matches[0];
  requireMatch(matches.length === 1 && pull.branch === plan.branch && pull.base === 'main'
    && pull.commit?.sha === plan.sha, 'No SonarQube Cloud analysis for this PR and head');
  const gate = pull.status?.qualityGateStatus;
  return gate && ['OK', 'WARN', 'ERROR', 'NONE'].includes(gate) ? gate : 'UNKNOWN';
}

async function verify(request: typeof fetch, pr: number, plan: Plan): Promise<Report> {
  const result: Report = { ...plan, status: 'hold', pr, gate: 'UNKNOWN',
    url: 'https://github.com/' + repository + '/pull/' + pr,
    sonar: 'https://sonarcloud.io/dashboard?id=' + project + '&pullRequest=' + pr };
  try {
    requireMatch((await publicMain(request)).revision === plan.base, 'GitHub main changed');
    const sha = await draftHead(request, pr, plan);
    result.sha = sha;
    const record = await read<Commit>(request, candidateCommit);
    requireMatch(record.sha === sha && record.parents.length === 1 && record.parents[0].sha === plan.base
      && record.commit.tree.sha === plan.tree && record.commit.author.email === email
      && record.commit.committer.email === email, 'Unexpected candidate parent, tree or identity');
    const exact = { ...plan, sha };
    result.gate = await cloudGate(request, pr, exact);
    requireMatch(result.gate === 'OK', 'SonarQube Cloud PR gate did not pass');
    result.check = await passingCheck(request, pr, sha);
    await draftHead(request, pr, exact);
    return { ...result, status: 'pass' };
  } catch (error) {
    return { ...result, reason: error instanceof Hold ? error.message : 'Unable to verify PR evidence' };
  }
}

export async function candidate(args: string[], options: Options = {}): Promise<Report> {
  const { root = fileURLToPath(projectPaths().root), request = fetch } = options;
  const [action, id, option] = args;
  const isPublic = action === 'check-public';
  const pr = isPublic ? id : option;
  const check = /^[1-9]\d{0,9}$/u.test(pr);
  const valid = validRunId(id) && (action === 'prepare' && args.length === 2
    || action === 'open' && option === '--publish-draft' && args.length === 3
    || action === 'check' && check && args.length === 3);
  if (!valid && !(isPublic && check && args.length === 2)) return { status: 'usage' };
  try {
    const refresh = action === 'open' ? options.refresh ?? refreshEvidence : undefined;
    const plan = await prepare(root, isPublic ? undefined : id, refresh);
    if (action === 'open') return await publish(plan, request, options.run ?? command(root));
    if (action === 'prepare') return { status: 'prepared', ...plan };
    return await verify(request, Number(pr), plan);
  } catch (error) {
    return { status: 'hold', reason: error instanceof Hold ? error.message : 'Unable to verify the candidate' };
  }
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const result = await candidate(process.argv.slice(2));
  console.log(JSON.stringify(result));
  process.exitCode = result.status === 'usage' ? 2 : Number(result.status === 'hold');
}
