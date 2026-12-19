import assert from 'node:assert/strict';
import { test } from 'node:test';
import { publicMain } from '../src/quality.ts';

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
