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
  const directory = join(root, '.ghostshift', 'runs', id);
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
  const startedAt = '2026-10-01T12:00:00.000Z';
  const log = `endurance-${randomUUID()}.jsonl`;
  const samples = Array.from({ length: 60 }, (_, i) => {
    const elapsedMs = (i + 1) * 1000;
    return JSON.stringify({ pid: 1, batch: i + 1, startedAt, elapsedMs,
      finishedAt: new Date(Date.parse(startedAt) + elapsedMs).toISOString(),
      calls: 30, steady: 20, burst: 7, retained: 0, rss: 100, heapUsed: 10, peakRssBytes: 100 });
  }).join('\n') + '\n';
  writeFileSync(join(directory, log), samples, { mode: 0o600 });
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
      peakRssBytes: 100, log, sha256: createHash('sha256').update(samples).digest('hex'),
      startedAt, finishedAt: '2026-10-01T12:01:00.000Z' },
  };
  const save = () => {
    const payload = JSON.stringify({ decision, checkpoint: { phase: 'finished' } });
    writeFileSync(join(checkpoint, 'state.json'), JSON.stringify({ payload,
      sha256: createHash('sha256').update(payload).digest('hex') }), { mode: 0o600 });
    writeFileSync(join(directory, 'decision.json'), JSON.stringify(decision, null, 2) + '\n', { mode: 0o600 });
    const first = { runId: id, mode, event: 'start', gate: 'OK', revision: signal.revision, analysisId: 'analysis' };
    const last = { runId: id, mode, event: 'complete', status: 'verified', minutes: 1,
      at: '2026-10-01T12:01:05Z', changes, endurance: decision.endurance };
    const pulse = { runId: id, mode, event: 'endurance', minute: 1, batches: 60, calls: 1800, maxRetained: 0 };
    writeFileSync(join(directory, 'night.jsonl'), [first, pulse, last].map(r => JSON.stringify(r)).join('\n') + '\n',
      { mode: 0o600 });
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

test('a valid summary cannot replace missing minutes or a corrupted worker sample', async t => {
  const { root, id, directory, decision, save } = fixture(t);
  const log = join(directory, 'night.jsonl');
  const rows = readFileSync(log, 'utf8').split('\n');
  rows.splice(1, 1);
  writeFileSync(log, rows.join('\n'));
  const check = () => candidate(['prepare', id], { root });
  assert.match((await check()).reason!, /minutes/);
  save();
  writeFileSync(join(directory, decision.endurance.log), '{}\n');
  assert.match((await check()).reason!, /Worker samples/);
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

async function publicDraft(t: TestContext, number = 1) {
  const run = fixture(t);
  const { root, id, base, git, decision } = run;
  const prepared = await candidate(['prepare', id], { root });
  const { tree, branch, sha } = prepared;
  assert.ok(tree && branch && sha);
  const repo = { full_name: repository };
  const main = { sha: base, commit: { tree: { sha: git('rev-parse', base + '^{tree}') } } };
  const pr = { number, state: 'open', draft: true, merged: false, base: { repo, ref: 'main', sha: base },
    head: { repo, ref: branch, sha } };
  const commit = { sha, parents: [{ sha: base }], commit: {
    author: { email }, committer: { email }, tree: { sha: tree },
  } };
  const check = { id: 99, head_sha: sha, status: 'completed', conclusion: 'success', name: 'SonarCloud Code Analysis',
    app: { id: 12526, slug: 'sonarqubecloud' }, pull_requests: [{ number }] };
  const ci = { ...check, id: 100, app: { id: 15368, slug: 'github-actions' }, name: 'GhostShift tests' };
  const checks = { total_count: 2, check_runs: [check, ci] };
  const sonar = { key: String(number), branch, base: 'main', commit: { sha }, status: { qualityGateStatus: 'OK' } };
  const request: typeof fetch = async input => {
    const path = new URL(String(input)).pathname;
    const expected = '/repos/' + repository + '/commits/' + pr.head.sha;
    if (path.endsWith('/commits/main')) return Response.json(main);
    if (path.endsWith('/pulls/' + number)) return Response.json(pr);
    if (path === expected) return Response.json(commit);
    if (path === expected + '/check-runs') return Response.json(checks);
    if (path.endsWith('/project_pull_requests/list')) return Response.json({ pullRequests: [sonar] });
    throw new Error('Unexpected request');
  };
  const options = { root, request, refresh: async () => decision.portfolio.signal };
  const verify = () => candidate(['check', id, String(number)], options);
  const checkPublic = () => candidate(['check-public', String(number)], options);
  const compare = () => candidate(['compare', id, String(number)], options);
  return { ...run, main, pr, commit, check, ci, checks, sonar, verify, checkPublic, compare, options, tree, sha };
}

test('only current draft, candidate tree and passing PR-specific SonarCloud evidence clear the gate', async t => {
  const { verify, checkPublic, sonar, base, sha, check, commit, tree, pr } = await publicDraft(t, 12);
  const strict = await verify();
  assert.equal(strict.status, 'pass');
  assert.equal(strict.provenance, 'original');
  assert.equal((await checkPublic()).status, 'pass');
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

test('a successful GhostShift Actions check must cover the verified draft head', async t => {
  const { verify, checkPublic, check, ci, checks, base } = await publicDraft(t, 12);
  const passed = await checkPublic();
  assert.equal(passed.ci, 100);
  assert.equal(passed.check, 99);
  for (const patch of [{ head_sha: base }, { status: 'in_progress' }, { conclusion: 'failure' },
    { name: 'Another job' }, { app: { ...ci.app, id: 999 } }, { app: { ...ci.app, slug: 'other' } },
    { pull_requests: [{ number: 1 }] }, { id: 0 }]) {
    checks.check_runs = [check, { ...ci, ...patch }];
    const result = await verify();
    assert.equal(result.status, 'hold');
    assert.match(result.reason!, /GhostShift tests/);
  }
  checks.check_runs = [check, ci, { ...ci, id: 101 }];
  checks.total_count = 3;
  assert.equal((await checkPublic()).status, 'hold');
  checks.check_runs = [check, { ...ci, pull_requests: [] }];
  assert.equal((await checkPublic()).status, 'hold');
  checks.total_count = 2;
  assert.equal((await checkPublic()).status, 'pass');
  check.pull_requests = [];
  assert.equal((await checkPublic()).status, 'hold');
});

test('reopened draft accepts only independent successful suites for the same PR and head', async t => {
  const { checkPublic, checks, check, ci, base } = await publicDraft(t, 12);
  const first = { ...ci, check_suite: { id: 501 } };
  const next = { ...ci, id: 101, check_suite: { id: 502 } };
  checks.total_count = 3;
  for (const pair of [[first, next], [next, first]]) {
    checks.check_runs = [check, ...pair];
    const report = await checkPublic();
    assert.equal(report.status, 'pass');
    assert.equal(report.ci, next.id);
  }
  for (const patch of [{ id: next.id }, { check_suite: next.check_suite }, { check_suite: { id: 0 } },
    { check_suite: undefined }, { head_sha: base }, { status: 'in_progress' }, { conclusion: 'failure' },
    { conclusion: 'cancelled' }, { pull_requests: [] }, { pull_requests: [{ number: 1 }] },
    { app: { ...ci.app, id: 999 } }]) {
    checks.check_runs = [check, { ...first, ...patch }, next];
    assert.equal((await checkPublic()).status, 'hold', JSON.stringify(patch));
  }
  checks.check_runs = [first, check, { ...check, id: 103 }];
  assert.equal((await checkPublic()).status, 'hold');
});

const firstHead = 'c04a54c37a8259b641220f430fb94fb736383a2c';

async function updatedDraft(t: TestContext) {
  const draft = await publicDraft(t);
  const { base, pr, commit, sonar, check, ci } = draft;
  const head = 'a'.repeat(40);
  pr.head.sha = head;
  commit.sha = head;
  sonar.commit.sha = head;
  check.head_sha = head;
  ci.head_sha = head;
  commit.parents = [{ sha: firstHead }, { sha: base }];
  return { ...draft, head };
}

test('compare reports the exact two-pin files on a synchronized draft without claiming the run produced its commit', async t => {
  const { verify, compare, checkPublic, head, tree, base, main } = await updatedDraft(t);
  const result = await compare();
  assert.equal(result.status, 'pass', result.reason);
  assert.equal(result.provenance, 'same-files');
  assert.equal(result.sha, head);
  assert.equal(result.base, base);
  assert.equal(result.baseTree, main.commit.tree.sha);
  assert.equal(result.tree, tree);
  assert.equal(result.gate, 'OK');
  assert.equal(result.check, 99);
  assert.equal(result.ci, 100);
  assert.equal((await checkPublic()).status, 'pass');
  assert.equal((await verify()).status, 'hold');
});

test('draft synchronization accepts the last checked parent and holds superseded or reversed ancestry', async t => {
  const { commit, checkPublic, base } = await updatedDraft(t);
  const previous = 'ab66b2f182a25b5eb9d8a9d283fb9957dd316f28';
  commit.parents = [{ sha: previous }, { sha: base }];
  assert.equal((await checkPublic()).status, 'pass');
  commit.parents[0].sha = '1ea245bc070f6bd913c4e105f2733f74bc1ae674';
  assert.equal((await checkPublic()).status, 'hold');
  commit.parents[0].sha = 'd'.repeat(40);
  assert.equal((await checkPublic()).status, 'hold');
  commit.parents = [{ sha: base }, { sha: previous }];
  assert.equal((await checkPublic()).status, 'hold');
});

test('comparison holds on stale main evidence and reports a failed refresh without disclosing errors', async t => {
  const { id, options, main, compare, tree, decision } = await updatedDraft(t);
  const args = ['compare', id, '1'];
  assert.equal((await candidate(['compare', id, '2'], options)).status, 'usage');
  const stale = await candidate(args, { ...options, refresh: async () => ({
    ...decision.portfolio.signal, analysisId: 'changed',
  }) });
  assert.equal(stale.status, 'hold');
  assert.match(stale.reason!, /Main analysis/);
  main.commit.tree.sha = tree;
  const changed = await compare();
  assert.equal(changed.status, 'hold');
  assert.match(changed.reason!, /main revision or tree/);
  assert.equal(changed.sha, undefined);
  const offline = await candidate(args, { ...options, refresh: async () => { throw new Error('private'); } });
  assert.equal(offline.status, 'hold');
  assert.match(offline.reason!, /main analysis/);
  assert.doesNotMatch(offline.reason!, /private/);
});

test('new commits on the existing draft require its exact two parents, verified files and owner', async t => {
  const { base, commit, pr, compare, checkPublic, tree, sha } = await updatedDraft(t);
  const expected = commit.parents;
  for (const parents of [[base], [sha, base], [base, firstHead], [firstHead, sha], [firstHead, base, sha]]) {
    commit.parents = parents.map(parent => ({ sha: parent }));
    assert.equal((await compare()).status, 'hold');
    assert.equal((await checkPublic()).status, 'hold');
  }
  commit.parents = expected;
  commit.commit.tree.sha = base;
  assert.equal((await compare()).status, 'hold');
  commit.commit.tree.sha = tree;
  commit.commit.committer.email = 'other@example.org';
  assert.equal((await compare()).status, 'hold');
  commit.commit.committer.email = email;
  pr.merged = true;
  assert.equal((await compare()).status, 'hold');
  pr.merged = false;
  pr.base.sha = sha;
  assert.equal((await checkPublic()).status, 'hold');
});

test('a draft that moves while checks are read cannot acquire verified provenance', async t => {
  const { options, id, pr, sha } = await updatedDraft(t);
  const request: typeof fetch = async (input, init) => {
    const response = await options.request(input, init);
    if (String(input).includes('/check-runs')) pr.head.sha = sha;
    return response;
  };
  const result = await candidate(['compare', id, '1'], { ...options, request });
  assert.equal(result.status, 'hold');
  assert.match(result.reason!, /draft/);
  assert.equal(result.provenance, undefined);
});
