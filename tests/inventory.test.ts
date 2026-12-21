import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test, type TestContext } from 'node:test';
import { parseInventory, reviewRepository } from '../src/inventory.ts';

const workspace = 'packages/worker';
const dependency = '@test/lib';
const plan = { workspace, package: dependency };
const verify = { ...plan, testScript: 'test:ci' };
const manifest = {
  name: 'worker',
  scripts: { 'test:ci': 'node check.cjs', 'pretest:ci': 'exit 19', postinstall: 'exit 20' },
  dependencies: { [dependency]: '^1.0.0' },
};
const slot = 'node_modules/' + dependency;

async function setup(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'ghostshift-inventory-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, workspace), { recursive: true });
  await writeFile(join(dir, 'package.json'), JSON.stringify({
    private: true, workspaces: ['packages/*'], devDependencies: { build: 'https://token@example.com/project' },
  }));
  await writeFile(join(dir, workspace, 'package.json'), JSON.stringify(manifest));
  await writeFile(join(dir, 'package-lock.json'), JSON.stringify({
    lockfileVersion: 2,
    packages: { '': {}, [workspace]: manifest, [slot]: { version: '1.1.0' } },
  }));
  return dir;
}

const request: typeof fetch = async (url, init) => {
  assert.equal(url, 'https://registry.npmjs.org/%40test%2Flib');
  assert.equal(init?.credentials, 'omit');
  assert.equal(init?.redirect, 'error');
  return Response.json({ name: dependency, versions: {
    '1.1.0': {}, '1.0.9': {}, '1.1.1': {}, '1.1.2': {}, '1.1.3': { deprecated: 'old' },
    '1.2.0': {}, '1.3.0-beta.1': {}, '2.0.0': {},
  } });
};

test('inventory reads npm workspaces and hoisted pins offline, omitting credentials and script bodies', async t => {
  const dir = await setup(t);
  const report = await reviewRepository(dir, {}, { request: async () => assert.fail('unexpected request') });
  assert.equal(report.verdict, 'inventory');
  assert.equal(report.lockfileVersion, 2);
  assert.deepEqual(report.projects[1], {
    path: workspace, scripts: ['postinstall', 'pretest:ci', 'test:ci'],
    dependencies: [{ name: dependency, section: 'dependencies', spec: '^1.0.0', locked: '1.1.0' }],
  });
  assert.doesNotMatch(JSON.stringify(report), /token|check\.cjs/);
  assert.deepEqual(await readdir(dir), ['package-lock.json', 'package.json', 'packages']);
});

test('workspaces and script names use the same numeric order and distinguish equal numeric labels', async t => {
  const dir = await setup(t);
  for (const name of ['job10', 'job2', 'job02']) {
    const path = join(dir, 'packages', name);
    await mkdir(path);
    await writeFile(join(path, 'package.json'), JSON.stringify({
      name, scripts: { check10: 'exit 1', check2: 'exit 1', check02: 'exit 1' },
    }));
  }
  const { projects } = await reviewRepository(dir, {});
  assert.deepEqual(projects.map(p => p.path), ['.', 'packages/job02', 'packages/job2', 'packages/job10', workspace]);
  assert.deepEqual(projects[1].scripts, ['check02', 'check2', 'check10']);
});

test('selection uses explicit direct dependency and orders stable fixes before minor releases', async t => {
  const dir = await setup(t);
  const report = await reviewRepository(dir, plan, { request });
  assert.equal(report.verdict, 'planned');
  assert.deepEqual(report.candidates, ['1.1.2', '1.2.0']);
  assert.deepEqual(report.trials, []);
  for (const options of [{ package: dependency }, { ...plan, package: 'indirect' },
    { ...plan, testScript: 'missing' }, { ...plan, workspace: '../outside' }]) {
    const result = await reviewRepository(dir, options, { request: async () => assert.fail('unexpected request') });
    assert.equal(result.verdict, 'blocked');
  }
});

test('workspace paths and lockfiles cannot follow links or parents', async t => {
  const dir = await setup(t);
  await rm(join(dir, 'package-lock.json'));
  await symlink(join(dir, 'package.json'), join(dir, 'package-lock.json'));
  await assert.rejects(reviewRepository(dir));
  await rm(join(dir, 'package-lock.json'));
  await writeFile(join(dir, 'package.json'), JSON.stringify({ workspaces: ['../*'] }));
  await assert.rejects(reviewRepository(dir));
});

