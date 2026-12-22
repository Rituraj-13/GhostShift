import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { readWatch, runWatch } from '../src/watch.ts';
import { privateDirectory } from '../src/workflow.ts';

const revision = 'b'.repeat(40);
async function shift(t: TestContext) {
  const runId = randomUUID();
  const directory = join(process.cwd(), '.ghostshift', 'runs', runId);
  await privateDirectory(directory, true);
  t.after(() => rm(directory, { recursive: true, force: true }));
  return { runId, directory, revision, complete: async (): Promise<string> => assert.fail('Unexpected model call') };
}

test('the checked-in rollout job holds without a model decision when npm is unavailable', async t => {
  const options = await shift(t);
  const urls: string[] = [];
  const result = await runWatch(options, 1, { request: async url => {
    urls.push(String(url));
    return new Response(null, { status: 404 });
  } });
  assert.deepEqual(urls, ['https://registry.npmjs.org/semver']);
  assert.equal(result.project, 'examples/rollout');
  assert.equal(result.testScript, 'test:rollout');
  assert.equal(result.from, '7.6.1');
  assert.equal(result.status, 'hold');
  assert.match(result.reason, /npm.*unavailable/);
  assert.equal(result.calls, 0);
  assert.equal(result.patch, undefined);
});

const job = { project: 'demo', workspace: '.', package: 'widget', testScript: 'test:check', trusted: true };
const release = 'node_modules/widget';

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(process.cwd(), '.ghostshift-test-watch-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, job.project);
  await mkdir(directory);
  const configure = (projects: unknown[]) => writeFile(join(root, 'watchlist.json'), JSON.stringify({ schema: 1, projects }));
  await configure([job]);
  const dependencies = { widget: '1.0.1' };
  const manifest = { name: 'demo', scripts: { 'test:check': 'node check.cjs' }, dependencies };
  await writeFile(join(directory, 'package.json'), JSON.stringify(manifest));
  await writeFile(join(directory, 'package-lock.json'), JSON.stringify({
    lockfileVersion: 3, packages: { '': { dependencies }, [release]: { version: '1.0.1' } },
  }));
  await writeFile(join(directory, 'check.cjs'), "if (require('widget/package.json').version === '1.0.3') process.exit(5)");
  return { root, configure };
}

test('each configured target requires explicit trust and a safe local scope before any lookup', async t => {
  const options = await shift(t);
  const { root, configure } = await fixture(t);
  let requests = 0;
  for (const change of [{ trusted: false }, { project: '../demo' }, { workspace: '/tmp' }, { package: 'x@y' },
    { testScript: '--other' }, { command: 'exit 0' }, {}]) {
    await configure([job, { ...job, ...change }]);
    await assert.rejects(runWatch(options, 1, { root, request: async () => { requests++; throw new Error(); } }));
  }
  assert.equal(requests, 0);
});

// Only npm downloads and the completion service are substituted. npm runs the
// project's version-sensitive regression in a fresh copy for every attempt.
function services(root: string, fallback = '1.2.0') {
  const installs: string[] = [];
  const request = async () => Response.json({ name: 'widget', versions: {
    '1.0.1': {}, '1.0.2': {}, '1.0.3': {}, [fallback]: {}, '2.0.0': {},
  } });
  async function install(cwd: string) {
    const { dependencies } = JSON.parse(await readFile(join(cwd, 'package.json'), 'utf8'));
    const version = dependencies.widget;
    installs.push(version);
    const lockfile = join(cwd, 'package-lock.json');
    const lock = JSON.parse(await readFile(lockfile, 'utf8'));
    lock.packages[''].dependencies = dependencies;
    lock.packages[release].version = version;
    await writeFile(lockfile, JSON.stringify(lock));
    await mkdir(join(cwd, release), { recursive: true });
    await writeFile(join(cwd, release, 'package.json'), JSON.stringify({ name: 'widget', version }));
    return 0;
  }
  return { root, request, install, installs };
}

function provider(to = '1.2.0', reject = false) {
  return async (prompt: string) => {
    assert.doesNotMatch(prompt, /check\.cjs|\bdemo\b|test:check/u);
    const template = JSON.parse(prompt.split('Template: ').at(-1)!.split('\n')[0]);
    const action = template.role === 'observer' ? 'investigate' : template.role === 'investigator'
      ? 'challenge' : reject ? 'hold' : 'verified';
    return JSON.stringify({ ...template, action,
      ...(action === 'challenge' && { edit: { package: 'widget', from: '1.0.1', to } }) });
  };
}

test('a failed patch leads to a tested minor fallback and a privately verified exact edit', async t => {
  const options = { ...await shift(t), complete: provider() };
  const { root } = await fixture(t);
  const api = services(root);
  const result = await runWatch(options, 1, api);
  assert.deepEqual(result.candidates, ['1.0.3', '1.2.0']);
  assert.deepEqual(result.trials.map(item => [item.version, item.exitCode]),
    [['1.0.1', 0], ['1.0.3', 5], ['1.2.0', 0]]);
  assert.equal(result.status, 'verified', result.reason);
  assert.equal(result.to, '1.2.0');
  assert.equal(result.calls, 3);
  assert.deepEqual(result.handoffs.map(h => h.role), ['observer', 'investigator', 'verifier']);
  assert.ok(result.handoffs.every(h => h.revision === result.testHash && h.runId === options.runId));
  const patch = join(options.directory, result.patch!);
  assert.equal((await stat(patch)).mode & 0o777, 0o600);
  assert.match(await readFile(patch, 'utf8'), /--- a\/package-lock.json/);
  assert.match(await readFile(join(root, 'demo/package.json'), 'utf8'), /1\.0\.1/);
});

