import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { trackedExample } from './examples.ts';
import { projectPaths } from './local.ts';
import { isRecord, versions } from './model.ts';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';

async function privateDirectory(path: string) {
  const info = await lstat(path);
  if (!info.isDirectory() || (info.mode & 0o077) || info.uid !== process.getuid!() || await realpath(path) !== path) {
    throw new Error('Unsafe sample directory');
  }
}

async function readRegular(path: string) {
  const info = await lstat(path);
  if (!info.isFile() || info.nlink !== 1 || info.size > 1024 * 1024 || await realpath(path) !== path) {
    throw new Error('Unsafe sample file');
  }
  return readFile(path, 'utf8');
}

async function sampleFiles(version: string): Promise<Record<string, string>> {
  const id = versions.find(id => version === `7.0.${id.slice(2)}`);
  if (!id) throw new Error('Unsupported sample version');
  const root = fileURLToPath(projectPaths().root);
  const example = join(root, 'examples/queue');
  const alias = `node_modules/pmap-${id}`;
  const manifest = trackedExample('p-map', await readRegular(join(example, 'package.json')));
  manifest.dependencies['p-map'] = version;
  const lock = JSON.parse(await readRegular(join(root, 'package-lock.json')));
  const { name, ...entry } = lock.packages[alias];
  const metadata = await readRegular(join(root, alias, 'package.json'));
  const installed = JSON.parse(metadata);
  if (name !== 'p-map' || entry.version !== version || !entry.integrity?.startsWith('sha512-')
    || installed.name !== name || installed.version !== version || installed.exports?.default !== './index.js') {
    throw new Error('Inconsistent local p-map installation');
  }
  return {
    'queue.mjs': await readRegular(join(example, 'queue.mjs')),
    'regression.mjs': await readRegular(join(example, 'regression.mjs')),
    'package.json': json(manifest),
    'package-lock.json': json({
      name: manifest.name, version: manifest.version, lockfileVersion: 3, requires: true,
      packages: {
        '': { name: manifest.name, version: manifest.version, dependencies: manifest.dependencies },
        'node_modules/p-map': entry,
      },
    }),
    'node_modules/p-map/package.json': metadata,
    'node_modules/p-map/index.js': await readRegular(join(root, alias, 'index.js')),
    'node_modules/p-map/license': await readRegular(join(root, alias, 'license')),
  };
}

async function checkExisting(directory: string, files: Record<string, string>) {
  // Only list expected directories. Never descend through an unexpected link.
  const directories = ['', 'node_modules', 'node_modules/p-map'];
  let count = 0;
  for (const child of directories) {
    const path = join(directory, child);
    await privateDirectory(path);
    count += (await readdir(path)).length;
  }
  if (count !== Object.keys(files).length + directories.length - 1) {
    throw new Error('Unexpected sample contents');
  }
  for (const [file, text] of Object.entries(files)) {
    if (await readRegular(join(directory, file)) !== text) throw new Error('Sample changed since publication');
  }
}

// Reconcile a checkpoint with immutable inputs without re-running the regression.
export async function checkSample(folder: string, summary: Awaited<ReturnType<typeof verifySample>>) {
  const files = await sampleFiles(summary.version);
  if (summary.testHash !== hash(files['regression.mjs']) || summary.manifestHash !== hash(files['package.json'])) {
    throw new Error('Inconsistent sample digest');
  }
  await checkExisting(join(folder, summary.version), files);
}

// Pre-proposal comparisons are disposable. Only an authorized pin gets a
// durable candidate folder, built from scratch and measured again.
export async function previewSamples(folder: string) {
  await privateDirectory(folder);
  const stage = await mkdtemp(join(folder, '.previews-'));
  try {
    const results = [];
    for (const id of versions.slice(1)) results.push(await verifySample(stage, '7.0.' + id.slice(2)));
    return results;
  } finally { await rm(stage, { recursive: true, force: true }); }
}

async function regression(cwd: string) {
  const { stdout, code } = await new Promise<{ stdout: string; code: number }>((accept, reject) => {
    execFile(process.execPath, ['regression.mjs'], {
      cwd, env: { LANG: 'C', TZ: 'UTC' }, timeout: 5000, maxBuffer: 4096, killSignal: 'SIGKILL',
    }, (error, stdout, stderr) => {
      if (stderr || (error && error.code !== 1)) reject(new Error('Sample regression failed'));
      else accept({ stdout, code: error ? 1 : 0 });
    });
  });
  let result: unknown;
  try { result = JSON.parse(stdout); } catch { throw new Error('Missing sample evidence'); }
  if (!isRecord(result) || result.functional !== true || !Array.isArray(result.retained)
    || result.retained.length !== 4 || !result.retained.every(n => Number.isSafeInteger(n) && n >= 0)) {
    throw new Error('Invalid sample evidence');
  }
  const clean = result.retained.every(n => n === 0);
  if (code !== Number(!clean)) throw new Error('Inconsistent sample exit status');
  return { retained: result.retained as number[], clean };
}

export async function verifySample(folder: string, version: string): Promise<{
  version: string; functional: true; retained: number[]; clean: boolean; testHash: string; manifestHash: string;
}> {
  const files = await sampleFiles(version);
  if (!folder || folder.split(sep).includes('..')) throw new Error('Unsafe sample path');
  const base = resolve(folder);
  await privateDirectory(base);
  const destination = join(base, version);
  const existing = await lstat(destination).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (existing) await checkExisting(destination, files);

  // Always run fresh trusted sources, including when resuming a published sample.
  const stage = await mkdtemp(join(base, '.queue-'));
  try {
    await mkdir(join(stage, 'node_modules/p-map'), { recursive: true, mode: 0o700 });
    for (const [file, text] of Object.entries(files)) {
      await writeFile(join(stage, file), text, { flag: 'wx', mode: 0o600 });
    }
    const evidence = await regression(stage);
    if (!existing) await rename(stage, destination);
    return {
      version, functional: true, ...evidence,
      testHash: hash(files['regression.mjs']), manifestHash: hash(files['package.json']),
    };
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
