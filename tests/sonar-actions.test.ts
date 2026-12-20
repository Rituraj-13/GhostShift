import assert from 'node:assert/strict';
import test from 'node:test';
import type { QualityReport } from '../src/quality.ts';
import { readSonarSignal, validSignal } from '../src/sonar-actions.ts';

const project = 'Rituraj-13_GhostShift';
const revision = 'a'.repeat(40);
const analysisId = 'AY_test-1';
const gate = { ok: true, status: 'OK', reason: 'Passed', project, revision, analysisId,
  url: 'https://sonarcloud.io/dashboard?id=Rituraj-13_GhostShift' } as const;
const quality: QualityReport = {
  ok: true, matches: true, project, repository: 'Rituraj-13/GhostShift', region: 'eu',
  main: { revision, tree: 'b'.repeat(40) }, gate,
  vortex: { ready: false, required: false, reason: 'Optional', project: null },
};
const page = (...issues: unknown[]) => ({
  p: 1, ps: 50, total: issues.length, paging: { pageIndex: 1, pageSize: 50, total: issues.length }, issues,
});

const branches = { branches: [{ name: 'main', isMain: true, status: { qualityGateStatus: 'OK' } }] };
const latest = { analyses: [{ key: analysisId, revision }] };
const passed = { projectStatus: { status: 'OK', conditions: [] } };
const checks: unknown[] = [branches, latest, passed];

function cloud(body: unknown, before = checks, after = checks): typeof fetch {
  const start = [...before];
  const end = [...after];
  let searched = false;
  return async (input, options) => {
    if (new URL(String(input)).pathname !== '/api/issues/search') {
      return Response.json((searched ? end : start).shift());
    }
    searched = true;
    if (typeof body === 'function') return body(input, options);
    return Response.json(body);
  };
}

test('a complete empty search for unresolved GhostShift main issues permits review', async () => {
  const request: typeof fetch = async (input, options) => {
    assert.equal(String(input), 'https://sonarcloud.io/api/issues/search?componentKeys=Rituraj-13_GhostShift&branch=main&resolved=false&p=1&ps=50');
    assert.equal(options?.method, 'GET');
    assert.equal(options?.credentials, 'omit');
    assert.equal(options?.redirect, 'error');
    assert.equal(options?.cache, 'no-store');
    assert.equal(options?.body, undefined);
    assert.equal(options?.headers, undefined);
    assert.ok(options?.signal instanceof AbortSignal);
    return Response.json(page());
  };
  assert.deepEqual(await readSonarSignal(quality, cloud(request)), {
    revision, analysisId, total: 0, items: [], action: 'proceed', reason: 'No unresolved issues on main',
  });
});

test('the latest passing main analysis must match before and after the search', async () => {
  for (const invalid of [
    [branches, { analyses: [{ key: analysisId, revision: 'b'.repeat(40) }] }, passed],
    [branches, { analyses: [{ key: 'new-scan', revision }] }, passed],
    [branches, latest, { projectStatus: { status: 'ERROR' } }],
    [{ branches: [{ name: 'next', isMain: true }] }, latest, passed],
  ]) {
    await assert.rejects(readSonarSignal(quality, cloud(page(), invalid, checks)), /analysis/);
    await assert.rejects(readSonarSignal(quality, cloud(page(), checks, invalid)), /analysis/);
  }
});

test('unverified or out-of-scope reports cannot start a Cloud lookup', async t => {
  const request = t.mock.fn(cloud(page()));
  const invalid: Partial<QualityReport>[] = [
    { ok: false }, { matches: false }, { project: 'other' }, { region: 'us' }, { repository: 'other/GhostShift' },
    { main: null }, { main: { revision, tree: 'invalid' } }, { gate: null },
    { gate: { ...gate, project: 'other' } }, { gate: { ...gate, revision: 'f'.repeat(40) } },
    { gate: { ...gate, ok: false } }, { gate: { ...gate, status: 'WARN' } },
    { gate: { ...gate, analysisId: undefined } }, { gate: { ...gate, analysisId: 'id&branch=other' } },
    { gate: { ...gate, url: 'https://sonarqube.us/dashboard?id=Rituraj-13_GhostShift' } },
  ];
  for (const change of invalid) {
    await assert.rejects(readSonarSignal({ ...quality, ...change }, request), /quality report/);
  }
  assert.equal(request.mock.callCount(), 0);
});

test('transport errors, unreadable and oversized responses stop the review without disclosing issue text', async () => {
  for (const response of [
    () => { throw new Error('PRIVATE_SENTINEL'); },
    () => new Response('PRIVATE_SENTINEL'),
    () => Response.json(page(), { status: 503 }),
    () => Object.defineProperty(Response.json(page()), 'redirected', { value: true }),
    () => Response.json({ ...page(), extra: 'X'.repeat(1024 * 1024) }),
  ]) {
    await assert.rejects(readSonarSignal(quality, cloud(response)), { message: 'Could not read SonarQube issues' });
  }
});

