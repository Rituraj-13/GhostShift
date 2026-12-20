import test from 'node:test';
import assert from 'node:assert/strict';
import { retryRead } from '../src/recovery.ts';
import { publicMain } from '../src/quality.ts';
import { readCloudGate } from '../src/cloud-gate.ts';

test('idempotent reads have bounded backoff and can recover from a transient nested cause', async () => {
  const delays: number[] = [], retries: number[] = [];
  let calls = 0;
  const read = async () => {
    if (++calls < 3) throw new TypeError('fetch failed', { cause: { code: 'EAI_AGAIN' } });
    return 'answer';
  };
  assert.equal(await retryRead(read, n => retries.push(n), async n => { delays.push(n); }), 'answer');
  assert.deepEqual(retries, [2, 3]);
  assert.deepEqual(delays, [100, 200]);
});

test('exhausted and permanent failures remain failures, including cancellation and malformed evidence', async () => {
  for (const [error, expected] of [
    [{ status: 503 }, 3], [{ name: 'TimeoutError' }, 3], [{ status: 404, cause: { status: 503 } }, 1],
    [{ name: 'AbortError', code: 'ETIMEDOUT' }, 1], [new SyntaxError(), 1], [new Error('stale'), 1],
  ] as const) {
    let calls = 0;
    await assert.rejects(retryRead(async () => { ++calls; throw error; }, undefined, async () => {}), e => e === error);
    assert.equal(calls, expected);
  }
});

test('GitHub retries an unavailable response and Cloud still stops on a stale revision', async () => {
  const sha = 'a'.repeat(40);
  let calls = 0;
  const revision = await publicMain(async () => ++calls === 1 ? new Response('', { status: 502 })
    : Response.json({ sha, commit: { tree: { sha } } }));
  assert.equal(revision.revision, sha);
  const replies = [new Response('', { status: 503 }),
    Response.json({ branches: [{ name: 'main', isMain: true }] }),
    Response.json({ analyses: [{ key: 'wrong', revision: 'b'.repeat(40) }] })];
  const gate = await readCloudGate('ghostshift', sha, 'eu', async () => replies.shift()!);
  assert.equal(gate.status, 'STALE');
  assert.equal(replies.length, 0);
});
