import assert from 'node:assert/strict';
import test from 'node:test';
import { readCloudGate } from '../src/cloud-gate.ts';

const project = 'demo:ghostshift';
const revision = 'a'.repeat(40);
const main = { name: 'main', isMain: true, status: { qualityGateStatus: 'OK' } };
const branches = { branches: [{ name: 'next', isMain: false }, main] };
const analysis = { key: 'AY-1_test', revision, date: '2026-12-18T12:30:00+0000' };
const latest = { analyses: [analysis] };
const gate = { projectStatus: { status: 'OK', conditions: [{ status: 'OK' }], ignoredConditions: false } };

function responses(...bodies: unknown[]) {
  const calls: { url: string; options?: RequestInit }[] = [];
  const request: typeof fetch = async (input, options) => {
    calls.push({ url: String(input), options });
    const body = bodies.shift();
    if (body instanceof Error) throw body;
    return body instanceof Response ? body : Response.json(body);
  };
  return { request, calls };
}

for (const [region, origin] of [['eu', 'https://sonarcloud.io'], ['us', 'https://sonarqube.us']] as const) {
  test(`public ${region} lookup pins the latest main gate to the approved analysis without credentials`, async () => {
    const { calls, request } = responses(branches, latest, gate);
    const result = await readCloudGate(project, revision, region, request);
    assert.equal(result.ok, true);
    assert.equal(result.status, 'OK');
    assert.equal(result.project, project);
    assert.equal(result.revision, revision);
    assert.equal(result.url, `${origin}/dashboard?id=demo%3Aghostshift`);
    assert.equal(result.analysisId, analysis.key);
    assert.equal(result.analyzedAt, '2026-12-18T12:30:00.000Z');
    assert.deepEqual(calls.map(call => call.url), [
      `${origin}/api/project_branches/list?project=demo%3Aghostshift`,
      `${origin}/api/project_analyses/search?project=demo%3Aghostshift&branch=main&ps=1`,
      `${origin}/api/qualitygates/project_status?analysisId=AY-1_test`,
    ]);
    for (const { options } of calls) {
      assert.ok(options);
      assert.equal(options.method, 'GET');
      assert.equal(options.redirect, 'error');
      assert.equal(options.credentials, 'omit');
      assert.equal(options.headers, undefined);
      assert.equal(options.body, undefined);
      assert.ok(options.signal instanceof AbortSignal);
    }
  });
}

test('invalid inputs never reach a network request', async () => {
  const { calls, request } = responses();
  for (const [key, sha] of [['', revision], ['p&branch=evil', revision], [project, 'main'],
    [project, revision.slice(0, 12)], [project, 'z'.repeat(40)]]) {
    assert.equal((await readCloudGate(key, sha, 'eu', request)).ok, false);
  }
  assert.equal(calls.length, 0);
});

test('main must be the unambiguous primary branch', async () => {
  for (const list of [null, [], [null], [{ ...main, isMain: false }], [{ ...main, name: 'master' }],
    [main, { ...main, name: 'master' }], [main, { ...main, isMain: false }]]) {
    const { request, calls } = responses({ branches: list }, latest, gate);
    assert.equal((await readCloudGate(project, revision, 'eu', request)).ok, false);
    assert.equal(calls.length, 1);
  }
});

test('missing or stale analysis never falls back to an older or branch-level gate', async () => {
  for (const analyses of [[], [null], [{ key: analysis.key }], [{ revision }], [{ key: 'x&a=2', revision }],
    [{ ...analysis, revision: 'b'.repeat(40) }, analysis]]) {
    const { request, calls } = responses(branches, { analyses }, gate);
    const result = await readCloudGate(project, revision, 'eu', request);
    assert.equal(result.ok, false);
    assert.equal(result.analysisId, undefined);
    assert.equal(calls.length, 2);
  }
});

test('a remote analysis ID cannot supply an origin, path, extra query parameter or log line', async () => {
  for (const key of ['//example.invalid', '../project_status', 'id?x=y', 'id%2Fpath', 'id&branch=main',
    'id#fragment', 'id\r\nOK', 'x'.repeat(129)]) {
    const { request, calls } = responses(branches, { analyses: [{ key, revision }] }, gate);
    const result = await readCloudGate(project, revision, 'us', request);
    assert.equal(result.status, 'MISSING');
    assert.equal(result.ok, false);
    assert.equal(result.analysisId, undefined);
    assert.equal(calls.length, 2);
  }
});

test('a passing gate reports SonarQube exclusions without imposing extra thresholds', async () => {
  const { request } = responses(branches, latest, { projectStatus: { status: 'OK', ignoredConditions: true, conditions: [] } });
  const result = await readCloudGate(project, revision, 'eu', request);
  assert.equal(result.ok, true);
  assert.match(result.reason, /skipped/);
});

test('a baseline with no verdict and explicit gate failures retain their nonpassing statuses', async () => {
  for (const status of ['NONE', 'ERROR', 'WARN']) {
    const { request } = responses(branches, latest, { projectStatus: { status } });
    const result = await readCloudGate(project, revision, 'eu', request);
    assert.equal(result.ok, false);
    assert.equal(result.status, status);
    assert.equal(result.analysisId, analysis.key);
  }
});

test('a missing or inconsistent gate is never approved', async () => {
  for (const projectStatus of [null, {},
    { status: 'OK', conditions: [{ status: 'ERROR' }] }, { status: 'OK', ignoredConditions: 'false' }]) {
    const { request } = responses(branches, latest, { projectStatus });
    const result = await readCloudGate(project, revision, 'eu', request);
    assert.equal(result.ok, false);
    assert.equal(result.analysisId, analysis.key);
  }
  const failed = { ...main, status: { qualityGateStatus: 'ERROR' } };
  const { request } = responses({ branches: [failed] }, latest, gate);
  assert.equal((await readCloudGate(project, revision, 'eu', request)).ok, false);
});

test('transport, protocol and response errors never disclose returned content', async () => {
  for (const failure of [new Error('PRIVATE_SENTINEL'), new Response('PRIVATE_SENTINEL', { status: 403 }),
    new Response('PRIVATE_SENTINEL'), { projectStatus: { status: 'PRIVATE_SENTINEL' } }]) {
    const { request } = responses(branches, latest, failure);
    const result = await readCloudGate(project, revision, 'eu', request);
    assert.equal(result.ok, false);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE_SENTINEL/);
  }
});