test('partial, contradictory or over-limit pages cannot masquerade as a clean project', async () => {
  const { paging } = page();
  for (const body of [null, {}, { issues: [] }, { ...page(), issues: null }, { ...page(), total: 1 },
    { ...page(), paging: { ...paging, total: 1 } }, { ...page(), paging: { ...paging, pageIndex: 2 } },
    { ...page(), paging: { ...paging, pageSize: 1 } }, { ...page(), p: 2 }, { ...page(), ps: 1 },
    { ...page(), total: 1, paging: { ...paging, total: 1 } }, { ...page(), errors: [{ msg: 'PRIVATE_SENTINEL' }] },
    page(...Array.from({ length: 51 }, () => ({}))),
  ]) {
    await assert.rejects(readSonarSignal(quality, cloud(body)), /Incomplete SonarQube issue page/);
  }
});

const issue = {
  key: 'AY-12', project, component: project + ':src/cloud-gate.ts', branch: 'main', status: 'OPEN', issueStatus: 'OPEN',
  rule: 'typescript:S7773', line: 82, severity: 'MINOR', message: 'PRIVATE_SENTINEL', author: 'PRIVATE_SENTINEL',
};

test('open issues prioritize review with only normalized file, rule, severity and optional line', async () => {
  const fileLevel = { ...issue, key: 'AY-13', branch: undefined, component: project + ':tests/quality.test.ts',
    rule: 'typescript:S1135', severity: 'MAJOR', line: undefined, status: 'REOPENED' };
  assert.deepEqual(await readSonarSignal(quality, cloud(page(issue, fileLevel))), {
    revision, analysisId, total: 2, action: 'prioritize', reason: 'Review unresolved issues on main first',
    items: [
      { file: 'src/cloud-gate.ts', rule: 'typescript:S7773', line: 82, severity: 'MINOR' },
      { file: 'tests/quality.test.ts', rule: 'typescript:S1135', severity: 'MAJOR' },
    ],
  });
});

test('ambiguous identity, other projects or branches, resolved issues and malformed fields stop review', async () => {
  for (const change of [
    { project: 'other' }, { project: undefined }, { component: 'other:src/file.ts' },
    { branch: 'develop' }, { pullRequest: '7' }, { issueStatus: 'FIXED' }, { status: 'CLOSED' }, { status: undefined },
    { resolution: 'FIXED' }, { resolved: true }, { key: '' }, { key: undefined },
    { severity: 'UNKNOWN' }, { rule: 'typescript:S1234\nPRIVATE_SENTINEL' },
    { line: -1 }, { line: 2.5 }, { line: 0 }, { line: null }, { line: '1' },
    ...['', '../a', 'src/./f', '/a', 'a//b', 'src/../../a', 'a\\b', 'a%2Fb', 'a<svg>', 'a'.repeat(257)]
      .map(path => ({ component: project + ':' + path })),
  ]) {
    await assert.rejects(readSonarSignal(quality, cloud(page({ ...issue, ...change }))), /Invalid SonarQube issue/);
  }
  await assert.rejects(readSonarSignal(quality, cloud(page(issue, issue))), /Invalid SonarQube issue/);
});

test('a blocking issue or higher reported impact holds the review even after lower-severity issues', async () => {
  for (const severity of ['BLOCKER', 'CRITICAL', 'HIGH']) {
    const severe = { ...issue, key: 'AY-14', severity };
    const result = await readSonarSignal(quality, cloud(page(issue, severe)));
    assert.equal(result.action, 'hold');
    assert.equal(result.reason, 'Blocking issues on main require review');
  }
  const impacts = [{ severity: 'HIGH' }, { severity: 'LOW' }];
  const result = await readSonarSignal(quality, cloud(page({ ...issue, impacts })));
  assert.equal(result.action, 'hold');
  assert.equal(result.items[0].severity, 'HIGH');
  for (const invalid of [null, {}, [null], [{ severity: '?' }]]) {
    await assert.rejects(readSonarSignal(quality, cloud(page({ ...issue, impacts: invalid }))), /Invalid SonarQube issue/);
  }
});

test('checkpoints accept complete sanitized signals and reject contradictory or extra evidence', async () => {
  const ordinary = await readSonarSignal(quality, cloud(page(issue)));
  const empty = await readSonarSignal(quality, cloud(page()));
  const held = await readSonarSignal(quality, cloud(page({ ...issue, severity: 'BLOCKER' })));
  for (const valid of [ordinary, empty, held]) assert.equal(validSignal(JSON.parse(JSON.stringify(valid))), true);
  const item = ordinary.items[0];
  for (const invalid of [
    null, {}, [], { ...ordinary, total: 2 }, { ...ordinary, revision: 'main' }, { ...ordinary, analysisId: '../scan' },
    { ...ordinary, action: 'proceed', reason: empty.reason }, { ...held, action: 'prioritize', reason: ordinary.reason },
    { ...ordinary, reason: 'PRIVATE_SENTINEL' }, { ...ordinary, message: 'PRIVATE_SENTINEL' },
    { ...ordinary, items: [{ ...item, message: 'PRIVATE_SENTINEL' }] }, { ...ordinary, items: [{ ...item, file: '../a' }] },
    { ...ordinary, items: [null] }, { ...ordinary, items: Array(1) },
    { ...ordinary, items: Array(51).fill(item), total: 51 },
  ]) assert.equal(validSignal(invalid), false);
});

test('conflicting page scope cannot authorize even a zero-issue review', async () => {
  for (const scope of [{ branch: 'elsewhere' }, { pullRequest: '15' }, { project: 'other' }]) {
    await assert.rejects(readSonarSignal(quality, cloud({ ...page(), ...scope })), /SonarQube issue/);
  }
});
