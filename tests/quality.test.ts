import assert from 'node:assert/strict';
import { test } from 'node:test';
import { publicMain, quality } from '../src/quality.ts';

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
    vortex: { ready: true, project, reason: 'Vortex is ready' },
  });
});

test('a passing gate still needs a ready binding for the exact project', async () => {
  const { options, output } = offline('OK');
  const checkBinding = async () => ({ ready: true, project: 'other' + forged, reason: forged });
  assert.equal(await quality(['--json'], { ...options, checkBinding }), 1);
  assert.doesNotMatch(output[0], /FORGED/);
  assert.deepEqual(JSON.parse(output[0]).vortex, { ready: false, project: null, reason: 'Vortex project mismatch' });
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
