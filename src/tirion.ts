import { execFile } from 'node:child_process';
import { lstat, mkdtemp, mkdir, realpath, rm } from 'node:fs/promises';
import { isAbsolute, join, normalize } from 'node:path';

export interface Receipt { sessionId: string; requests: number; [key: string]: unknown }

type ObjectValue = Record<string, unknown>;
const object = (value: unknown): ObjectValue => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid bridge response');
  return value as ObjectValue;
};
const safeCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const environment = () => ({
  PATH: '/usr/bin:/bin',
  HOME: process.env.HOME ?? '',
  DO_NOT_TRACK: '1',
  TIRION_DISABLE_UPDATE_CHECK: '1',
});

class BridgeError extends Error {}

function commandFailure(raw: string, code: unknown): Error {
  const details: { exitCode?: number; sessionPrefix?: string; providerAttempts?: number } = {};
  if (Number.isSafeInteger(code)) details.exitCode = code as number;
  try {
    const result = object(JSON.parse(raw));
    if (typeof result.session_id === 'string' && /^sess_[a-f0-9]{10,}$/u.test(result.session_id)) {
      details.sessionPrefix = result.session_id.slice(0, 15);
    }
    const attempts = object(object(result.usage).session).provider_request_attempts;
    if (safeCount(attempts)) details.providerAttempts = attempts;
  } catch { /* Diagnostics and malformed output are never disclosed. */ }
  return Object.assign(new BridgeError('Tirion command failed'), { error: details });
}

async function tirionExecutable(home: string | undefined): Promise<string> {
  if (!home || !isAbsolute(home) || normalize(home) !== home) throw new BridgeError('Tirion command failed');
  const path = join(home, '.local', 'bin', 'tirion');
  const info = await lstat(path);
  if (!info.isFile() || info.uid !== process.getuid?.() || !(info.mode & 0o100) ||
      (info.mode & 0o022) || await realpath(path) !== path) {
    throw new BridgeError('Tirion command failed');
  }
  return path;
}

async function run(args: string[], cwd: string, env: NodeJS.ProcessEnv, input?: string):
    Promise<{ stdout: string; exitCode: 0 | 1 }> {
  const executable = await tirionExecutable(env.HOME);
  return new Promise((resolve, reject) => {
    const child = execFile(executable, args, {
      cwd, env, timeout: args[0] === '--in-process' ? 160_000 : 10_000, maxBuffer: 256 * 1024, killSignal: 'SIGKILL',
      encoding: 'utf8',
    }, (error, stdout) => {
      if (!error) resolve({ stdout, exitCode: 0 });
      else if (args[0] === 'vortex' && args[1] === 'status' && error.code === 1 && !error.killed) {
        // Tirion reports disabled and unconfigured connections on stdout with exit 1.
        resolve({ stdout, exitCode: 1 });
      } else reject(args[0] === '--in-process'
        ? commandFailure(stdout, error.code) : new BridgeError('Tirion command failed'));
    });
    child.stdin?.on('error', () => { /* A closed child is handled by its completion callback. */ });
    child.stdin?.end(input);
  });
}

function profilePath(raw: string, home: string): string {
  const response = object(JSON.parse(raw));
  const data = object(response.data);
  const path = data.source_path;
  const workspaces = join(home, '.tirion', 'workspaces') + '/';
  if (response.schema !== 1 || response.command !== 'config.explain' ||
      data.field !== 'roles.build' || data.value !== 'profile:chatgpt/gpt-6.1-sol' ||
      data.source !== 'local' || typeof path !== 'string' || !isAbsolute(path) ||
      normalize(path) !== path || /[\x00-\x20\x7f]/u.test(path) ||
      !path.startsWith(workspaces) ||
      !/^[^/]+\/config\/local-settings\.toml$/u.test(path.slice(workspaces.length))) {
    throw new Error('Authorized Tirion profile unavailable');
  }
  return path;
}

async function workspaceProfile(env: ReturnType<typeof environment>) {
  const config = await run(['config', 'explain', 'roles.build', '--json'], process.cwd(), env);
  return profilePath(config.stdout, env.HOME);
}

