import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { privateRuns, projectPaths } from './local.ts';
import { verifyEndurance } from './endurance.ts';
import type { Decision } from './maintenance.ts';
import { finishedNight } from './night-evidence.ts';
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

async function refreshEvidence(request: typeof fetch) {
  const quality = await assessQuality({ project: 'Rituraj-13_GhostShift', region: 'eu', request });
  return readSonarSignal(quality, request);
}

async function verifiedRun(root: string, id: string, base: string, patch: string, refresh?: Refresh) {
  const dir = join(root, privateRuns, id);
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
  const minutes = log.filter(row => row.event === 'endurance');
  requireMatch(minutes.length === last.minutes && minutes.every((row, i) =>
    row.minute === i + 1 && row.batches === 60 * row.minute && row.calls === row.batches * 30
    && row.maxRetained === 0), 'Missing or inconsistent worker minutes');
  await verifyEndurance(dir, d.endurance!).catch(() => { throw new Hold('Worker samples do not match the decision'); });
  const ms = d.portfolio!.reviews.find(job => job.trial.name === 'ms');
  const changes = pins.map(({ name, from, to }) => ({ name, from, to, status: 'accepted' }));
  const edits = pins.map(({ name, from, to }) => ({ package: name, from, to }));
  requireMatch(d.candidate?.version === pins[0].to && d.candidate.clean && d.handoffs.at(-1)?.action === 'verified'
    && ms?.status === 'accepted' && ms.trial.from === pins[1].from && ms.trial.to === pins[1].to
    && d.portfolio!.reviews.filter(job => job.status === 'accepted').length === 1
    && isDeepStrictEqual([d.handoffs[1].edit, ms.handoff.edit], edits)
    && isDeepStrictEqual(last.changes.filter((c: { status: string }) => c.status === 'accepted'), changes)
    && await evidence(dir, 'proposals.patch') === patch, 'Expected exactly the two verified manifest edits');
  if (refresh) {
    const current = await refresh().catch(() => { throw new Hold('Unable to refresh the main analysis and issue evidence'); });
    requireMatch(isDeepStrictEqual(current, signal), 'Main analysis or issue evidence changed');
  }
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
  const baseTree = git(['rev-parse', base + '^{tree}']);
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
    if (!date) return { base, baseTree, branch, tree, sha: '' };
    const sha = isolated(['commit-tree', tree, '-p', base, '-m', title]);
    requireMatch(git(['show', '-s', '--format=%P %T %ae %ce', sha]) === [base, tree, email, email].join(' '),
      'Unexpected candidate commit');
    return { base, baseTree, branch, tree, sha };
  } finally { await rm(tmp, { recursive: true, force: true }); }
}

type Plan = Awaited<ReturnType<typeof prepare>>;
type Run = (cmd: string, args: string[]) => string;
interface Options { root?: string; request?: typeof fetch; run?: Run; refresh?: Refresh }
export interface Report extends Partial<Plan> {
  status: 'prepared' | 'opened' | 'pass' | 'hold' | 'usage';
  provenance?: 'original' | 'same-files';
  reason?: string; pr?: number; url?: string; gate?: string; check?: number; ci?: number; sonar?: string;
}

const github = 'https://api.github.com/repos/' + repository;
const candidateRef = 'codex/verified-pins-pmap-706-ms-213';

function candidateCommit(sha: string) {
  const revision = /^[a-f0-9]{40}$/u.exec(sha)?.[0];
  requireMatch(revision, 'Invalid draft head');
  const url = new URL(github);
  url.pathname += '/commits/' + encodeURIComponent(revision);
  return url.href;
}

