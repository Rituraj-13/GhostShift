import assert from 'node:assert/strict';
import fs, { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { preflight } from '../src/preflight.ts';
import { checkTirion } from '../src/tirion.ts';

const privateText = 'private-diagnostic';
const project = 'Rituraj-13_GhostShift';
const revision = '7'.repeat(40);
const tree = '8'.repeat(40);

function services(analysisRevision = revision) {
  const replies = [
    { sha: revision, commit: { tree: { sha: tree } } },
    { branches: [{ name: 'main', isMain: true }] },
    { analyses: [{ key: 'public-analysis', revision: analysisRevision }] },
    { projectStatus: { status: 'OK' } },
  ];
  return {
    request: async () => Response.json(replies.shift()),
    checkCheckout: (value: string) => value === tree,
    checkBinding: async () => ({ ready: false, project: null, reason: 'Vortex is disabled' }),
  };
}

async function fixture(t: TestContext) {
  const home = await mkdtemp(join(tmpdir(), 'ghostshift-preflight-'));
  const env = { HOME: home, SONAR_PROJECT_KEY: privateText, SONAR_REGION: 'us', OPENAI_API_KEY: privateText };
  const saved = Object.keys(env).map(key => [key, process.env[key]] as const);
  t.after(async () => {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(home, { recursive: true, force: true });
  });
  Object.assign(process.env, env);
  const bin = join(home, '.local', 'bin');
  await mkdir(bin, { recursive: true });
  const calls = join(home, 'commands');
  const config = { schema: 1, command: 'config.explain', data: {
    field: 'roles.build', value: 'profile:chatgpt/gpt-6.1-sol', source: 'local',
    source_path: join(home, '.tirion/workspaces/fixture/config/local-settings.toml'),
  } };
  const status = { provider: 'chatgpt', section: 'openai_codex', profile: 'chatgpt', effective_source: 'oauth',
    status: 'ok', oauth: true, oauth_configured: true, oauth_token: {
      expires_at: new Date(Date.now() + 7 * 3600_000).toISOString(), account_id: privateText,
    } };
  async function respond(auth: unknown = status, role = config) {
    const response = { schema: 1, command: 'auth.status', data: { slot: 'primary', statuses: [auth] } };
    await writeFile(join(bin, 'tirion'), `#!${process.execPath}
const args = process.argv.slice(2).join(' ');
require('node:fs').appendFileSync(${JSON.stringify(calls)}, args + '\\n');
if (process.env.OPENAI_API_KEY || process.env.SONAR_PROJECT_KEY) process.exit(2);
console.error('${privateText}');
if (args === 'config explain roles.build --json') console.log(JSON.stringify(${JSON.stringify(role)}));
else if (args === 'auth status chatgpt --json') console.log(JSON.stringify(${JSON.stringify(response)}));
else process.exit(2);
`, { mode: 0o700 });
  }
  await respond();
  return { calls, respond, config, status };
}

test('preflight pins GhostShift EU and preserves the exact passing analysis with optional Vortex', async t => {
  const { calls } = await fixture(t);
  const result = await preflight(services());
  assert.ok(result.ok, JSON.stringify(result.checks));
  assert.equal(result.quality?.project, project);
  assert.equal(result.quality?.region, 'eu');
  assert.equal(result.quality?.gate?.analysisId, 'public-analysis');
  assert.equal(result.quality?.gate?.revision, revision);
  assert.equal(result.quality?.vortex.required, false);
  assert.equal(result.quality?.vortex.ready, false);
  assert.doesNotMatch(JSON.stringify(result), /private-diagnostic|oauth_token|account_id|local-settings/);
  assert.deepEqual((await readFile(calls, 'utf8')).trim().split('\n'),
    ['config explain roles.build --json', 'auth status chatgpt --json']);
});

test('a stale analysis or mismatched checkout blocks preflight even with working local credentials', async t => {
  await fixture(t);
  const stale = await preflight(services('0'.repeat(40)));
  assert.equal(stale.ok, false);
  assert.equal(stale.quality?.gate?.status, 'STALE');
  const dirty = await preflight({ ...services(), checkCheckout: () => false });
  assert.equal(dirty.ok, false);
  assert.equal(dirty.quality?.gate?.ok, true);
  assert.equal(dirty.quality?.matches, false);
});

test('Tirion requires workspace scope and a current Codex OAuth sign-in covering the shift', async t => {
  const { respond, config, status } = await fixture(t);
  await respond(status, { ...config, data: { ...config.data, source: 'user' } });
  assert.equal((await preflight(services())).ok, false);
  await respond({ ...status, oauth_token: { expires_at: new Date(Date.now() + 365 * 60_000).toISOString() } });
  assert.deepEqual(await checkTirion(), { profile: true, signedIn: true, coversShift: false });
  assert.equal((await preflight(services())).ok, false);
  for (const auth of [null, {}, { ...status, effective_source: 'api_key' }, { ...status, section: 'openai' },
    { ...status, status: privateText }, { ...status, oauth_token: { expires_at: '2000-01-01T00:00:00Z' } }]) {
    await respond(auth);
    assert.deepEqual(await checkTirion(), { profile: true, signedIn: false, coversShift: false });
  }
});

test('insufficient space for the evidence blocks the shift without writing any probe files', async t => {
  await fixture(t);
  const disk = t.mock.method(fs, 'statfs', async () => ({ bavail: 1, bsize: 4096 }));
  syncBuiltinESMExports();
  try {
    const result = await preflight(services());
    assert.equal(result.ok, false);
    assert.equal(result.checks.find(check => check.name === 'Evidence')?.ok, false);
  } finally {
    disk.mock.restore();
    syncBuiltinESMExports();
  }
});
