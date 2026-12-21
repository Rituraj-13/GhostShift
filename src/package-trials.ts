import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, promisify } from 'node:util';
import { examples, trackedExample } from './examples.ts';
import { projectPaths } from './local.ts';
import { isRecord } from './model.ts';
import { privateDirectory as ensureStateDirectory } from './workflow.ts';

export const packages = ['ms', 'bytes'] as const;
export type TrialPackage = typeof packages[number];
export type PackageTrial = {
  name: TrialPackage; from: string; to: string;
  cases: { label: string; before: boolean; after: boolean }[];
  eligible: boolean; reason: string; testHash: string;
};

const root = fileURLToPath(projectPaths().root);
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';

// Only the reviewed regression and two dependency snapshots for each app can run.
// Each release digest covers its lock entry, metadata, entry point and license, in order.
const fixtures = {
  bytes: {
    license: 'LICENSE',
    testHash: '877ecb04b3c7a25ec645cccdd779c8f2d01452858b43aeea60e5dfc2672b8014',
    from: { version: examples.bytes.baseline, digest: '42e081c74b22526f1ebff30f90fbf8497acb7a528fa9e29c311f0c45313dc6e9' },
    to: { version: '3.1.2', digest: '6bbb3f0ffc10c474adf05b38a45723f5d87e4ea7388d69c31af542ec97ae4307' },
  },
  ms: {
    license: 'license.md',
    testHash: '7396cf7d3c8fca20c24349b1a2272e0ed7fc3931d532cd49a83e85e4e722ea21',
    from: { version: examples.ms.baseline, digest: '9100831bf2b263d21c34adc79910b0e498528d601403ea9ae1e61152a75604ad' },
    to: { version: examples.ms.verified, digest: '9c6b56fb12e6407299ab9a0a952e5a9fa5e6d29478fcfb77cd9a9b54b1cc06ba' },
  },
};

async function readRegular(path: string) {
  const info = await lstat(path);
  if (!info.isFile() || info.nlink !== 1 || info.size > 1024 * 1024 || await realpath(path) !== path) {
    throw new Error('Unsafe package file');
  }
  return readFile(path, 'utf8');
}

async function snapshot(name: TrialPackage, pin: { version: string; digest: string }) {
  const alias = name + '-' + pin.version.replaceAll('.', '');
  const path = 'node_modules/' + alias;
  const manifest = JSON.parse(await readRegular(join(root, 'package.json')));
  const lock = JSON.parse(await readRegular(join(root, 'package-lock.json')));
  const entry = lock.packages[path];
  const spec = 'npm:' + name + '@' + pin.version;
  const files: Record<string, string> = {};
  const hash = createHash('sha256').update(JSON.stringify(entry));
  for (const file of ['package.json', 'index.js', fixtures[name].license]) {
    const text = await readRegular(join(root, path, file));
    files['node_modules/' + name + '/' + file] = text;
    hash.update(text);
  }
  if (manifest.dependencies[alias] !== spec || lock.packages[''].dependencies[alias] !== spec
    || entry.name !== name || entry.version !== pin.version || hash.digest('hex') !== pin.digest) {
    throw new Error('Unrecognized package release');
  }
  const { name: _aliasName, ...locked } = entry;
  return { files, locked };
}

async function prepare(stage: string, name: TrialPackage, side: 'from' | 'to', regression: string) {
  const pin = fixtures[name][side];
  const { files, locked } = await snapshot(name, pin);
  const app = trackedExample(name, await readRegular(join(root, 'examples', name, 'package.json')));
  app.dependencies[name] = pin.version;
  const { name: appName, version, dependencies } = app;
  files['package.json'] = json(app);
  files['package-lock.json'] = json({
    name: appName, version, lockfileVersion: 3, requires: true,
    packages: { '': { name: appName, version, dependencies }, ['node_modules/' + name]: locked },
  });
  files['regression.mjs'] = regression;
  const cwd = join(stage, pin.version);
  await mkdir(join(cwd, 'node_modules', name), { recursive: true, mode: 0o700 });
  for (const [file, text] of Object.entries(files)) {
    await writeFile(join(cwd, file), text, { flag: 'wx', mode: 0o600 });
  }
  return cwd;
}

async function measure(cwd: string) {
  const { stdout, stderr } = await promisify(execFile)(process.execPath, ['--max-old-space-size=64', 'regression.mjs'], {
    cwd, env: { LANG: 'C', TZ: 'UTC' }, timeout: 5000, maxBuffer: 4096, killSignal: 'SIGKILL',
  });
  const result: unknown = JSON.parse(stdout);
  if (stderr || !isRecord(result) || Object.keys(result).length !== 4
    || Object.values(result).some(v => typeof v !== 'boolean')) throw new Error('Invalid package evidence');
  return result as Record<string, boolean>;
}

