import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { trackedExample } from '../src/examples.ts';
import { projectPaths } from '../src/local.ts';
import { verifySample, previewSamples } from '../src/sample.ts';

async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'ghostshift-queue-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('pre-proposal tests leave only the original copy and agree with the authorized trial', async t => {
  const folder = await fixture(t);
  const before = await verifySample(folder, '7.0.2');
  const previews = await previewSamples(folder);
  assert.deepEqual(await readdir(folder), ['7.0.2']);
  assert.deepEqual(previews.map(r => r.version), ['7.0.3', '7.0.5', '7.0.6']);
  assert.ok(previews.every(r => r.testHash === before.testHash && r.functional));
  assert.deepEqual(previews.map(r => r.clean), [false, false, true]);
  assert.deepEqual(previews.at(-1), await verifySample(folder, '7.0.6'));
});

test('only 7.0.6 cleans up all four queue paths with the unchanged regression', async t => {
  const folder = await fixture(t);
  const { root } = projectPaths();
  const tracked = await readFile(new URL('examples/queue/package.json', root), 'utf8');
  const pin = JSON.parse(tracked).dependencies['p-map'];
  assert.ok(['7.0.2', '7.0.6'].includes(pin));
  const regression = await readFile(new URL('examples/queue/regression.mjs', root));
  const testHash = createHash('sha256').update(regression).digest('hex');
  const lock = JSON.parse(await readFile(new URL('package-lock.json', root), 'utf8'));
  for (const [version, retained] of [
    ['7.0.2', [1, 1, 1, 1]],
    ['7.0.3', [0, 0, 1, 0]],
    ['7.0.5', [0, 0, 1, 0]],
    ['7.0.6', [0, 0, 0, 0]],
  ] as const) {
    const result = await verifySample(folder, version);
    const dir = join(folder, version);
    const manifest = await readFile(join(dir, 'package.json'), 'utf8');
    assert.equal(manifest, tracked.replace(pin, version));
    assert.deepEqual(result, {
      version, retained, functional: true, clean: version === '7.0.6', testHash,
      manifestHash: createHash('sha256').update(manifest).digest('hex'),
    });
    const local = JSON.parse(await readFile(join(dir, 'package-lock.json'), 'utf8'));
    assert.equal(local.lockfileVersion, 3);
    assert.deepEqual(local.packages[''].dependencies, { 'p-map': version });
    const entry = local.packages['node_modules/p-map'];
    assert.equal(entry.version, version);
    assert.equal(entry.integrity, lock.packages['node_modules/pmap-' + version.replaceAll('.', '')].integrity);
  }
});

test('only the original and verified queue manifests can supply calibration inputs', async () => {
  const raw = await readFile(new URL('examples/queue/package.json', projectPaths().root), 'utf8');
  const app = JSON.parse(raw);
  for (const pin of ['7.0.2', '7.0.6']) {
    app.dependencies['p-map'] = pin;
    assert.deepEqual(trackedExample('p-map', JSON.stringify(app)), app);
  }
  const verify = () => trackedExample('p-map', JSON.stringify(app));
  for (const pin of ['7.0.3', '7.0.5', '^7.0.6']) {
    app.dependencies['p-map'] = pin;
    assert.throws(verify, /Unexpected example manifest/);
  }
  app.dependencies['p-map'] = '7.0.6';
  app.scripts.postinstall = 'echo unexpected';
  assert.throws(verify, /Unexpected example manifest/);
});

test('sample rejects unknown pins, symlinks and changed copies on resume', async t => {
  const folder = await fixture(t);
  for (const pin of ['7.0.4', '^7.0.6', '706', '../7.0.2']) {
    await assert.rejects(verifySample(folder, pin), /Unsupported sample version/);
  }
  assert.deepEqual(await readdir(folder), []);
  const first = await verifySample(folder, '7.0.6');
  assert.deepEqual(await verifySample(folder, '7.0.6'), first);
  await symlink(join(folder, '7.0.6'), join(folder, '7.0.5'));
  await assert.rejects(verifySample(folder, '7.0.5'), /Unsafe sample directory/);
  await writeFile(join(folder, '7.0.6/regression.mjs'), 'throw new Error("changed");');
  await assert.rejects(verifySample(folder, '7.0.6'), /Sample changed/);
});
