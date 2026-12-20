import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, lstat, mkdir, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { privateReview } from './review-storage.ts';
import { dirname, join, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { RepositoryReview } from './inventory.ts';
import { isRecord } from './model.ts';
import { locations, omit, readJson, sections, type Dependency, type JsonObject, type Project } from './repo-scan.ts';

export interface Trial {
  phase: 'baseline' | 'candidate';
  version: string;
  outcome: 'passed' | 'failed' | 'inconclusive';
  exitCode: number | null;
  reason: string;
}

export type Installer = (cwd: string, baseline: boolean) => Promise<number | null>;

// Test code must be trusted. A private copy limits accidental edits, not OS access.
async function snapshot(root: string, target: string, workspace: string, script: string) {
  const hash = createHash('sha256').update(JSON.stringify([workspace, script]));
  let bytes = 0;
  let count = 0;
  async function visit(dir: string) {
    await mkdir(join(target, dir), { mode: 0o700 });
    for (const name of (await readdir(join(root, dir))).sort()) {
      if (omit(name)) continue;
      const path = join(dir, name);
      const file = join(root, path);
      const info = await lstat(file);
      if (++count > 50000 || path.split('/').length > 40 || await realpath(file) !== file) {
        throw new Error('Unsafe or oversized copy');
      }
      if (info.isDirectory()) {
        await visit(path);
        continue;
      }
      bytes += info.size;
      if (!info.isFile() || info.nlink !== 1 || bytes > 100 * 1024 * 1024 || name === 'npm-shrinkwrap.json') {
        throw new Error('Unsafe or oversized file');
      }
      const data = await readFile(file);
      hash.update(JSON.stringify([path, data.length])).update(data);
      await writeFile(join(target, path), data, { mode: info.mode & 0o100 ? 0o700 : 0o600, flag: 'wx' });
    }
  }
  await visit('');
  return hash.digest('hex');
}

function run(cwd: string, args: string[]): Promise<number | null> {
  return new Promise(resolveExit => {
    const home = dirname(cwd);
    const npm = join(dirname(process.execPath), 'npm');
    const child = spawn(process.execPath, [npm, ...args, '--ignore-scripts', '--no-audit', '--no-fund'], {
      detached: true, cwd, stdio: 'ignore',
      env: {
        PATH: '/usr/bin:/bin', HOME: home, TMPDIR: home, CI: 'true', LANG: 'C',
        npm_config_userconfig: '/dev/null', npm_config_globalconfig: join(home, 'empty-npmrc'),
        npm_config_registry: 'https://registry.npmjs.org/', npm_config_fetch_retries: '0',
      },
    });
    const stop = () => {
      if (child.pid) {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { /* process group already gone */ }
      }
    };
    let expired = false;
    const timeout = setTimeout(() => { expired = true; stop(); }, 90000);
    child.once('error', () => { clearTimeout(timeout); resolveExit(null); });
    child.once('close', code => { clearTimeout(timeout); stop(); resolveExit(expired ? null : code); });
  });
}

const installNpm: Installer = (cwd, baseline) => run(cwd, [baseline ? 'ci' : 'install']);

function safePath(path: string) {
  return !path.startsWith('/') && !path.includes('\\') && !path.split('/').includes('..');
}

function checkSources(entry: JsonObject) {
  for (const section of sections) {
    const deps = entry[section];
    if (!isRecord(deps)) continue;
    for (const spec of Object.values(deps)) {
      if (typeof spec !== 'string' || /[/\\:]/u.test(spec) && !/^npm:(?:@[\w.-]+\/)?[\w.-]+@[~^\d.]+$/u.test(spec)) {
        throw new Error('Unsupported dependency source');
      }
    }
  }
}

async function checkLock(cwd: string) {
  const lock = await readJson(join(cwd, 'package-lock.json'));
  if (!isRecord(lock.packages) || (lock.lockfileVersion !== 2 && lock.lockfileVersion !== 3)) throw new Error('Invalid lock');
  for (const [path, entry] of Object.entries(lock.packages)) {
    if (!safePath(path) || !isRecord(entry)) throw new Error('Invalid lock path');
    if (entry.resolved !== undefined) {
      const resolved = entry.resolved;
      if (typeof resolved !== 'string' || (entry.link === true ? !safePath(resolved) || resolved.includes(':')
        : !/^https:\/\/registry\.npmjs\.org\/[\w@./%+-]+$/u.test(resolved))) throw new Error('Unsupported source');
    }
    checkSources(entry);
  }
  return lock.packages;
}

async function confirm(cwd: string, workspace: string, name: string, version: string) {
  const packages = await checkLock(cwd);
  const key = locations(workspace, name).find(key => Object.hasOwn(packages, key));
  const entry = key && packages[key];
  if (!key || !isRecord(entry) || entry.version !== version) throw new Error('Lock mismatch');
  const installed = await readJson(join(cwd, key, 'package.json'));
  if (installed.name !== name || installed.version !== version) throw new Error('Installed release mismatch');
}

function diff(source: string, target: string, file: string) {
  const result = spawnSync('/usr/bin/diff', [
    '-u', '--label', 'a/' + file, '--label', 'b/' + file, join(source, file), join(target, file),
  ], { encoding: 'utf8', timeout: 5000, maxBuffer: 4 * 1024 * 1024, env: { LANG: 'C' } });
  if (result.status !== 1 || !result.stdout.startsWith('--- ')) throw new Error('Missing diff');
  return result.stdout;
}

async function runTrial(stage: string, source: string, project: Project, dep: Dependency, trial: Trial,
  script: string, install: Installer) {
  const cwd = join(stage, trial.version, 'repo');
  await mkdir(dirname(cwd), { mode: 0o700 });
  await cp(source, cwd, { recursive: true });
  const manifestPath = join(project.path, 'package.json');
  const file = join(cwd, manifestPath);
  const manifest = await readJson(file);
  const deps = manifest[dep.section];
  if (!isRecord(deps) || deps[dep.name] !== dep.spec || !isRecord(manifest.scripts) ||
      typeof manifest.scripts[script] !== 'string' || !manifest.scripts[script].trim()) throw new Error('Changed manifest');
  const baseline = trial.phase === 'baseline';
  if (!baseline) {
    deps[dep.name] = trial.version;
    await writeFile(file, JSON.stringify(manifest, null, 2) + '\n');
  }
  trial.reason = 'Installation failed or timed out.';
  trial.exitCode = await install(cwd, baseline);
  if (trial.exitCode !== 0) return;
  trial.reason = 'Could not confirm the installed release and lock.';
  await confirm(cwd, project.path, dep.name, trial.version);
  if (!isDeepStrictEqual(manifest, await readJson(file))) throw new Error('Installer changed the manifest');
  const patch = baseline ? '' : diff(source, cwd, manifestPath) + diff(source, cwd, 'package-lock.json');
  trial.exitCode = await run(join(cwd, project.path), ['run', script, '--workspaces=false']);
  if (trial.exitCode === null || trial.exitCode >= 126) {
    trial.reason = 'Test command unavailable, interrupted or timed out.';
    return;
  }
  if (trial.exitCode === 0) {
    trial.reason = 'The test modified its manifest or installed release.';
    await confirm(cwd, project.path, dep.name, trial.version);
    if (!isDeepStrictEqual(manifest, await readJson(file))) return;
  }
  trial.outcome = trial.exitCode === 0 ? 'passed' : 'failed';
  trial.reason = trial.exitCode === 0 ? 'Declared script exited successfully.' : 'Declared script returned a failure.';
  return patch;
}

async function writePatch(root: string, path: string, contents: string) {
  const file = resolve(path);
  if (file.startsWith(root + sep) || await realpath(dirname(file)) !== dirname(file)) throw new Error('Unsafe patch path');
  await writeFile(file, contents, { flag: 'wx', mode: 0o600 });
}

export async function trialUpdates(root: string, project: Project, dep: Dependency, testScript: string,
  report: RepositoryReview, patch?: string, install: Installer = installNpm) {
  report.verdict = 'blocked';
  report.reason = 'Unsafe copy, unsupported dependency source or invalid lockfile.';
  if (root === '/' || root === '/tmp') return;
  const stage = await privateReview('.ghostshift');
  const source = join(stage, 'snapshot');
  try {
    // npm adds ancestor .bin folders to the selected script's path. Pin the
    // installed Node runtime here even when it lives outside the system PATH.
    const bin = join(stage, 'node_modules', '.bin');
    await mkdir(bin, { mode: 0o700, recursive: true });
    await symlink(process.execPath, join(bin, 'node'));
    report.testHash = await snapshot(root, source, project.path, testScript);
    const packages = await checkLock(source);
    for (const { path } of report.projects) {
      const app = await readJson(join(source, path, 'package.json'));
      checkSources(app);
      const locked = packages[path === '.' ? '' : path];
      if (!isRecord(locked) || sections.some(key => !isDeepStrictEqual(app[key], locked[key]))) return;
    }
    const from = dep.locked!;
    for (const version of [from, ...report.candidates]) {
      const phase = version === from ? 'baseline' : 'candidate';
      const trial: Trial = { phase, version, outcome: 'inconclusive', exitCode: null, reason: 'Could not prepare the trial.' };
      report.trials.push(trial);
      const changes = await runTrial(stage, source, project, dep, trial, testScript, install).catch(() => undefined);
      if (phase === 'baseline') {
        if (trial.outcome !== 'passed') {
          report.reason = 'The baseline did not pass. A regression comparison is inconclusive.';
          return;
        }
      } else if (changes && trial.outcome === 'passed') {
        if (patch) await writePatch(root, patch, changes);
        report.proposal = { workspace: project.path, package: dep.name, section: dep.section, spec: dep.spec, from, to: version, testScript };
        report.verdict = 'review';
        report.reason = 'Both scripts exited successfully. Review the exact pin and lock changes locally.';
        return;
      }
    }
    report.reason = 'No tested update passed with a confirmed install.';
  } catch (error) {
    if (report.trials.length) throw error;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
