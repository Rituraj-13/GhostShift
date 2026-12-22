import { readFile, stat } from 'node:fs/promises';
import { versions, isRecord } from './model.ts';

// The top-level runs/ directory contains reviewed public evidence only.
export const privateRuns = '.ghostshift/runs';

export function projectPaths(moduleUrl: string = import.meta.url) {
  const compiled = new URL(moduleUrl).pathname.endsWith('.js');
  return {
    root: new URL(compiled ? '../../' : '../', moduleUrl),
    worker: new URL(compiled ? './worker.js' : './worker.ts', moduleUrl),
  };
}

export interface Health {
  command: 'doctor';
  node: string;
  ok: boolean;
  checks: { name: string; ok: boolean; detail: string }[];
}

export async function checkInstallation(): Promise<Health> {
  const { root } = projectPaths();
  const checks: Health['checks'] = [{
    name: 'Node',
    ok: process.versions.node.split('.')[0] === '24',
    detail: `Actual ${process.version}, required 24.x`,
  }];
  let manifest: unknown;
  let manifestError = '';
  try {
    manifest = JSON.parse(await readFile(new URL('package.json', root), 'utf8'));
    if (!isRecord(manifest) || !isRecord(manifest.dependencies)) {
      throw new Error('Missing dependency pins');
    }
  } catch (error) {
    manifestError = `Cannot read project pins. ${String(error)}`;
  }

  for (const version of versions) {
    const alias = `pmap-${version}`;
    const wanted = `7.0.${Number(version.slice(2))}`;
    try {
      if (manifestError) throw new Error(manifestError);
      const dependencies = (manifest as { dependencies: Record<string, unknown> }).dependencies;
      if (dependencies[alias] !== `npm:p-map@${wanted}`) {
        throw new Error(`Required pin npm:p-map@${wanted}, found ${String(dependencies[alias])}`);
      }
      const directory = new URL(`node_modules/${alias}/`, root);
      const metadata: unknown = JSON.parse(await readFile(new URL('package.json', directory), 'utf8'));
      if (!isRecord(metadata) || metadata.name !== 'p-map' || metadata.version !== wanted
        || metadata.type !== 'module' || !isRecord(metadata.exports)
        || metadata.exports.default !== './index.js' || metadata.exports.types !== './index.d.ts') {
        throw new Error(`Expected p-map@${wanted} with module entry ./index.js and types ./index.d.ts`);
      }
      for (const entry of ['index.js', 'index.d.ts']) {
        const location = new URL(entry, directory);
        if (!(await stat(location)).isFile()) throw new Error(`${entry} is not a file`);
        if ((await readFile(location)).length === 0) throw new Error(`${entry} is empty`);
      }
      checks.push({ name: alias, ok: true, detail: `p-map@${wanted}, pin and local entry files verified` });
    } catch (error) {
      checks.push({
        name: alias,
        ok: false,
        detail: `${String(error)}. Restore the pinned local installation before running.`,
      });
    }
  }
  return { command: 'doctor', node: process.version, ok: checks.every(check => check.ok), checks };
}
