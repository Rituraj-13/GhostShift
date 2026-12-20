import assert from 'node:assert/strict';
import { test } from 'node:test';
import semver from 'semver';

// Select the newest stable worker that supports the production job format.
const candidates = ['2.8.1', '2.10.0-rc.1', '2.9.0', '3.0.0'];
test('select a stable release inside the supported window', () => {
  assert.equal(semver.maxSatisfying(candidates, '^2.8.1'), '2.9.0');
  assert.equal(semver.maxSatisfying(candidates, '~2.8.0'), '2.8.1');
});

test('skip unsupported or prerelease workers', () => {
  assert.equal(semver.maxSatisfying(candidates, '^1.0.0'), null);
  assert.equal(semver.satisfies('2.10.0-rc.1', '^2.8.1'), false);
});
