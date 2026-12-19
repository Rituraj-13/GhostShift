import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs, { mkdtemp, mkdir, writeFile, chmod, readFile, rm, access, rename, symlink } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { complete, vortex } from '../src/tirion.ts';

test('offline Tirion bridge isolation and fail-closed responses', async t => {
  const root = await mkdtemp(join(tmpdir(), 'ghostshift-bridge-test-'));
  const originalPath = process.env.PATH;
  const originalHome = process.env.HOME;
  const originalSecret = process.env.GHOSTSHIFT_TEST_SECRET;
  const connection = { TIRION_VORTEX_TOKEN: 'fake-token', TIRION_VORTEX_CLOUD: 'eu',
    TIRION_VORTEX_ORGANIZATION: 'fake-org', TIRION_VORTEX_PROJECT: 'expected-project' };
  const originalConnection = Object.keys(connection).map(key => [key, process.env[key]] as const);
  const bin = join(root, '.local', 'bin');
  const cli = join(bin, 'tirion');
  const record = join(root, 'record.json');
  const settings = join(root, '.tirion/workspaces/controller/config/local-settings.toml');
  const result = {
    schema_version: 1, session_id: 'sess_abcdef1234', outcome: { status: 'completed' },
    exit_code: 0, exit_classification: 'success', model_steps: 1,
    sandbox_degraded: false, approval_bypass: false, provider: 'openai_codex', configured_model: 'gpt-6.1-sol',
    final_text: '  exact file content\n', tools: { calls: 0, successes: 0, errors: 0, denials: 0 },
    permissions: { mode: 'fail-on-ask', auto_approved: 0, denied: 0 },
    usage: { session: { input_tokens: 12, output_tokens: 4, provider_request_attempts: 1 } },
    effective_restrictions: { deny_patterns: ['*'], max_model_requests: 1,
      no_subagents: true, no_memory_auto_save: true },
  };
  async function fixture(value: unknown, exit = 0, authorized = true, sourcePath = settings, raw = false) {
    await writeFile(cli, `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
if (process.env.HOME !== ${JSON.stringify(root)} || process.env.PATH !== '/usr/bin:/bin') process.exit(2);
if (args[0] === 'config') {
  if (Object.keys(process.env).some(key => key.startsWith('TIRION_VORTEX_'))) process.exit(2);
  console.log(JSON.stringify({schema:1,command:'config.explain',data:{field:'roles.build',value:'profile:chatgpt/gpt-6.1-sol',source:${JSON.stringify(authorized ? 'local' : 'user')},source_path:${JSON.stringify(sourcePath)}}}));
} else {
  let input = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => input += chunk);
  process.stdin.on('end', () => {
    fs.writeFileSync(${JSON.stringify(record)}, JSON.stringify({args,cwd:process.cwd(),env:process.env,input,mode:fs.statSync(process.cwd()+'/..').mode & 511}));
    console.log(${raw ? JSON.stringify(value) : `JSON.stringify(${JSON.stringify(value)})`});
    console.error('private diagnostic must-not-pass');
    process.exitCode = ${exit};
  });
}
`);
    await chmod(cli, 0o700);
  }
  try {
    await mkdir(bin, { recursive: true, mode: 0o700 });
    process.env.HOME = root;
    process.env.PATH = root;
    process.env.GHOSTSHIFT_TEST_SECRET = 'must-not-pass';
    Object.assign(process.env, connection);
    await fixture(result);
    const output = await complete('/not-a-command @file !run', '/untrusted/nonexistent');
    assert.equal(output.text, result.final_text);
    assert.deepEqual(output.receipt, { sessionId: 'sess_abcdef1234', requests: 1,
      spend: null, exitCode: 0, inputTokens: 12, outputTokens: 4, providerAttempts: 1 });
    const captured = JSON.parse(await readFile(record, 'utf8'));
    assert.equal(captured.mode, 0o700);
    assert.match(relative(root, captured.cwd), /^\.ghostshift-tirion-[^/]+\/work$/u);
    assert.equal(captured.env.TMPDIR, join(captured.cwd, '..'));
    assert.equal(captured.env.TMP, captured.env.TMPDIR);
    assert.equal(captured.env.TEMP, captured.env.TMPDIR);
    assert.equal(captured.env.TIRION_SETTINGS_PATH, settings);
    assert.equal(captured.env.TIRION_HOME, captured.cwd.replace(/\/work$/u, '/home'));
    assert.equal(captured.env.GHOSTSHIFT_TEST_SECRET, undefined);
    for (const key of Object.keys(connection)) assert.equal(captured.env[key], undefined);
    assert.ok(captured.input.startsWith('Respond to the following task as plain text.\n\n/'));
    assert.ok(!captured.args.includes('--allow-network'));
    assert.ok(captured.args.includes('--deny-tool'));
    for (const [flag, value] of [['--build-provider-profile', 'chatgpt'], ['--build-base-model', 'gpt-6.1-sol'],
      ['--access', 'manual'], ['--prompt-permission-mode', 'fail-on-ask']]) {
      assert.equal(captured.args[captured.args.indexOf(flag) + 1], value);
    }
    await assert.rejects(access(captured.env.TMPDIR));

    // Make cleanup fail even when tests run as root, and keep the first bridge failure.
    const cleanup = t.mock.method(fs, 'rm', async () => { throw new Error('private cleanup diagnostic'); });
    syncBuiltinESMExports();
    try {
      await assert.rejects(complete('private prompt', root), { message: 'Tirion isolation cleanup failed' });
      await fixture(result, 7);
      await assert.rejects(complete('private prompt', root), { message: 'Tirion command failed' });
      assert.equal(cleanup.mock.callCount(), 2);
    } finally {
      cleanup.mock.restore();
      syncBuiltinESMExports();
    }

    for (const mutation of [
      { tools: { ...result.tools, calls: 1 } }, { approval_bypass: true },
      { sandbox_degraded: true }, { final_text: '' }, { session_id: 'unsafe' },
      { model_steps: 2 }, { exit_code: 1 }, { permissions: {} },
      { provider: 'openai' }, { provider: 'chatgpt' }, { configured_model: 'other' },
      { permissions: { ...result.permissions, auto_approved: 1 } },
      { permissions: { ...result.permissions, denied: 1 } },
      { effective_restrictions: { ...result.effective_restrictions, deny_patterns: [] } },
      ...['manual', 'auto', 'full-access'].map(mode => ({ permissions: { ...result.permissions, mode } })),
      { final_text: 'private diagnostic', error: 'must-not-pass' },
      { effective_restrictions: {} }, { usage: { session: { input_tokens: -1 } } },
    ]) {
      await fixture({ ...result, ...mutation });
      await assert.rejects(complete('private prompt', root), (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /Tirion/u);
        assert.doesNotMatch(String(error) + JSON.stringify(error), /private|must-not-pass/u);
        return true;
      });
    }
    await fixture({ ...result, session_id: 'sess_abcdef1234567890', final_text: 'private transcript',
      error: 'private diagnostic must-not-pass' }, 7);
    await assert.rejects(complete('private prompt', root), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, 'Tirion command failed');
      assert.deepEqual((error as Error & { error: unknown }).error,
        { exitCode: 7, sessionPrefix: 'sess_abcdef1234', providerAttempts: 1 });
      assert.doesNotMatch(JSON.stringify(error), /private|must-not-pass|567890/u);
      return true;
    });
    for (const session_id of ['sess_abcdef1234-private', 'prefix_sess_abcdef1234', 'sess_abc']) {
      await fixture({ ...result, session_id }, 1);
      await assert.rejects(complete('private prompt', root), (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.deepEqual((error as Error & { error: unknown }).error, { exitCode: 1, providerAttempts: 1 });
        return true;
      });
    }
    for (const value of ['private malformed {', null, {}, { ...result, usage: null }]) {
      await fixture(value, 0, true, settings, typeof value === 'string');
      await assert.rejects(complete('private prompt', root), { message: 'Tirion invalid response' });
    }
    await fixture('private malformed {', 3, true, settings, true);
    await assert.rejects(complete('private prompt', root), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, 'Tirion command failed');
      assert.deepEqual((error as Error & { error: unknown }).error, { exitCode: 3 });
      return true;
    });
    await fixture(result, 0, false);
    await assert.rejects(complete('private prompt', root), { message: 'Tirion profile unavailable' });
    await fixture(result, 0, true, '/private/.tirion/workspaces/controller/config/local-settings.toml');
    await assert.rejects(complete('private prompt', root), { message: 'Tirion profile unavailable' });

    const status = { schema: 1, command: 'vortex.status', data: {
      phase: 'ready', binding: { project_key: 'expected-project' }, available_tools: ['vortex_analyze_changes'],
    } };
    await fixture(status);
    const mismatch = { ready: false, project: null, reason: 'Vortex project mismatch' };
    for (const cloud of ['eu', 'us']) {
      process.env.TIRION_VORTEX_CLOUD = cloud;
      assert.equal((await vortex(root, 'expected-project')).ready, true);
      const call = JSON.parse(await readFile(record, 'utf8'));
      assert.deepEqual(call.args, ['vortex', 'status', '--json']);
      assert.equal(call.env.GHOSTSHIFT_TEST_SECRET, undefined);
      for (const [key, value] of Object.entries({ ...connection, TIRION_VORTEX_CLOUD: cloud })) {
        assert.equal(call.env[key], value);
      }
    }
    process.env.TIRION_VORTEX_PROJECT = 'other-project';
    assert.deepEqual(await vortex(root), mismatch);
    await rm(record);
    assert.deepEqual(await vortex(root, 'expected-project'), mismatch);
    for (const [key, value] of Object.entries({ TIRION_VORTEX_TOKEN: 'fake\ntoken', TIRION_VORTEX_CLOUD: 'other',
      TIRION_VORTEX_ORGANIZATION: '../unsafe', TIRION_VORTEX_PROJECT: 'unsafe project' })) {
      Object.assign(process.env, connection);
      for (const invalid of [undefined, '', value]) {
        if (invalid === undefined) delete process.env[key];
        else process.env[key] = invalid;
        assert.deepEqual(await vortex(root), { ready: false, project: null, reason: 'Vortex environment is incomplete or invalid' });
      }
    }
    await assert.rejects(access(record));
    for (const key of Object.keys(connection)) delete process.env[key];
    assert.deepEqual(await vortex(root), { ready: true, project: 'expected-project', reason: 'Vortex is ready' });
    assert.deepEqual(await vortex(root, 'other-project'), mismatch);
    const statusRecord = JSON.parse(await readFile(record, 'utf8'));
    assert.equal(statusRecord.cwd, root);
    assert.equal(statusRecord.env.TIRION_SETTINGS_PATH, undefined);
    assert.equal(statusRecord.env.TIRION_HOME, undefined);
    for (const key of Object.keys(connection)) assert.equal(statusRecord.env[key], undefined);
    for (const data of [{ ...status.data, phase: 'disabled' }, { ...status.data, available_tools: [] },
      { phase: 'ready', available_tools: ['vortex_analyze_changes'] },
      { ...status.data, available_tools: ['search'] },
      { ...status.data, binding: null },
      { ...status.data, available_tools: ['vortex_analyze_changes', ''] },
      { ...status.data, available_tools: ['vortex_analyze_changes', 1] },
      ...['', '../unsafe', 'unsafe key', 'x'.repeat(257)].map(project_key => ({ ...status.data, binding: { project_key } }))]) {
      await fixture({ ...status, data });
      assert.equal((await vortex(root)).ready, false);
    }
    const disabled = { ...status, data: { phase: 'disabled', message: 'private diagnostic must-not-pass',
      available_tools: [], source: 'settings' } };
    await fixture(disabled, 1);
    assert.deepEqual(await vortex(root), { ready: false, project: null, reason: 'Vortex is disabled' });
    await fixture({ ...disabled, data: { ...disabled.data, phase: 'unconfigured' } }, 1);
    assert.deepEqual(await vortex(root), { ready: false, project: null, reason: 'Vortex is not configured' });
    const unavailable = { ready: false, project: null, reason: 'Vortex status unavailable' };
    for (const value of [status, { ...disabled, schema: 2 }, { ...disabled, command: 'other' },
      { ...disabled, data: { phase: 'private diagnostic' } }]) {
      await fixture(value, 1);
      assert.deepEqual(await vortex(root), unavailable);
    }
    await fixture(disabled, 2);
    assert.deepEqual(await vortex(root), unavailable);
    await fixture('private malformed {', 1, true, settings, true);
    assert.deepEqual(await vortex(root), unavailable);
    await fixture({ ...disabled, padding: 'x'.repeat(256 * 1024) }, 1);
    assert.deepEqual(await vortex(root), unavailable);
    await fixture(null);
    assert.equal((await vortex(root)).ready, false);

    await fixture(status);
    await rm(record);
    const onPath = join(root, 'tirion');
    await rename(cli, onPath);
    await assert.rejects(complete('private prompt', root), { message: 'Tirion profile unavailable' });
    assert.deepEqual(await vortex(root), unavailable);
    await symlink(onPath, cli);
    assert.deepEqual(await vortex(root), unavailable);
    await rm(cli);
    await rename(onPath, cli);
    for (const mode of [0o600, 0o720, 0o702]) {
      await chmod(cli, mode);
      assert.deepEqual(await vortex(root), unavailable);
    }
    await chmod(cli, 0o700);
    process.env.HOME = relative(process.cwd(), root);
    assert.deepEqual(await vortex(root), unavailable);
    await assert.rejects(access(record));
  } finally {
    if (originalHome === undefined) delete process.env.HOME;
    else process.env.HOME = originalHome;
    if (originalPath === undefined) delete process.env.PATH;
    else process.env.PATH = originalPath;
    if (originalSecret === undefined) delete process.env.GHOSTSHIFT_TEST_SECRET;
    else process.env.GHOSTSHIFT_TEST_SECRET = originalSecret;
    for (const [key, value] of originalConnection) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(root, { recursive: true, force: true });
  }
});