// Inspect the same workspace and minimal environment as complete(). Never return
// the CLI's account metadata, token details, paths or raw diagnostics.
export async function checkTirion() {
  const env = environment();
  const profile = await workspaceProfile(env).then(() => true, () => false);
  try {
    const { stdout } = await run(['auth', 'status', 'chatgpt', '--json'], process.cwd(), env);
    const result = object(JSON.parse(stdout));
    const { slot, statuses } = object(result.data);
    if (result.schema !== 1 || result.command !== 'auth.status' || slot !== 'primary' ||
        !Array.isArray(statuses) || statuses.length !== 1) return { profile, signedIn: false, coversShift: false };
    const auth = object(statuses[0]);
    const expires = object(auth.oauth_token).expires_at;
    const remaining = typeof expires === 'string' ? Date.parse(expires) - Date.now() : Number.NaN;
    const signedIn = auth.profile === 'chatgpt' && auth.provider === 'chatgpt' && auth.section === 'openai_codex'
      && auth.effective_source === 'oauth' && auth.oauth_configured === true && auth.status === 'ok' && remaining > 0;
    // The final Verifier call happens after six hours of measurements. Reserve
    // another 20 minutes for calibration and up to nine bounded requests.
    return { profile, signedIn, coversShift: signedIn && remaining >= 380 * 60_000 };
  } catch {
    return { profile, signedIn: false, coversShift: false };
  }
}

function completion(raw: string): { text: string; receipt: Receipt } {
  const result = object(JSON.parse(raw));
  const outcome = object(result.outcome);
  const tools = object(result.tools);
  const permissions = object(result.permissions);
  const restrictions = object(result.effective_restrictions);
  const usage = object(object(result.usage).session);
  if (result.schema_version !== 1 || outcome.status !== 'completed' ||
      result.exit_code !== 0 || result.exit_classification !== 'success' ||
      result.model_steps !== 1 || result.sandbox_degraded !== false || result.approval_bypass !== false ||
      result.provider !== 'openai_codex' || result.configured_model !== 'gpt-6.1-sol' ||
      typeof result.session_id !== 'string' || !/^sess_[a-f0-9]+$/u.test(result.session_id) ||
      typeof result.final_text !== 'string' || !result.final_text.trim() ||
      permissions.mode !== 'fail-on-ask' || permissions.auto_approved !== 0 || permissions.denied !== 0 ||
      ['calls', 'successes', 'errors', 'denials'].some(key => tools[key] !== 0) ||
      restrictions.max_model_requests !== 1 || restrictions.no_subagents !== true ||
      restrictions.no_memory_auto_save !== true || !Array.isArray(restrictions.deny_patterns) ||
      restrictions.deny_patterns.length !== 1 || restrictions.deny_patterns[0] !== '*' ||
      (result.error !== undefined && result.error !== null && result.error !== '')) {
    throw new BridgeError('Tirion unsafe completion');
  }
  const receipt: Receipt = { sessionId: result.session_id, requests: 1, spend: null, exitCode: 0 };
  for (const [source, target] of [['input_tokens', 'inputTokens'], ['output_tokens', 'outputTokens'],
    ['provider_request_attempts', 'providerAttempts']] as const) {
    const value = usage[source];
    if (value !== undefined && value !== null) {
      if (!safeCount(value)) throw new BridgeError('Tirion invalid response');
      receipt[target] = value;
    }
  }
  return { text: result.final_text, receipt };
}

