import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { candidate } from '../src/candidate.ts';
import { projectPaths } from '../src/local.ts';

const repository = 'Rituraj-13/GhostShift';
const email = '90104572+Rituraj-13@users.noreply.github.com';

function fixture(t: TestContext) {
  const root = mkdtempSync(join(fileURLToPath(projectPaths().root), '.ghostshift-test-candidate-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('/usr/bin/git', ['-c', 'user.name=Fixture',
    '-c', 'user.email=fixture@example.org', ...args], { cwd: root, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('remote', 'add', 'origin', 'https://github.com/' + repository + '.git');
  // Model the public parent before the two pins, even on the candidate checkout.
  const changes = [
    { name: 'p-map', from: '7.0.2', to: '7.0.6', status: 'accepted' as const },
    { name: 'ms', from: '2.0.0', to: '2.1.3', status: 'accepted' as const },
  ];
  const files = changes.map(({ name, from, to }) => {
    const dir = name === 'p-map' ? 'queue' : name;
    const path = 'examples/' + dir;
    mkdirSync(join(root, path), { recursive: true });
    const file = path + '/package.json';
    const manifest = JSON.parse(readFileSync(new URL(file, projectPaths().root), 'utf8'));
    const write = (pin: string) => {
      manifest.dependencies[name] = pin;
      writeFileSync(join(root, file), JSON.stringify(manifest, null, 2) + '\n');
    };
    write(from);
    return { file, write, from, to };
  });
  git('add', 'examples');
  git('commit', '-qm', 'public');
  const base = git('rev-parse', 'HEAD');
  git('update-ref', 'refs/remotes/origin/main', base);
  writeFileSync(join(root, 'private'), 'private');
  git('add', 'private');
  git('commit', '-qm', 'private history');
  writeFileSync(join(root, 'private'), 'staged');
  git('add', 'private');
  const id = randomUUID();
  const directory = join(root, 'runs', id);
  const checkpoint = join(root, '.ghostshift', 'shifts', id);
  for (const path of [directory, checkpoint]) mkdirSync(path, { recursive: true, mode: 0o700 });
  const signal = { revision: base, analysisId: 'analysis', total: 0, items: [],
    action: 'proceed' as const, reason: 'No unresolved issues on main' };
  const mode = 'live-diagnostic';
  const patch = files.map(({ file, write, from, to }) => {
    write(to);
    const diff = git('diff', '--unified=100', '--', file);
    write(from);
    return diff.replace(/^index .*\n/mu, '') + '\n';
  }).join('');
  writeFileSync(join(directory, 'proposals.patch'), patch, { mode: 0o600 });
  const edit = ({ name, from, to }: typeof changes[number]) => ({ package: name, from, to });
  const decision = {
    runId: id, schema: 1, mode: 'local', status: 'verified', seconds: 60, trials: 32, calls: 6, maxCalls: 6,
    productionBlocked: true, reviewBlocked: true, candidate: { version: '7.0.6', clean: true },
    handoffs: [{ role: 'observer' }, { role: 'investigator', edit: edit(changes[0]) },
      { role: 'verifier' }, { role: 'verifier', action: 'verified' }],
    events: Array(7).fill({}), receipts: ['observe', 'investigate', 'authorize', 'ms', 'bytes', 'verify']
      .map(stage => ({ stage, requests: 1 })),
    portfolio: { signal, samples: 60, failures: { bytes: { after: 0 }, ms: { after: 0 } },
      reviews: [{ trial: changes[1], confirmed: true, status: 'accepted', handoff: { edit: edit(changes[1]) } },
        { trial: { name: 'bytes' }, confirmed: true, status: 'rejected' }] },
    endurance: { seconds: 60, elapsedMs: 60000, batches: 60, calls: 1800, maxRetained: 0,
      startedAt: '2026-10-01T12:00:00Z', finishedAt: '2026-10-01T12:01:00Z' },
  };
  const save = () => {
    const payload = JSON.stringify({ decision, checkpoint: { phase: 'finished' } });
    writeFileSync(join(checkpoint, 'state.json'), JSON.stringify({ payload,
      sha256: createHash('sha256').update(payload).digest('hex') }), { mode: 0o600 });
    writeFileSync(join(directory, 'decision.json'), JSON.stringify(decision, null, 2) + '\n', { mode: 0o600 });
    const first = { runId: id, mode, event: 'start', gate: 'OK', revision: signal.revision, analysisId: 'analysis' };
    const last = { runId: id, mode, event: 'complete', status: 'verified', minutes: 1,
      at: '2026-10-01T12:01:05Z', changes, endurance: decision.endurance };
    writeFileSync(join(directory, 'night.jsonl'), JSON.stringify(first) + '\n' + JSON.stringify(last) + '\n', { mode: 0o600 });
  };
  save();
  return { root, base, git, id, directory, decision, save };
}

test('prepare isolates a reproducible two-pin commit on the public parent and leaves the private index alone', async t => {
  const { root, id, git, base } = fixture(t);
  const before = git('write-tree');
  const result = await candidate(['prepare', id], { root });
  assert.equal(result.status, 'prepared');
  assert.deepEqual(await candidate(['prepare', id], { root }), result);
  const sha = String(result.sha);
  assert.equal(git('show', '-s', '--format=%P %ae %ce', sha), [base, email, email].join(' '));
  assert.equal(git('diff', '--name-only', base, sha), 'examples/ms/package.json\nexamples/queue/package.json');
  assert.equal(git('show', sha + ':examples/queue/package.json'),
    git('show', base + ':examples/queue/package.json').replace('7.0.2', '7.0.6'));
  assert.equal(git('show', sha + ':examples/ms/package.json'),
    git('show', base + ':examples/ms/package.json').replace('2.0.0', '2.1.3'));
  assert.equal(git('write-tree'), before);
  assert.equal(git('log', '-1', '--format=%s'), 'private history');
});

test('open requires explicit opt-in, a fresh decision and a byte-exact proposal', async t => {
  const { root, id, decision, directory, save, base } = fixture(t);
  const actions: string[][] = [];
  const options = { root, refresh: async () => decision.portfolio.signal, run: (cmd: string, args: string[]) => {
    actions.push([cmd, ...args]);
    if (args.includes('--get-url')) return args.at(-1)!;
    if (cmd === 'gh') return 'https://github.com/' + repository + '/pull/12';
    return args.includes('push') ? '*\tsha:branch\t[new branch]' : '';
  }, request: async (url: string | URL | Request) => Response.json(String(url).endsWith('/commits/main')
    ? { sha: base, commit: { tree: { sha: 'a'.repeat(40) } } } : []) };
  const args = ['open', id, '--publish-draft'];
  assert.equal((await candidate(['open', id], options)).status, 'usage');
  decision.portfolio.signal.revision = 'c'.repeat(40);
  save();
  assert.equal((await candidate(args, options)).status, 'hold');
  decision.portfolio.signal.revision = base;
  save();
  assert.equal((await candidate(args, { ...options, refresh: async () => ({
    ...decision.portfolio.signal, analysisId: 'replaced',
  }) })).status, 'hold');
  assert.equal(actions.length, 0);
  const patch = join(directory, 'proposals.patch');
  const original = readFileSync(patch);
  writeFileSync(patch, original + 'extra\n');
  assert.equal((await candidate(args, options)).status, 'hold');
  assert.equal(actions.length, 0);
  writeFileSync(patch, original);
  const result = await candidate(args, options);
  assert.equal(result.status, 'opened');
  assert.equal(result.pr, 12);
  const published = actions.find(a => a.includes('push'))!;
  assert.equal(published.at(-1), result.sha + ':refs/heads/' + result.branch);
  assert.ok(actions.at(-1)?.includes('--draft'));
  assert.ok(!JSON.stringify(actions).includes(id));
});

test('only current draft, candidate tree and passing PR-specific SonarCloud evidence clear the gate', async t => {
  const { root, id, base } = fixture(t);
  const { tree, branch, sha } = await candidate(['prepare', id], { root });
  const repo = { full_name: repository };
  const pr = { number: 12, state: 'open', draft: true, base: { repo, ref: 'main', sha: base },
    head: { repo, ref: branch, sha } };
  const commit = { sha, parents: [{ sha: base }], commit: { author: { email }, committer: { email }, tree: { sha: tree } } };
  const check = { id: 99, head_sha: sha, status: 'completed', conclusion: 'success',
    app: { id: 12526, slug: 'sonarqubecloud' }, pull_requests: [{ number: 12 }] };
  const sonar = { key: '12', branch, base: 'main', commit: { sha }, status: { qualityGateStatus: 'OK' } };
  const request: typeof fetch = async input => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/commits/main')) return Response.json({ sha: base, commit: { tree: { sha: 'a'.repeat(40) } } });
    if (path.endsWith('/pulls/12')) return Response.json(pr);
    if (path.endsWith('/commits/' + encodeURIComponent(branch!))) return Response.json(commit);
    if (path.endsWith('/check-runs')) return Response.json({ total_count: 1, check_runs: [check] });
    if (path.endsWith('/project_pull_requests/list')) return Response.json({ pullRequests: [sonar] });
    throw new Error('Unexpected request');
  };
  const verify = () => candidate(['check', id, '12'], { root, request });
  assert.equal((await verify()).status, 'pass');
  assert.equal((await candidate(['check-public', '12'], { root, request })).status, 'pass');
  sonar.status.qualityGateStatus = 'ERROR';
  assert.equal((await verify()).status, 'hold');
  sonar.status.qualityGateStatus = 'OK';
  sonar.commit.sha = base;
  assert.equal((await verify()).status, 'hold');
  sonar.commit.sha = sha;
  check.head_sha = base;
  assert.equal((await verify()).status, 'hold');
  check.head_sha = sha;
  check.app.slug = 'other';
  assert.equal((await verify()).status, 'hold');
  check.app.slug = 'sonarqubecloud';
  check.app.id = 1234;
  assert.equal((await verify()).status, 'hold');
  check.app.id = 12526;
  commit.commit.tree.sha = base;
  assert.equal((await verify()).status, 'hold');
  commit.commit.tree.sha = tree;
  pr.draft = false;
  assert.equal((await verify()).status, 'hold');
});