async function preparePair(stage: string, name: TrialPackage) {
  if (!packages.includes(name)) throw new Error('Unsupported package');
  const { testHash } = fixtures[name];
  const regression = await readRegular(join(root, 'examples', name, 'regression.mjs'));
  if (createHash('sha256').update(regression).digest('hex') !== testHash) throw new Error('Changed regression');
  const before = await prepare(stage, name, 'from', regression);
  const after = await prepare(stage, name, 'to', regression);
  return { before, after };
}

async function compare(stage: string, name: TrialPackage): Promise<PackageTrial> {
  const pair = await preparePair(stage, name);
  const { from, to, testHash } = fixtures[name];
  const before = await measure(pair.before);
  const after = await measure(pair.after);
  if (!isDeepStrictEqual(Object.keys(before), Object.keys(after))) throw new Error('Missing package evidence');
  const cases = Object.keys(before).map(label => ({ label, before: before[label], after: after[label] }));
  const failed = cases.filter(c => !c.after).length;
  const fixed = cases.filter(c => !c.before && c.after).length;
  let reason = 'Both versions passed every check. No measured benefit.';
  if (failed) reason = 'Candidate failed ' + failed + ' checks.';
  else if (fixed) reason = 'Candidate fixed ' + fixed + ' checks and passed all cases.';
  return { name, from: from.version, to: to.version, cases, eligible: !failed && fixed > 0, reason, testHash };
}

async function withStage<T>(run: (stage: string) => Promise<T>) {
  const base = join(root, '.ghostshift');
  await ensureStateDirectory(base, true);
  const stage = await mkdtemp(join(base, '.package-'));
  try {
    return await run(stage);
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

export function comparePackage(name: TrialPackage): Promise<PackageTrial> {
  return withStage(stage => compare(stage, name));
}

// Restore checks every input and any published copies. Only the scheduled
// confirmation may execute fresh regressions on behalf of a saved review.
export async function checkPackage(trial: PackageTrial, folder?: string) {
  await withStage(async stage => {
    await preparePair(stage, trial.name);
    if (trial.from !== fixtures[trial.name].from.version || trial.to !== fixtures[trial.name].to.version
      || trial.testHash !== fixtures[trial.name].testHash) throw new Error('Changed package evidence');
    if (folder !== undefined) {
      await privateDirectory(folder);
      await checkCopies(stage, join(folder, trial.name));
    }
  });
}

type Edit = { package: string; from: string; to: string };

async function privateDirectory(path: string) {
  const info = await lstat(path);
  if (!info.isDirectory() || info.uid !== process.getuid!() || (info.mode & 0o077) || await realpath(path) !== path) {
    throw new Error('Unsafe package directory');
  }
}

// Walk only paths from the fresh trusted copy. Never execute a saved file.
async function checkCopies(trusted: string, saved: string) {
  await privateDirectory(saved);
  const files = await readdir(trusted, { withFileTypes: true });
  if (files.length !== (await readdir(saved)).length) throw new Error('Changed package contents');
  for (const entry of files) {
    const source = join(trusted, entry.name);
    const target = join(saved, entry.name);
    if (entry.isDirectory()) {
      await checkCopies(source, target);
    } else {
      const info = await lstat(target);
      if (info.uid !== process.getuid!() || (info.mode & 0o077) || await readRegular(target) !== await readRegular(source)) {
        throw new Error('Changed package contents');
      }
    }
  }
}

async function reconcile(folder: string, trial: PackageTrial, publish: boolean, signal?: AbortSignal): Promise<void> {
  if (!folder || folder.split(sep).includes('..')) throw new Error('Unsafe package path');
  const base = resolve(folder);
  await privateDirectory(base);
  const stage = await mkdtemp(join(base, '.package-'));
  try {
    const measured = await compare(stage, trial.name);
    if (!measured.eligible || !isDeepStrictEqual(measured, trial)) throw new Error('Invalid package evidence');
    const destination = join(base, measured.name);
    const existing = await lstat(destination).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    signal?.throwIfAborted();
    if (existing) await checkCopies(stage, destination);
    else if (publish) await rename(stage, destination);
    else throw new Error('Missing package copies');
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

export async function applyPackage(folder: string, trial: PackageTrial, edit: Edit, signal?: AbortSignal): Promise<void> {
  if (!isDeepStrictEqual(edit, { package: trial.name, from: trial.from, to: trial.to })) {
    throw new Error('Unexpected package edit');
  }
  await reconcile(folder, trial, true, signal);
}

export async function verifyPackage(folder: string, trial: PackageTrial): Promise<void> {
  await reconcile(folder, trial, false);
}
