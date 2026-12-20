import { isDeepStrictEqual } from 'node:util';

// A tracked app may already have adopted its verified pin. The calibration
// still measures the historical baseline against the same installed releases.
export const examples = {
  'p-map': { app: 'ghostshift-queue', baseline: '7.0.2', verified: '7.0.6' },
  ms: { app: 'ghostshift-offsets', baseline: '2.0.0', verified: '2.1.3' },
  bytes: { app: 'ghostshift-memory-readings', baseline: '3.0.0' },
};

export function trackedExample(name: keyof typeof examples, raw: string) {
  const spec = examples[name];
  const tracked = JSON.parse(raw);
  const pin: unknown = tracked?.dependencies?.[name];
  if (typeof pin !== 'string' || (pin !== spec.baseline && !('verified' in spec && pin === spec.verified))) {
    throw new Error('Unexpected example manifest');
  }
  const manifest = {
    name: spec.app, version: '1.0.0', private: true, type: 'module',
    scripts: { test: 'node regression.mjs' }, dependencies: { [name]: pin },
  };
  if (!isDeepStrictEqual(tracked, manifest)) throw new Error('Unexpected example manifest');
  return manifest;
}