interface GitRef { repo: { full_name: string }; ref: string; sha: string }
interface Draft { number: number; state: string; draft: boolean; merged: boolean; base: GitRef; head: GitRef }
interface Commit {
  sha: string; parents: { sha: string }[];
  commit: { tree: { sha: string }; author: { email: string }; committer: { email: string } };
}
interface Checks {
  total_count: number;
  check_runs: { name?: string; app?: { slug: string; id: number }; head_sha: string; id: number; status: string;
    conclusion: string; check_suite?: { id: number }; pull_requests: { number: number }[] }[];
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

async function draftHead(request: typeof fetch, pr: number, plan: Plan, expected = plan.sha) {
  const pull = await read<Draft>(request, github + '/pulls/' + pr);
  const { base, head } = pull;
  requireMatch(pull.number === pr && pull.state === 'open' && pull.draft === true && pull.merged === false
    && base.repo.full_name === repository && head.repo.full_name === repository
    && base.ref === 'main' && base.sha === plan.base && head.ref === plan.branch
    && typeof head.sha === 'string' && /^[a-f0-9]{40}$/u.test(head.sha)
    && (!expected || head.sha === expected), 'Expected the exact open candidate draft on main');
  return head.sha;
}

type CheckRun = Checks['check_runs'][number];

function passedOnHead(check: CheckRun, sha: string, appId: number) {
  return check.app?.id === appId && check.head_sha === sha
    && Number.isSafeInteger(check.id) && check.id > 0 && check.status === 'completed' && check.conclusion === 'success'
    && Array.isArray(check.pull_requests);
}

// Reopening a PR starts a separate Actions suite. Every result must agree.
function independentSuites(matches: CheckRun[]) {
  const suites = matches.map(check => check.check_suite?.id);
  return suites.every(id => id !== undefined && Number.isSafeInteger(id) && id > 0)
    && new Set(suites).size === matches.length
    && new Set(matches.map(check => check.id)).size === matches.length;
}

function passingCheck(checks: Checks, pr: number, sha: string, app: 'sonarqubecloud' | 'github-actions') {
  const sonar = app === 'sonarqubecloud';
  const name = sonar ? 'SonarCloud Code Analysis' : 'GhostShift tests';
  const matches = checks.check_runs.filter(item => item.app?.slug === app && item.name === name);
  const single = matches.length === 1;
  const reason = sonar ? 'No unique successful SonarCloud check for this PR and head'
    : 'GhostShift tests are missing, ambiguous or unsuccessful on this draft head';
  requireMatch(single || (!sonar && matches.length > 1 && independentSuites(matches)), reason);
  for (const check of matches) {
    requireMatch(passedOnHead(check, sha, sonar ? 12526 : 15368), reason);
    const linked = check.pull_requests.some(pull => pull.number === pr);
    requireMatch(linked || (single && !sonar && check.pull_requests.length === 0), reason);
  }
  return Math.max(...matches.map(check => check.id));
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

// PR #1 may advance from its known first commit by incorporating current main.
// No other history is equivalent, even when it happens to contain the same files.
const initialHead = 'c04a54c37a8259b641220f430fb94fb736383a2c';
// Last verified draft before adding independent suite checks.
const checkedHead = 'ab66b2f182a25b5eb9d8a9d283fb9957dd316f28';
const initialBase = '327f1f9fce6f5b204bbd079268aa91e69341b0d1';

function verifyCommit(record: Commit, pr: number, plan: Plan) {
  const { sha, base, tree } = plan;
  requireMatch(record.sha === sha && record.commit.tree.sha === tree, 'Draft head or two-pin tree changed');
  requireMatch(record.commit.author.email === email && record.commit.committer.email === email,
    'Unexpected candidate identity');
  const parents = record.parents.map(parent => parent.sha);
  if (pr === 1 && base !== initialBase) {
    const parent = parents[0];
    requireMatch((parent === initialHead || parent === checkedHead) && sha !== parent
      && isDeepStrictEqual(parents, [parent, base]), 'Expected a verified draft followed by current main as parents');
  } else {
    requireMatch((pr !== 1 || sha === initialHead) && isDeepStrictEqual(parents, [base]),
      'Expected the original candidate on current main');
  }
}

async function verifyMain(request: typeof fetch, plan: Plan) {
  const main = await publicMain(request);
  requireMatch(main.revision === plan.base && main.tree === plan.baseTree, 'GitHub main revision or tree changed');
}

async function verify(request: typeof fetch, pr: number, plan: Plan, compare: boolean): Promise<Report> {
  const { sha: original, ...expected } = plan;
  const result: Report = { ...expected, status: 'hold', pr, gate: 'UNKNOWN',
    url: 'https://github.com/' + repository + '/pull/' + pr,
    sonar: 'https://sonarcloud.io/dashboard?id=' + project + '&pullRequest=' + pr };
  try {
    await verifyMain(request, plan);
    const sha = await draftHead(request, pr, plan, compare ? '' : original);
    result.sha = sha;
    const exact = { ...plan, sha };
    const commitUrl = candidateCommit(sha);
    const record = await read<Commit>(request, commitUrl);
    verifyCommit(record, pr, exact);
    result.gate = await cloudGate(request, pr, exact);
    requireMatch(result.gate === 'OK', 'SonarQube Cloud PR gate did not pass');
    const checks = await read<Checks>(request, commitUrl + '/check-runs?per_page=100');
    requireMatch(Array.isArray(checks.check_runs) && checks.total_count === checks.check_runs.length, 'Incomplete GitHub checks');
    result.check = passingCheck(checks, pr, sha, 'sonarqubecloud');
    result.ci = passingCheck(checks, pr, sha, 'github-actions');
    await verifyMain(request, plan);
    await draftHead(request, pr, exact);
    if (original) result.provenance = sha === original ? 'original' : 'same-files';
    return { ...result, status: 'pass' };
  } catch (error) {
    return { ...result, reason: error instanceof Hold ? error.message : 'Unable to verify PR evidence' };
  }
}

function validCommand([action, id, option, ...rest]: string[]) {
  if (rest.length) return false;
  const pr = /^[1-9]\d{0,9}$/u;
  if (action === 'check-public') return pr.test(id) && option === undefined;
  if (!validRunId(id)) return false;
  switch (action) {
    case 'prepare': return option === undefined;
    case 'open': return option === '--publish-draft';
    case 'check': return pr.test(option);
    case 'compare': return option === '1';
    default: return false;
  }
}

export async function candidate(args: string[], options: Options = {}): Promise<Report> {
  const { root = fileURLToPath(projectPaths().root), request = fetch } = options;
  if (!validCommand(args)) return { status: 'usage' };
  const [action, id, option] = args;
  const isPublic = action === 'check-public';
  const pr = isPublic ? id : option;
  try {
    const refresh = action === 'open' || action === 'compare'
      ? options.refresh ?? (() => refreshEvidence(request)) : undefined;
    const plan = await prepare(root, isPublic ? undefined : id, refresh);
    if (action === 'open') return await publish(plan, request, options.run ?? command(root));
    if (action === 'prepare') return { status: 'prepared', ...plan };
    return await verify(request, Number(pr), plan, action === 'compare');
  } catch (error) {
    return { status: 'hold', reason: error instanceof Hold ? error.message : 'Unable to verify the candidate' };
  }
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const result = await candidate(process.argv.slice(2));
  console.log(JSON.stringify(result));
  process.exitCode = result.status === 'usage' ? 2 : Number(result.status === 'hold');
}
