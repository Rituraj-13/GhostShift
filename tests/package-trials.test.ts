import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { projectPaths } from '../src/local.ts';
import { applyPackage, comparePackage, verifyPackage } from '../src/package-trials.ts';

test('signed offsets require a newer ms while ordinary offsets still work', async () => {
  const result = await comparePackage('ms');
  assert.equal(result.name, 'ms');
  assert.equal(result.from, '2.0.0');
  assert.equal(result.to, '2.1.3');
  assert.deepEqual(result.cases, [
    { label: 'Parse 1.5 minutes as 90000 ms', before: true, after: true },
    { label: 'Display zero as 0ms', before: true, after: true },
    { label: 'Parse -2s as -2000 ms', before: false, after: true },
    { label: 'Display -120000 ms as -2m', before: false, after: true },
  ]);
  assert.equal(result.eligible, true);
  const testFile = await readFile(new URL('examples/ms/regression.mjs', projectPaths().root));
  assert.equal(result.testHash, createHash('sha256').update(testFile).digest('hex'));
});

test('bytes changes no observed behavior for memory readings, so keep the current pin', async () => {
  const result = await comparePackage('bytes');
  assert.equal(result.name, 'bytes');
  assert.equal(result.from, '3.0.0');
  assert.equal(result.to, '3.1.2');
  assert.deepEqual(result.cases, [
    { label: 'Parse 1.5 MB as 1572864 bytes', before: true, after: true },
    { label: 'Display zero as 0B', before: true, after: true },
    { label: 'Display -1536 bytes as -1.5KB', before: true, after: true },
    { label: 'Reject non-finite readings', before: true, after: true },
  ]);
  assert.equal(result.eligible, false);
  assert.match(result.reason, /both versions passed/i);
});

