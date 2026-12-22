import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const folder = 'runs/night-shift-2026/';
const records = ['Morning-brief.pdf', 'night.jsonl', 'verification.json'];

test('the public evidence matches the release and covers all 360 minutes of one live shift', () => {
  const manifest = records.map(name => {
    const hash = createHash('sha256').update(readFileSync(folder + name)).digest('hex');
    return hash + '  ' + name + '\n';
  }).join('');
  assert.equal(readFileSync(folder + 'SHA256SUMS', 'utf8'), manifest);
  assert.ok(manifest.includes('11c4cbdd106aa11a11e7ad78ef0c146bdac4f8b43f06c9d01b52d79d1f2ce5fe  night.jsonl'));
  const summary = JSON.parse(readFileSync(folder + 'verification.json', 'utf8'));
  const rows = readFileSync(folder + 'night.jsonl', 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.ok(rows.every(row => row.mode === 'live' && row.runId === summary.run));
  const samples = rows.filter(row => row.event === 'endurance');
  assert.deepEqual(samples.map(row => row.minute), Array.from({ length: 360 }, (_, i) => i + 1));
  assert.equal(samples.at(-1).calls, summary.operations);
  assert.equal(samples.at(-1).elapsedMs, summary.elapsedMs);
  assert.equal(rows.at(-1).event, 'complete');
  assert.equal(rows.at(-1).status, 'verified');
});

test('only the reviewed files are tracked under runs and new private output stays ignored', {
  skip: !existsSync('.git'),
}, () => {
  const expected = [...records, 'README.md', 'SHA256SUMS'].sort().map(name => folder + name);
  const tracked = execFileSync('git', ['ls-files', '--', 'runs'], { encoding: 'utf8' });
  assert.deepEqual(tracked.trim().split('\n'), expected);
  const hidden = ['runs/other/night.jsonl', folder + 'raw.json', '.ghostshift/runs/shift/report.html', 'GhostShift.mp4'];
  const ignored = execFileSync('git', ['check-ignore', '--no-index', '--stdin'], {
    encoding: 'utf8', input: [...expected, ...hidden].join('\n') + '\n',
  });
  assert.deepEqual(ignored.trim().split('\n'), hidden);
});