export async function complete(prompt: string, _cwd: string): Promise<{ text: string; receipt: Receipt }> {
  let root: string | undefined;
  let reason = 'Tirion profile unavailable';
  let result: ReturnType<typeof completion>;
  let cleanupFailed = false;
  try {
    const env = environment();
    const settings = await workspaceProfile(env);
    reason = 'Tirion command failed';
    root = await mkdtemp(join(env.HOME, '.ghostshift-tirion-'));
    const work = `${root}/work`;
    const home = `${root}/home`;
    await mkdir(work, { mode: 0o700 });
    await mkdir(home, { mode: 0o700 });
    const { stdout } = await run([
      '--in-process', '--ephemeral', '--mode', 'ask', '--access', 'manual', '--deny-tool', '*',
      '--no-subagents', '--no-memory-auto-save', '--shell-sandbox', 'required',
      '--prompt-permission-mode', 'fail-on-ask', '--build-provider-profile', 'chatgpt',
      '--build-base-model', 'gpt-6.1-sol', '--max-model-requests', '1', '--format', 'result-json',
      '--timeout', '150', '--quiet', '--prompt', '-',
    ], work, { ...env, TIRION_HOME: home, TIRION_SETTINGS_PATH: settings,
      TMPDIR: root, TMP: root, TEMP: root }, `Respond to the following task as plain text.\n\n${prompt}`);
    reason = 'Tirion invalid response';
    result = completion(stdout);
  } catch (error) {
    throw error instanceof BridgeError && reason !== 'Tirion profile unavailable'
      ? error : new BridgeError(reason);
  } finally {
    if (root) {
      try { await rm(root, { recursive: true, force: true }); }
      catch { cleanupFailed = true; }
    }
  }
  if (cleanupFailed) throw new BridgeError('Tirion isolation cleanup failed');
  return result;
}

const vortexKey = /^[A-Za-z0-9_.:-]{1,256}$/u;

function vortexEnvironment(): NodeJS.ProcessEnv | null {
  const { TIRION_VORTEX_TOKEN: token, TIRION_VORTEX_CLOUD: cloud,
    TIRION_VORTEX_ORGANIZATION: organization, TIRION_VORTEX_PROJECT: project } = process.env;
  if ([token, cloud, organization, project].every(value => value === undefined)) return environment();
  // A partial override must never fall back to a saved connection.
  if (!token || !/^[\x21-\x7e]{1,4096}$/u.test(token) || (cloud !== 'eu' && cloud !== 'us') ||
      !organization || !vortexKey.test(organization) || !project || !vortexKey.test(project)) return null;
  return { ...environment(), TIRION_VORTEX_TOKEN: token, TIRION_VORTEX_CLOUD: cloud,
    TIRION_VORTEX_ORGANIZATION: organization, TIRION_VORTEX_PROJECT: project };
}

export async function vortex(cwd: string, expectedProject?: string):
    Promise<{ ready: boolean; project: string | null; reason: string }> {
  const blocked = (reason: string) => ({ ready: false, project: null, reason });
  const env = vortexEnvironment();
  if (!env) return blocked('Vortex environment is incomplete or invalid');
  const project = env.TIRION_VORTEX_PROJECT ?? expectedProject;
  if (expectedProject !== undefined && (expectedProject !== project || !vortexKey.test(expectedProject))) {
    return blocked('Vortex project mismatch');
  }
  try {
    const { stdout, exitCode } = await run(['vortex', 'status', '--json'], cwd, env);
    const response = object(JSON.parse(stdout));
    const data = object(response.data);
    if (response.schema !== 1 || response.command !== 'vortex.status') return blocked('Vortex status unavailable');
    if (data.phase === 'disabled') return blocked('Vortex is disabled');
    if (data.phase === 'unconfigured') return blocked('Vortex is not configured');
    if (exitCode !== 0 || data.phase !== 'ready') return blocked('Vortex status unavailable');
    const binding = object(data.binding);
    if (typeof binding.project_key !== 'string' || !vortexKey.test(binding.project_key) ||
        !Array.isArray(data.available_tools) || !data.available_tools.includes('vortex_analyze_changes') ||
        !data.available_tools.every(tool => typeof tool === 'string' && tool.trim().length > 0)) {
      return blocked('Vortex is not ready');
    }
    if (project !== undefined && binding.project_key !== project) return blocked('Vortex project mismatch');
    return { ready: true, project: binding.project_key, reason: 'Vortex is ready' };
  } catch {
    return blocked('Vortex status unavailable');
  }
}