async function prepareTrials(t: TestContext) {
  const dir = await setup(t);
  await writeFile(join(dir, 'package.json'), JSON.stringify({ private: true, workspaces: ['packages/*'] }));
  await writeFile(join(dir, '.npmrc'), 'secret-auth=123');
  await writeFile(join(dir, workspace, '.env'), 'secret');
  await writeFile(join(dir, workspace, 'check.cjs'), `
    const { existsSync, writeFileSync } = require('node:fs');
    if (existsSync('.env') || existsSync('../../.npmrc') || existsSync('wrote')) process.exit(23);
    writeFileSync('wrote', 'trial');
    console.log('undisclosed test details');
    if (require('@test/lib/package.json').version === '1.1.2') process.exit(7);
  `);
  return dir;
}

// Only registry downloads and dependency installation are simulated. npm executes
// the declared test script and resolves the dependency from the disposable copy.
async function install(cwd: string, baseline: boolean) {
  const app = JSON.parse(await readFile(join(cwd, workspace, 'package.json'), 'utf8'));
  const path = join(cwd, 'package-lock.json');
  const lock = JSON.parse(await readFile(path, 'utf8'));
  const version = baseline ? lock.packages[slot].version : app.dependencies[dependency];
  if (!baseline) {
    lock.packages[slot].version = version;
    lock.packages[workspace].dependencies[dependency] = version;
    await writeFile(path, JSON.stringify(lock));
  }
  await mkdir(join(cwd, slot), { recursive: true });
  await writeFile(join(cwd, slot, 'package.json'), JSON.stringify({ name: dependency, version }));
  return 0;
}

test('actual npm scripts use isolated copies, skip pre-hooks and retry a failed upgrade', async t => {
  const dir = await prepareTrials(t);
  const patchDir = await mkdtemp(join(tmpdir(), 'ghostshift-patch-'));
  t.after(() => rm(patchDir, { recursive: true, force: true }));
  const patch = join(patchDir, 'changes.patch');
  const original = await readFile(join(dir, 'package-lock.json'), 'utf8');
  const report = await reviewRepository(dir, { ...verify, patch }, { request, install });
  assert.deepEqual(report.trials.map(t => [t.phase, t.version, t.outcome, t.exitCode]), [
    ['baseline', '1.1.0', 'passed', 0], ['candidate', '1.1.2', 'failed', 7], ['candidate', '1.2.0', 'passed', 0],
  ]);
  assert.equal(report.verdict, 'review');
  assert.equal(report.proposal?.to, '1.2.0');
  assert.equal(report.proposal?.spec, '^1.0.0');
  assert.equal(report.proposal?.from, '1.1.0');
  assert.match(report.testHash!, /^[a-f0-9]{64}$/u);
  assert.doesNotMatch(JSON.stringify(report), /undisclosed|secret/u);
  execFileSync('git', ['apply', '--check', patch], { cwd: dir });
  const text = await readFile(patch, 'utf8');
  assert.match(text, /--- a\/packages\/worker\/package.json/u);
  assert.match(text, /--- a\/package-lock.json/u);
  assert.equal(await readFile(join(dir, 'package-lock.json'), 'utf8'), original);
  assert.deepEqual(await readdir(join(dir, workspace)), ['.env', 'check.cjs', 'package.json']);
  assert.deepEqual(JSON.parse(await readFile(join(dir, workspace, 'package.json'), 'utf8')), manifest);
});

test('a missing install, failing baseline or unsafe snapshot never earns a proposal', async t => {
  const dir = await prepareTrials(t);
  const missing = await reviewRepository(dir, verify, { request, install: async () => 0 });
  assert.equal(missing.verdict, 'blocked');
  assert.equal(missing.trials[0].outcome, 'inconclusive');
  await writeFile(join(dir, workspace, 'check.cjs'), 'process.exit(8)');
  const failed = await reviewRepository(dir, verify, { request, install });
  assert.equal(failed.verdict, 'blocked');
  assert.equal(failed.trials.length, 1);
  assert.equal(failed.trials[0].exitCode, 8);
  await symlink(join(dir, '.npmrc'), join(dir, 'config'));
  const unsafe = await reviewRepository(dir, verify, { request, install });
  assert.equal(unsafe.verdict, 'blocked');
  assert.deepEqual(unsafe.trials, []);
});

