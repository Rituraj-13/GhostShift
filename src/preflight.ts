import { spawnSync } from 'node:child_process';
import { constants } from 'node:fs';
import { access, open, readFile, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkInstallation, privateRuns, projectPaths, type Health } from './local.ts';
import { isRecord } from './model.ts';
import { assessQuality, type QualityOptions, type QualityReport } from './quality.ts';
import { checkTirion } from './tirion.ts';

export interface Preflight {
  command: 'preflight';
  ok: boolean;
  checks: Health['checks'];
  quality: QualityReport | null;
}

const root = fileURLToPath(projectPaths().root);
const writable = constants.W_OK | constants.X_OK;

async function runtime() {
  const metadata: unknown = JSON.parse(await readFile(join(root, 'node_modules/@future-agi/omega-core/package.json'), 'utf8'));
  if (!isRecord(metadata) || metadata.name !== '@future-agi/omega-core' || metadata.version !== '1.5.0') return false;
  await import('./maintenance.ts');
  return true;
}

async function flock() {
  const directory = await open(root, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    const lock = spawnSync('/usr/bin/flock', ['-n', '3'], {
      stdio: ['ignore', 'ignore', 'ignore', directory.fd], env: {}, timeout: 5000,
    });
    return lock.status === 0;
  } finally { await directory.close(); }
}

async function storage() {
  const { privateDirectory } = await import('./workflow.ts');
  // A fresh checkout has neither directory. Check the nearest existing
  // parent without creating run records or following symlinks.
  const directories = new Set<string>();
  for (const name of ['.ghostshift', '.ghostshift/shifts', privateRuns]) {
    const path = join(root, name);
    try {
      await privateDirectory(path, false);
      directories.add(path);
    } catch (error) {
      if (!isRecord(error) || error.code !== 'ENOENT') throw error;
      if (name === '.ghostshift') directories.add(root);
    }
  }
  let minimumMiB = Infinity;
  for (const path of directories) {
    await access(path, writable);
    const { bavail, bsize } = await statfs(path);
    minimumMiB = Math.min(minimumMiB, Math.floor(bavail * bsize / 1024 ** 2));
  }
  return minimumMiB;
}

function qualityDetail(report: QualityReport | null) {
  if (!report?.main) return 'Could not verify public GitHub main';
  if (!report.matches) return 'A clean checkout matching public main is required';
  if (!report.gate?.ok) return report.gate?.reason ?? 'SonarQube Cloud unavailable';
  return `Clean checkout and SonarQube Cloud OK for main ${report.main.revision.slice(0, 12)}`;
}

/** Read-only checks for a new six-hour local shift. No provider requests. */
export async function preflight(
  options: Pick<QualityOptions, 'request' | 'checkCheckout' | 'checkBinding'> = {},
): Promise<Preflight> {
  const [installation, omega, locks, space, home, tirion, quality] = await Promise.all([
    checkInstallation(),
    runtime().catch(() => false),
    flock().catch(() => false),
    storage().catch(() => null),
    access(process.env.HOME ?? '', writable).then(() => true, () => false),
    checkTirion(),
    assessQuality({ ...options, project: 'Rituraj-13_GhostShift', region: 'eu', requireVortex: false }).catch(() => null),
  ]);
  const checks: Health['checks'] = [];
  function check(name: string, ok: boolean, passed: string, failed: string) {
    checks.push({ name, ok, detail: ok ? passed : failed });
  }
  check('Linux', process.platform === 'linux', 'Linux host', 'Linux is required');
  check('Installation', installation.ok, `Node ${process.version} and four pinned p-map releases`,
    'Check Node 24.x and p-map pins with doctor');
  check('Omega', omega, 'Omega Core 1.5.0 and shift modules loaded', 'Restore the pinned Omega runtime and shift modules');
  check('Locking', locks, 'Directory lock acquired and released', 'Check /usr/bin/flock and local directory locking');
  // The endurance log is bounded at 8 MiB. Leave headroom for snapshots, atomic writes and reports.
  check('Evidence', space !== null && space >= 32, `${space} MiB available for private checkpoints and reports`,
    space === null ? 'Check private 0700 directories and write access for .ghostshift and its subdirectories'
      : `Only ${space} MiB available. Allow 32 MiB for logs and checkpoints`);
  check('Tirion isolation', home, 'Writable home for temporary sessions', 'Tirion needs a writable home for temporary sessions');
  check('Tirion role', tirion.profile, 'Workspace build role profile:chatgpt/gpt-6.1-sol',
    'Check the local Tirion installation and workspace build role');
  check('ChatGPT', tirion.coversShift, 'Local Codex OAuth covers 6 h 20 min. Remote access and quota untested',
    tirion.signedIn ? 'Local sign-in expires within 6 h 20 min' : 'No confirmed local ChatGPT sign-in through Codex');
  checks.push({ name: 'Quality', ok: quality?.ok === true, detail: qualityDetail(quality) });
  return { command: 'preflight', ok: checks.every(item => item.ok), checks, quality };
}
