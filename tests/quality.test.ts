import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assessQuality, publicMain, quality } from '../src/quality.ts';

test('quality check obtains the public main commit and its exact tree without GitHub credentials', async () => {
  const sha = 'b'.repeat(40);
  const tree = 'd'.repeat(40);
  const result = await publicMain(async (url, init) => {
    assert.equal(url, 'https://api.github.com/repos/Rituraj-13/GhostShift/commits/main');
    assert.equal(init?.credentials, 'omit');
    assert.equal(init?.redirect, 'error');
    assert.equal(new Headers(init?.headers).has('authorization'), false);
    return Response.json({ sha, commit: { tree: { sha: tree } } });
  });
  assert.deepEqual(result, { revision: sha, tree });
});

test('ambiguous or missing GitHub evidence never supplies a revision', async () => {
  for (const body of [null, {}, { sha: 'a'.repeat(40) }, { sha: 'main', commit: { tree: { sha: 'a'.repeat(40) } } }]) {
    await assert.rejects(publicMain(async () => Response.json(body)), /Invalid GitHub commit/);
  }
  await assert.rejects(publicMain(async () => new Response('unavailable', { status: 403 })), /unavailable/);
});

const revision = '0'.repeat(39) + 'a';
const publicTree = '1'.repeat(40);
const project = 'demo:ghostshift';
const forged = '\r\nFORGED\u001b[0m\u2028';

function offline(status: string, sha = revision) {
  const output: string[] = [];
  const replies = [
    { sha, commit: { message: forged, tree: { sha: publicTree } } },
    { branches: [{ name: 'main', isMain: true }] },
    { analyses: [{ key: 'AY_1-test', revision, date: 'FORGED\r\n' }] },
    { projectStatus: { status, reason: forged } },
  ];
  const options = {
    project, region: 'us',
    request: async () => Response.json(replies.shift()),
    checkBinding: async () => ({ ready: true, project, reason: forged, detail: forged }),
    checkCheckout: (value: string) => value === publicTree,
    write: (text: string) => { output.push(text); },
  };
  return { options, output };
}

test('quality JSON contains one document with exact public IDs and only known evidence fields', async () => {
  const { options, output } = offline('OK');
  assert.equal(await quality(['--json'], options), 0);
  assert.equal(output.length, 1);
  assert.equal(output[0].split('\n').length, 2);
  assert.doesNotMatch(output[0], /FORGED/);
  assert.deepEqual(JSON.parse(output[0]), {
    ok: true, repository: 'Rituraj-13/GhostShift', project, region: 'us',
    main: { revision, tree: publicTree }, matches: true,
    gate: { ok: true, project, revision, url: 'https://sonarqube.us/dashboard?id=demo%3Aghostshift',
      analysisId: 'AY_1-test', status: 'OK', reason: 'The gate passed on main for the requested commit' },
    vortex: { required: false, ready: true, project, reason: 'Vortex is ready' },
  });
});

test('unavailable and mismatched Vortex stay visible and only block strict mode', async () => {
  for (const [checkBinding, reason] of [
    [async () => ({ ready: true, project: 'other' + forged, reason: forged }), 'Vortex project mismatch'],
    [async () => ({ ready: false, project: null, reason: 'Vortex is disabled' }), 'Vortex is disabled'],
    [async () => ({ ready: false, project: null, reason: 'Vortex is not configured' }), 'Vortex is not configured'],
    [async () => ({ ready: false, project: forged, reason: forged }), 'Vortex status unavailable'],
    [async () => { throw new Error(forged); }, 'Vortex status unavailable'],
    [() => { throw new Error(forged); }, 'Vortex status unavailable'],
  ] as const) {
    for (const required of [false, true]) {
      const { options, output } = offline('OK');
      const args = required ? ['--json', '--require-vortex'] : ['--json'];
      assert.equal(await quality(args, { ...options, checkBinding }), required ? 1 : 0);
      assert.doesNotMatch(output[0], /FORGED/);
      const report = JSON.parse(output[0]);
      assert.equal(report.ok, !required);
      assert.deepEqual(report.vortex, { required, ready: false, project: null, reason });
    }
  }
});

