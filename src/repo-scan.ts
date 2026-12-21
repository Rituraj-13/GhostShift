import { inventoryOrder } from './inventory-order.ts';
import { lstat, readFile, readdir, realpath } from 'node:fs/promises';
import { join, matchesGlob, resolve } from 'node:path';
import { isRecord } from './model.ts';

export type Dependency = { name: string; section: string; spec: string; locked: string | null; nonPublic?: true };
export type Project = { path: string; scripts: string[]; dependencies: Dependency[] };
export type JsonObject = Record<string, unknown>;
export const stable = /^(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})$/u;
export const packageName = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/iu;
const scriptName = /^[\w][\w.:-]{0,127}$/u;
export const sections = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];

export async function readJson(path: string): Promise<JsonObject> {
  const info = await lstat(path);
  if (!info.isFile() || info.nlink !== 1 || info.size > 16 * 1024 * 1024 || await realpath(path) !== path) {
    throw new Error('Unsafe manifest or lockfile');
  }
  const value: unknown = JSON.parse(await readFile(path, 'utf8'));
  if (!isRecord(value)) throw new Error('Invalid manifest or lockfile');
  return value;
}

export function omit(name: string) {
  return /^(?:node_modules|\.git|\.hg|\.svn|\.ghostshift.*|\.omega|\.tirion|runs|\.aws|\.ssh|\.config|\.npm.*|\.yarn|\.env.*|.*\.(?:key|pem|p12|pfx|log)|credentials.*|secrets?.*|\.netrc|\.git-credentials|\.yarnrc.*)$/iu.test(name);
}

function patterns(value: unknown): string[] {
  const list = isRecord(value) ? value.packages : value;
  if (value === undefined) return [];
  if (!Array.isArray(list) || list.length > 100 || !list.every(p => typeof p === 'string' && p.length <= 250 &&
    /^!?[\w@.*-][\w@.*/-]*$/u.test(p) && !p.replace(/^!/u, '').split('/').includes('..'))) {
    throw new Error('Unsupported workspace patterns');
  }
  return list.map(p => p.replace(/^(!?)\.\//u, '$1').replace(/\/$/u, ''));
}

async function workspaces(root: string, list: string[]) {
  const paths: string[] = [];
  let seen = 0;
  async function visit(dir: string) {
    const entries = await readdir(join(root, dir), { withFileTypes: true });
    seen += entries.length;
    if (seen > 50000 || dir.split('/').length > 40) throw new Error('Workspace scan limit exceeded');
    if (dir && entries.some(e => e.name === 'package.json') &&
        list.some(p => !p.startsWith('!') && matchesGlob(dir, p)) &&
        !list.some(p => p.startsWith('!') && matchesGlob(dir, p.slice(1)))) {
      if (!/^[\w.@/-]+$/u.test(dir)) throw new Error('Unsafe workspace path');
      paths.push(dir);
    }
    for (const entry of entries) {
      if (entry.isDirectory() && !omit(entry.name)) await visit(join(dir, entry.name));
    }
  }
  if (list.length) await visit('');
  return paths.sort(inventoryOrder);
}

export function locations(workspace: string, name: string) {
  const parts = workspace === '.' ? [] : workspace.split('/');
  return Array.from({ length: parts.length + 1 }, (_, i) =>
    join(...parts.slice(0, parts.length - i), 'node_modules', name));
}

function safeSpec(spec: unknown) {
  if (typeof spec !== 'string' || spec.length > 160) return '[unsupported]';
  if (/^[\d.xX~^*<>= |+-]+$/u.test(spec) || /^npm:(?:@[\w.-]+\/)?[\w.-]+@[~^\d.]+$/u.test(spec)) return spec;
  return '[unsupported]';
}

function project(path: string, manifest: JsonObject, packages: JsonObject): Project {
  const scripts = isRecord(manifest.scripts) ? Object.entries(manifest.scripts)
    .filter(([key, text]) => scriptName.test(key) && typeof text === 'string' && text.trim())
    .map(([key]) => key).sort(inventoryOrder) : [];
  const dependencies: Dependency[] = [];
  for (const section of sections) {
    const values = manifest[section];
    if (!isRecord(values)) continue;
    for (const [name, spec] of Object.entries(values)) {
      if (name.length > 214 || !packageName.test(name)) throw new Error('Invalid package name');
      const key = locations(path, name).find(key => Object.hasOwn(packages, key));
      const entry = key && packages[key];
      const version = isRecord(entry) ? entry.version : null;
      const locked = typeof version === 'string' && stable.test(version) ? version : null;
      const nonPublic = isRecord(entry) && (entry.link === true || (entry.resolved !== undefined
        && (typeof entry.resolved !== 'string' || !entry.resolved.startsWith('https://registry.npmjs.org/'))));
      dependencies.push({ name, section, spec: safeSpec(spec), locked, ...(nonPublic ? { nonPublic: true } : {}) });
    }
  }
  return { path, scripts, dependencies };
}

export async function scanRepository(directory: string) {
  const root = resolve(directory);
  if (await realpath(root) !== root) throw new Error('Unsafe repository path');
  const manifest = await readJson(join(root, 'package.json'));
  const lock = await readJson(join(root, 'package-lock.json')).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  const lockfileVersion = lock?.lockfileVersion === 2 ? 2 : lock?.lockfileVersion === 3 ? 3 : null;
  const packages = (lockfileVersion === 2 || lockfileVersion === 3) && isRecord(lock?.packages) ? lock.packages : {};
  const projects = [project('.', manifest, packages)];
  for (const path of await workspaces(root, patterns(manifest.workspaces))) {
    projects.push(project(path, await readJson(join(root, path, 'package.json')), packages));
  }
  return { root, projects, lockfileVersion };
}
