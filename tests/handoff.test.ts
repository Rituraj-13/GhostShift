import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { projectPaths } from '../src/local.ts';

const root = fileURLToPath(projectPaths().root);

// Interrupt just after the private checkpoint rename, before the agent returns.
// The subprocess has no HOME, credentials or network provider.
const bridge = `
  export const vortex = async () => ({ready:false, project:null, reason:'disabled'});
  export async function complete(prompt) {
    console.error('fixture dispatch');
    const template = JSON.parse(prompt.split('Template: ')[1].split('\\n')[0]);
    const action = template.evidenceIds.includes('sonar-main') ? template.action.split(' ')[0] : 'stop';
    if ('edit' in template) template.edit = template.findingId === 'queue-abort'
      ? {package:'p-map', from:'7.0.2', to:'7.0.6'} : {package:'ms', from:'2.0.0', to:'2.1.3'};
    const text = JSON.stringify({...template, action, justification:'fixture stopped', uncertainty:'fixture'});
    return {text, receipt:{sessionId:'sess_0123456789abcdef', requests:1, inputTokens:23, extra:'private diagnostics'}};
  }
`;

function shift(args: string[], interrupt = false, diagnostic?: string) {
  const pulses = `
    export async function runEndurance(folder, seconds, progress) {
      for (let batches = 1; batches <= ${interrupt ? 20 : 21}; batches++) {
        progress({batches, elapsedMs:batches * 1000, peakRssBytes:10000000});
      }
    }
    export function verifyEndurance() { throw Error('No complete interval'); }
  `;
  const preload = `
    import fs from 'node:fs/promises';
    import { registerHooks, syncBuiltinESMExports } from 'node:module';
    registerHooks({load(url, context, next) {
      if (url.endsWith('/src/endurance.ts')) return {shortCircuit:true, format:'module', source:${JSON.stringify(pulses)}};
      if (!url.endsWith('/src/tirion.ts')) return next(url, context);
      return {shortCircuit:true, format:'module', source:${JSON.stringify(bridge)}};
    }});
    const rename = fs.rename;
    fs.rename = async (from, to) => {
      await rename(from, to);
      if (!${interrupt} || !to.endsWith('/state.json')) return;
      const raw = await fs.readFile(to, 'utf8');
      const {decision:d} = JSON.parse(JSON.parse(raw).payload);
      if (d.calls === ${diagnostic ? 4 : 1} && d.handoffs.length + (d.portfolio?.reviews.length ?? 0) < d.calls) {
        if (d.receipts.length === d.calls) process.exit(87);
        await fs.writeFile(to + '.unanswered', raw, {mode:0o600});
      }
    };
    syncBuiltinESMExports();
  `;
  const command = diagnostic ? ['--input-type=module', '--eval', `
    import { startMonitoredShift } from './src/maintenance.ts';
    import { launch } from './src/cli.ts';
    console.log(JSON.stringify(await startMonitoredShift('${diagnostic}', 'live-diagnostic', launch, {
      signal: { revision: 'a'.repeat(40), analysisId: 'test', total: 0, items: [],
        action: 'proceed', reason: 'No unresolved issues on main' },
      refresh: async () => {}, restore() {}, batch() {}, stage() {},
    }, ${!interrupt})));
  `] : ['src/cli.ts', 'shift', '--local', '--json', ...args];
  return spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(preload), ...command], {
    cwd: root, env: { LANG: 'C', TZ: 'UTC' }, encoding: 'utf8', timeout: 90_000,
  });
}

test('a returned handoff survives interruption at the last budgeted call and uncertain dispatches stay blocked', async t => {
  const first = shift(['--max-calls', '1'], true);
  const id = first.stderr.match(/Shift ID: ([a-f0-9-]+)/)?.[1];
  assert.ok(id, first.stderr);
  const folder = join(root, '.ghostshift', 'shifts', id);
  const path = join(folder, 'state.json');
  const raw = await readFile(path, 'utf8');
  const { decision } = JSON.parse(JSON.parse(raw).payload);
  t.after(async () => {
    for (const dir of [folder, join(root, '.ghostshift', 'runs', id), join(root, '.ghostshift', decision.calibrationRunId)]) {
      await rm(dir, { recursive: true, force: true });
    }
  });
  assert.equal(first.status, 87, first.stderr);
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.doesNotMatch(raw, /private diagnostics|0123456789abcdef|Template: /);
  assert.equal(decision.handoffs.length, 0);
  const resume = () => {
    const result = shift(['--resume', id]);
    assert.doesNotMatch(result.stderr, /fixture dispatch/);
    assert.equal(result.status, 1, result.stderr);
    const d = JSON.parse(result.stdout);
    assert.equal(d.calls, 1);
    assert.equal(d.status, 'blocked');
    return d;
  };
  const replay = resume();
  assert.equal(replay.handoffs[0].justification, 'fixture stopped');
  assert.deepEqual(replay.receipts, [{stage:'observe', sessionPrefix:'sess_0123456789', requests:1, inputTokens:23}]);
  const changed = JSON.parse(JSON.parse(raw).payload);
  changed.reply.handoff.justification = 'different reply';
  const payload = JSON.stringify(changed);
  await writeFile(path, JSON.stringify({ payload, sha256: createHash('sha256').update(payload).digest('hex') }));
  assert.equal(resume().handoffs.length, 0);
  await writeFile(path, await readFile(path + '.unanswered'));
  const blocked = resume();
  assert.equal(blocked.handoffs.length, 0);
  assert.match(blocked.reason, /new budget/i);
});

test('a diagnostic can finish applying a package reply without repeating it or borrowing worker time', async t => {
  const id = randomUUID();
  const first = shift([], true, id);
  const folder = join(root, '.ghostshift', 'shifts', id);
  const raw = await readFile(join(folder, 'state.json'), 'utf8');
  const { decision } = JSON.parse(JSON.parse(raw).payload);
  t.after(async () => {
    for (const dir of [folder, join(root, '.ghostshift', 'runs', id), join(root, '.ghostshift', decision.calibrationRunId)]) {
      await rm(dir, { recursive: true, force: true });
    }
  });
  assert.equal(first.status, 87, first.stderr);
  assert.equal(decision.portfolio.samples, 20);
  assert.equal(decision.portfolio.reviews.length, 0);
  const second = shift([], false, id);
  assert.equal(second.status, 0, second.stderr);
  assert.doesNotMatch(second.stderr, /fixture dispatch/);
  const d = JSON.parse(second.stdout);
  assert.equal(d.status, 'incomplete');
  assert.equal(d.portfolio.samples, 21);
  assert.equal(d.portfolio.reviews[0].status, 'accepted');
  assert.equal(d.portfolio.reviews[0].confirmed, false);
  assert.equal(d.calls, 4);
  assert.deepEqual(d.receipts.map((r: {stage: string}) => r.stage), ['observe', 'investigate', 'authorize', 'ms']);
});