test('CLI needs explicit scope for network and script execution', () => {
  assert.throws(() => parseInventory(['.', '--test-script', 'test']));
  assert.throws(() => parseInventory(['.', '--package', 'lib', '--patch', 'x']));
  assert.throws(() => parseInventory(['.', '--unknown']));
  assert.throws(() => parseInventory(['../']));
  assert.throws(() => parseInventory(['/']));
  assert.throws(() => parseInventory(['.ghostshift']));
  assert.equal(parseInventory(['examples/rollout']).root, join(process.cwd(), 'examples/rollout'));
  assert.throws(() => parseInventory(['.', '--package', 'one', '--package', 'two']));
  const { options } = parseInventory(['.', '--test-script', 'test', '--package', 'lib']);
  assert.equal(options.testScript, 'test');
  assert.equal(options.package, 'lib');
});

test('v3 workspace-local locks outrank hoisted entries, and tilde fallback stays within the minor', async t => {
  const dir = await setup(t);
  const app = { ...manifest, dependencies: { [dependency]: '~1.1.0' } };
  await writeFile(join(dir, workspace, 'package.json'), JSON.stringify(app));
  await writeFile(join(dir, 'package-lock.json'), JSON.stringify({
    lockfileVersion: 3, packages: {
      '': {}, [workspace]: app, [slot]: { version: '2.0.0' }, [workspace + '/' + slot]: { version: '1.1.0' },
    },
  }));
  const report = await reviewRepository(dir, plan, { request });
  assert.equal(report.projects[1].dependencies[0].locked, '1.1.0');
  assert.deepEqual(report.candidates, ['1.1.2', '1.1.1']);
  const bad = await reviewRepository(dir, plan, { request: async () => Response.json({ name: 'wrong', versions: {} }) });
  assert.equal(bad.verdict, 'blocked');
  assert.deepEqual(bad.trials, []);
});

test('unsafe local dependency paths and stale locks stop before npm installation', async t => {
  const dir = await prepareTrials(t);
  let installs = 0;
  const services = { request, install: async () => ++installs };
  for (const spec of ['file:../../outside', '2.2.1']) {
    await writeFile(join(dir, 'package.json'), JSON.stringify({
      workspaces: ['packages/*'], dependencies: { helper: spec },
    }));
    const result = await reviewRepository(dir, verify, services);
    assert.equal(result.verdict, 'blocked');
    assert.equal(result.trials.length, 0);
  }
  assert.equal(installs, 0);
});

test('a script that silently changes the release cannot establish a clean baseline', async t => {
  const dir = await prepareTrials(t);
  await writeFile(join(dir, workspace, 'check.cjs'), "require('node:fs').writeFileSync('package.json', '{}')");
  const result = await reviewRepository(dir, verify, { request, install });
  assert.equal(result.verdict, 'blocked');
  assert.equal(result.trials[0].exitCode, 0);
  assert.equal(result.trials[0].outcome, 'inconclusive');
  assert.equal(result.proposal, undefined);
});

test('local links and non-public registry pins never reach public release discovery', async t => {
  const dir = await setup(t);
  let lookups = 0;
  for (const extra of [{ link: true, resolved: workspace }, { resolved: 'https://private.invalid/lib' }]) {
    await writeFile(join(dir, 'package-lock.json'), JSON.stringify({
      lockfileVersion: 3, packages: { [slot]: { version: '1.1.0', ...extra } },
    }));
    const result = await reviewRepository(dir, plan, { request: async () => { lookups++; throw new Error(); } });
    assert.equal(result.verdict, 'blocked');
    assert.doesNotMatch(JSON.stringify(result), /private\.invalid/u);
  }
  assert.equal(lookups, 0);
});

test('only the selected workspace runs, and the script is part of the test identity', async t => {
  const dir = await prepareTrials(t);
  const child = join(dir, workspace, 'child');
  await mkdir(child);
  const script = 'test:extra';
  const app = { ...manifest, scripts: { ...manifest.scripts, [script]: 'node check.cjs' } };
  await writeFile(join(dir, workspace, 'package.json'), JSON.stringify(app));
  await writeFile(join(dir, 'package.json'), JSON.stringify({ workspaces: ['packages/*', workspace + '/child'] }));
  await writeFile(join(child, 'package.json'), JSON.stringify({
    name: 'unselected', scripts: { 'test:ci': 'exit 12', [script]: 'exit 13' },
  }));
  const lockPath = join(dir, 'package-lock.json');
  const lock = JSON.parse(await readFile(lockPath, 'utf8'));
  lock.packages[workspace + '/child'] = { name: 'unselected' };
  await writeFile(lockPath, JSON.stringify(lock));
  const first = await reviewRepository(dir, verify, { request, install });
  const second = await reviewRepository(dir, { ...verify, testScript: script }, { request, install });
  assert.equal(first.verdict, 'review');
  assert.equal(second.verdict, 'review');
  assert.notEqual(first.testHash, second.testHash);
});