async function privateFolder(t: TestContext) {
  const folder = await mkdtemp(join(tmpdir(), 'ghostshift-trial-test-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  return folder;
}

const edit = { package: 'ms', from: '2.0.0', to: '2.1.3' };

test('application saves both isolated releases with matching locks, unchanged tests and private files', async t => {
  const folder = await privateFolder(t);
  const trial = await comparePackage('ms');
  await applyPackage(folder, trial, edit);
  const { root } = projectPaths();
  const manifest = await readFile(new URL('examples/ms/package.json', root), 'utf8');
  const tracked = JSON.parse(manifest).dependencies.ms;
  assert.ok(['2.0.0', '2.1.3'].includes(tracked));
  const lock = JSON.parse(await readFile(new URL('package-lock.json', root), 'utf8'));
  for (const version of ['2.0.0', '2.1.3']) {
    const dir = join(folder, 'ms', version);
    assert.equal((await stat(dir)).mode & 0o777, 0o700);
    assert.equal((await stat(join(dir, 'package.json'))).mode & 0o777, 0o600);
    assert.equal(await readFile(join(dir, 'package.json'), 'utf8'), manifest.replace(tracked, version));
    const file = await readFile(join(dir, 'regression.mjs'));
    assert.equal(createHash('sha256').update(file).digest('hex'), trial.testHash);
    const local = JSON.parse(await readFile(join(dir, 'package-lock.json'), 'utf8'));
    assert.deepEqual(local.packages[''].dependencies, { ms: version });
    const entry = local.packages['node_modules/ms'];
    assert.equal(entry.version, version);
    assert.equal(entry.integrity, lock.packages['node_modules/ms-' + version.replaceAll('.', '')].integrity);
    const installed = JSON.parse(await readFile(join(dir, 'node_modules/ms/package.json'), 'utf8'));
    assert.equal(installed.version, version);
  }
  await applyPackage(folder, trial, edit);
  await verifyPackage(folder, trial);
  assert.equal(await readFile(new URL('examples/ms/package.json', root), 'utf8'), manifest);
});

test('only the measured edit is allowed and incomplete or ineligible evidence cannot publish', async t => {
  const folder = await privateFolder(t);
  const trial = await comparePackage('ms');
  await assert.rejects(verifyPackage(folder, trial), /Missing package copies/);
  for (const change of [{ package: 'bytes' }, { from: '2.0.1' }, { to: '^2.1.3' }, { path: 'package.json' }]) {
    await assert.rejects(applyPackage(folder, trial, { ...edit, ...change }), /Unexpected package edit/);
  }
  for (const change of [
    { cases: [] }, { cases: trial.cases.slice(1) }, { testHash: 'stale' },
    { cases: trial.cases.map(row => ({ ...row, before: true })) },
  ]) {
    await assert.rejects(applyPackage(folder, { ...trial, ...change }, edit), /Invalid package evidence/);
  }
  const hold = await comparePackage('bytes');
  const proposal = { package: 'bytes', from: hold.from, to: hold.to };
  await assert.rejects(applyPackage(folder, hold, proposal), /Invalid package evidence/);
  await assert.rejects(applyPackage(folder, { ...hold, eligible: true }, proposal), /Invalid package evidence/);
  await assert.rejects(comparePackage('../ms' as 'ms'), /Unsupported package/);
  assert.deepEqual(await readdir(folder), []);
});

test('verification rejects altered files or links without running, replacing or repairing saved code', async t => {
  const folder = await privateFolder(t);
  const trial = await comparePackage('ms');
  await applyPackage(folder, trial, edit);
  const dir = join(folder, 'ms', '2.1.3');
  const saved = join(dir, 'regression.mjs');
  const source = await readFile(saved);
  const changed = "import { writeFileSync } from 'node:fs'; writeFileSync('unexpected', 'ran');";
  await writeFile(saved, changed);
  await assert.rejects(verifyPackage(folder, trial), /Changed package contents/);
  await assert.rejects(applyPackage(folder, trial, edit), /Changed package contents/);
  assert.equal(await readFile(saved, 'utf8'), changed);
  assert.ok(!(await readdir(dir)).includes('unexpected'));
  await writeFile(saved, source);
  const lock = join(folder, 'ms', '2.0.0', 'package-lock.json');
  await rm(lock);
  await symlink(join(dir, 'package-lock.json'), lock);
  await assert.rejects(verifyPackage(folder, trial), /Changed package contents|Unsafe package file/);
});

test('an altered example or changed installed code cannot supply a new comparison', async t => {
  // Exercise the public command's inputs in a separate checkout without changing
  // the sources or installed dependencies shared by other running tests.
  const root = fileURLToPath(projectPaths().root);
  const dir = await mkdtemp(join(root, '.ghostshift-test-install-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const files = ['src', 'examples/ms', 'node_modules/ms-200', 'node_modules/ms-213', 'package.json', 'package-lock.json'];
  for (const file of files) await cp(join(root, file), join(dir, file), { recursive: true });
  const copy = await import(pathToFileURL(join(dir, 'src/package-trials.ts')).href);
  const app = join(dir, 'examples/ms/package.json');
  const manifest = JSON.parse(await readFile(app, 'utf8'));
  const expected = await comparePackage('ms');
  for (const pin of ['2.0.0', '2.1.3', '^2.1.3', '2.1.2']) {
    manifest.dependencies.ms = pin;
    await writeFile(app, JSON.stringify(manifest));
    if (pin === '2.0.0' || pin === '2.1.3') assert.deepEqual(await copy.comparePackage('ms'), expected);
    else await assert.rejects(copy.comparePackage('ms'), /Unexpected example manifest/);
  }
  manifest.dependencies.ms = '2.1.3';
  manifest.scripts.postinstall = 'echo unexpected';
  await writeFile(app, JSON.stringify(manifest));
  await assert.rejects(copy.comparePackage('ms'), /Unexpected example manifest/);
  await cp(join(root, 'examples/ms/package.json'), app);
  for (const file of ['node_modules/ms-200/index.js', 'examples/ms/regression.mjs']) {
    await writeFile(join(dir, file), '// missing implementation');
    await assert.rejects(copy.comparePackage('ms'), /Unrecognized package release|Changed regression/);
    await cp(join(root, file), join(dir, file));
  }
  assert.deepEqual(await copy.comparePackage('ms'), await comparePackage('ms'));
});