test('strict mode accepts the expected binding and reports the same evidence as preflight', async () => {
  const { options, output } = offline('OK');
  const report = await assessQuality({ ...options, requireVortex: true });
  assert.equal(report.ok, true);
  assert.equal(report.vortex.required, true);
  assert.equal(output.length, 0);
  const cli = offline('OK');
  assert.equal(await quality(['--require-vortex', '--json'], cli.options), 0);
  assert.deepEqual(JSON.parse(cli.output[0]), report);
});

test('text identifies Vortex as optional by default and required on request', async () => {
  const checkBinding = async () => ({ ready: false, project: null, reason: 'Vortex is disabled' });
  const normal = offline('OK');
  assert.equal(await quality([], { ...normal.options, checkBinding }), 0);
  assert.match(normal.output[0], /Tirion Vortex \(optional\) · Vortex is disabled/);
  assert.match(normal.output[0], /Integration checks · passed/);
  const strict = offline('OK');
  assert.equal(await quality(['--require-vortex'], { ...strict.options, checkBinding }), 1);
  assert.match(strict.output[0], /Tirion Vortex \(required\) · Vortex is disabled/);
});

test('Vortex never substitutes for the exact main analysis, gate or clean checkout', async () => {
  for (const requireVortex of [false, true]) {
    const stale = await assessQuality({ ...offline('OK', 'b'.repeat(40)).options, requireVortex });
    assert.equal(stale.gate?.status, 'STALE');
    assert.equal(stale.ok, false);
    for (const status of ['NONE', 'ERROR', 'WARN']) {
      const failed = await assessQuality({ ...offline(status).options, requireVortex });
      assert.equal(failed.ok, false);
      assert.equal(failed.gate?.status, status);
    }
    for (const checkCheckout of [() => false, () => { throw new Error(forged); }]) {
      const dirty = await assessQuality({ ...offline('OK').options, checkCheckout, requireVortex });
      assert.equal(dirty.gate?.ok, true);
      assert.equal(dirty.matches, false);
      assert.equal(dirty.ok, false);
      assert.doesNotMatch(JSON.stringify(dirty), /FORGED/);
    }
  }
});

test('invalid flags and settings fail before any service check', async t => {
  const { options, output } = offline('OK');
  const request = t.mock.fn(options.request);
  const checkBinding = t.mock.fn(options.checkBinding);
  const stderr = t.mock.method(console, 'error', () => {});
  const probes = { ...options, request, checkBinding };
  for (const args of [['--json', '--json'], ['--require-vortex', '--require-vortex'], ['--json', '--unknown'],
    ['--require-vortex=false'], ['--skip-sonar'], [forged]]) {
    assert.equal(await quality(args, probes), 2);
  }
  for (const settings of [{ project: forged }, { region: 'invalid' }]) {
    assert.equal(await quality([], { ...probes, ...settings }), 2);
    await assert.rejects(assessQuality({ ...probes, ...settings }), /SONAR_PROJECT_KEY/);
  }
  for (const call of stderr.mock.calls) {
    assert.match(call.arguments[0], /Usage: .*--require-vortex/);
    assert.doesNotMatch(call.arguments[0], /FORGED/);
  }
  assert.equal(output.length, 0);
  assert.equal(request.mock.callCount(), 0);
  assert.equal(checkBinding.mock.callCount(), 0);
});

test('quality text keeps a baseline incomplete and rejects injected status lines', async () => {
  for (const [status, expected] of [['NONE', 'NONE'], ['OK' + forged, 'MISSING']]) {
    const { options, output } = offline(status);
    assert.equal(await quality([], options), 1);
    assert.ok(output[0].includes(`main · ${revision}`));
    assert.ok(output[0].includes(`SonarQube Cloud · ${expected} ·`));
    assert.match(output[0], /Integration checks · incomplete\n$/);
    assert.doesNotMatch(output[0], /FORGED/);
    assert.equal(output[0].split('\n').length, 6);
  }
});

test('an injected GitHub revision blocks checkout and cloud checks', async t => {
  const { options, output } = offline('OK', revision + forged);
  const calls = t.mock.fn(options.request);
  const checkout = t.mock.fn(options.checkCheckout);
  assert.equal(await quality(['--json'], { ...options, request: calls, checkCheckout: checkout }), 1);
  assert.equal(calls.mock.callCount(), 1);
  assert.equal(checkout.mock.callCount(), 0);
  assert.equal(JSON.parse(output[0]).main, null);
  assert.equal(JSON.parse(output[0]).gate, null);
  assert.doesNotMatch(output[0], /FORGED/);
});
