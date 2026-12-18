import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { setImmediate as turn } from 'node:timers/promises';
import { runQueue } from './queue.mjs';

const success = new AbortController();
const failure = new AbortController();
const pre = new AbortController();
const active = new AbortController();
const inspect = [success, failure, pre, active].map(({ signal }) => {
  let calls = 0;
  const caller = () => { calls++; };
  signal.addEventListener('abort', caller);
  return () => {
    const listeners = getEventListeners(signal, 'abort');
    assert.ok(listeners.includes(caller));
    assert.equal(calls, Number(signal.aborted));
    return listeners.length - 1;
  };
});

const mapperError = new Error('job failed');
await assert.rejects(runQueue([() => { throw mapperError; }], failure.signal),
  error => error === mapperError);

const preReason = new Error('cancelled before submission');
pre.abort(preReason);
let started = false;
await assert.rejects(runQueue([() => { started = true; }], pre.signal),
  error => error === preReason);
assert.equal(started, false);

// Cancel one queue while another is still running and finishing out of order.
const release = Promise.withResolvers();
const entered = Promise.withResolvers();
const ordered = runQueue([
  async () => { await release.promise; return 'first'; },
  () => 'second',
  () => 'third',
], success.signal);
const pending = runQueue([async () => {
  entered.resolve();
  await release.promise;
}], active.signal);
await entered.promise;
const activeReason = new Error('cancelled in progress');
active.abort(activeReason);
await assert.rejects(pending, error => error === activeReason);
assert.equal(success.signal.aborted, false);
release.resolve();
assert.deepEqual(await ordered, ['first', 'second', 'third']);

await turn();
const retained = inspect.map(check => check());
if (retained.some(count => count !== 0)) process.exitCode = 1;
console.log(JSON.stringify({ functional: true, retained }));