test('resume restores a private rejection, refuses stale evidence and never repeats a dispatch', async t => {
  const options = { ...await shift(t), complete: provider('1.2.0', true) };
  const { root } = await fixture(t);
  const api = services(root);
  const result = await runWatch(options, 1, api);
  assert.equal(result.status, 'hold');
  assert.equal(result.handoffs.at(-1)?.action, 'hold');
  const { directory, runId } = options;
  await assert.rejects(stat(join(directory, 'watch.patch')), { code: 'ENOENT' });
  const file = join(directory, 'watch.json');
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.deepEqual(await readWatch(directory, runId, revision), result);
  assert.deepEqual(await runWatch(options, 1, api), result);
  assert.equal(api.installs.length, 3);
  await assert.rejects(readWatch(directory, runId, 'c'.repeat(40)));
  await writeFile(file, (await readFile(file, 'utf8')).replace('1.2.0', '9.9.9'));
  await assert.rejects(runWatch(options, 1, api));
  assert.equal(api.installs.length, 3);
});

test('only a comparable rejection saves calls. Changed releases and prior approvals get fresh review', async t => {
  const { root } = await fixture(t);
  const api = services(root);
  const prior = await runWatch({ ...await shift(t), complete: provider('1.2.0', true) }, 1, api);
  const previousRunId = prior.runId;
  const same = await runWatch({ ...await shift(t), previousRunId }, 1, api);
  assert.equal(same.previousRunId, previousRunId);
  assert.match(same.selection, /rejection/i);
  assert.equal(same.calls, 0);
  assert.equal(same.status, 'hold');
  assert.equal(api.installs.length, 6);

  const changed = services(root, '1.3.0');
  const fresh = await runWatch({ ...await shift(t), previousRunId, complete: provider('1.3.0') }, 1, changed);
  assert.match(fresh.selection, /reassess/i);
  assert.equal(fresh.status, 'verified');
  assert.equal(fresh.calls, 3);
  const later = await runWatch({ ...await shift(t), previousRunId: fresh.runId, complete: provider('1.3.0', true) }, 1, changed);
  assert.match(later.selection, /fresh/i);
  assert.equal(later.status, 'hold');
  assert.equal(later.calls, 3);
});

test('the later milestone retests exactly the verified edit once with no rediscovery or model calls', async t => {
  const options = { ...await shift(t), complete: provider() };
  const { root } = await fixture(t);
  const api = services(root);
  await runWatch(options, 1, api);
  const offline = { ...api, request: async (): Promise<Response> => assert.fail('Unexpected discovery') };
  const result = await runWatch(options, 5, offline);
  assert.equal(result.repeat?.confirmed, true);
  assert.equal(result.calls, 3);
  assert.equal(result.status, 'verified');
  assert.deepEqual(await runWatch(options, 5, offline), result);
  assert.deepEqual(api.installs, ['1.0.1', '1.0.3', '1.2.0', '1.0.1', '1.2.0']);
});

test('a changed regression withdraws the patch even when the new script exits zero', async t => {
  const options = { ...await shift(t), complete: provider() };
  const { root } = await fixture(t);
  const api = services(root);
  await runWatch(options, 1, api);
  await writeFile(join(root, 'demo/check.cjs'), 'process.exit(0)');
  const result = await runWatch(options, 5, api);
  assert.equal(result.repeat?.confirmed, false);
  assert.equal(result.status, 'hold');
  assert.equal(result.patch, undefined);
  await assert.rejects(stat(join(options.directory, 'watch.patch')), { code: 'ENOENT' });
  assert.deepEqual(await runWatch(options, 5, api), result);
});

test('a failed install cannot be hidden by a passing fallback or reported as verified', async t => {
  const options = await shift(t);
  const { root } = await fixture(t);
  const api = services(root);
  let attempts = 0;
  const result = await runWatch(options, 1, { ...api, install: async cwd => ++attempts === 2 ? 1 : api.install(cwd) });
  assert.deepEqual(result.trials.map(t => t.outcome), ['passed', 'inconclusive', 'passed']);
  assert.equal(result.status, 'hold');
  assert.equal(result.calls, 0);
  await assert.rejects(stat(join(options.directory, 'watch.patch')), { code: 'ENOENT' });
});

test('an uncertain dispatch is checkpointed before the request and is never retried', async t => {
  const options = await shift(t);
  const { root } = await fixture(t);
  const api = services(root);
  let pending: Awaited<ReturnType<typeof readWatch>>;
  const result = await runWatch({ ...options, complete: async () => {
    pending = await readWatch(options.directory, options.runId, revision);
    throw new Error('PRIVATE');
  } }, 1, api);
  assert.equal(pending?.calls, 1);
  assert.equal(pending?.status, 'hold');
  assert.equal(result.calls, 1);
  assert.equal(result.status, 'hold');
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
  assert.deepEqual(await runWatch(options, 1, api), result);
});
