import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { projectPaths } from '../src/local.ts';

// Exercise the actual top-level await. Importing the launcher from a unit test
// finishes module evaluation before calling night(), hiding a circular wait.
// Stop at preflight so this test cannot start a worker or spend a model call.
test('the launcher can load the real draft comparator while its CLI entry point is awaiting work', () => {
  const fixture = `
    export async function preflight() {
      const { candidate } = await import('./candidate.ts');
      const result = await candidate([]);
      return { ok: false, checks: [{ name: 'comparison loaded', ok: true, detail: result.status }] };
    }
  `;
  const setup = `
    import { registerHooks } from 'node:module';
    registerHooks({load(url, context, next) {
      if (url.endsWith('/src/preflight.ts')) {
        return { format: 'module', shortCircuit: true, source: ${JSON.stringify(fixture)} };
      }
      return next(url, context);
    }});
  `;
  const result = spawnSync(process.execPath,
    ['--import', 'data:text/javascript,' + encodeURIComponent(setup), 'src/night.ts', 'check'],
    { cwd: projectPaths().root, timeout: 15000, encoding: 'utf8', env: { LANG: 'C' } });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /comparison loaded · usage/);
  assert.match(result.stderr, /No shift started/);
});
