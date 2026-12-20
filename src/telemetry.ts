import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

type Ms = (value: string) => number | undefined;
type BytesOptions = {
  decimalPlaces: number;
  fixedDecimals: boolean;
  thousandsSeparator: string;
  unitSeparator: string;
};
type Bytes = {
  (value: number, options: BytesOptions): string | null;
  (value: string): number | null;
};

const ms200 = require('ms-200') as Ms;
const ms213 = require('ms-213') as Ms;
const bytes300 = require('bytes-300') as Bytes;
const bytes312 = require('bytes-312') as Bytes;

export interface Pulse {
  batches: number;
  elapsedMs: number;
  peakRssBytes: number;
}

function checkMs(parse: Ms, offsetMs: number): boolean {
  try {
    return parse(`${offsetMs}ms`) === offsetMs;
  } catch {
    return false;
  }
}

function checkBytes(convert: Bytes, rss: number): boolean {
  try {
    const formatted = convert(rss, {
      decimalPlaces: 2,
      fixedDecimals: true,
      thousandsSeparator: '',
      unitSeparator: '',
    });
    if (typeof formatted !== 'string') return false;
    const match = /^(\d+\.\d{2})(B|KB|MB)$/.exec(formatted);
    if (!match) return false;
    const unit = match[2] === 'MB' ? 1048576 : match[2] === 'KB' ? 1024 : 1;
    const expectedUnit = rss >= 1048576 ? 1048576 : rss >= 1024 ? 1024 : 1;
    if (unit !== expectedUnit) return false;
    const parsed = convert(formatted);
    return typeof parsed === 'number' && Number.isSafeInteger(parsed)
      && Math.abs(parsed - rss) <= unit / 200 + 1;
  } catch {
    return false;
  }
}

export function checkPulse(point: Pulse, seconds: number): {
  offsetMs: number;
  peakRssBytes: number;
  ms: { before: boolean; after: boolean };
  bytes: { before: boolean; after: boolean };
} {
  const { batches, elapsedMs, peakRssBytes } = point;
  if (![batches, elapsedMs, peakRssBytes, seconds].every(Number.isSafeInteger)
    || batches < 1 || batches > seconds || seconds > 21600
    || elapsedMs < 1000 * batches || elapsedMs >= 1000 * batches + 5000
    || peakRssBytes <= 0 || peakRssBytes > 256 * 1048576) {
    throw new RangeError('Invalid pulse or monitoring deadline');
  }
  const offsetMs = elapsedMs - 1000 * seconds;
  return {
    offsetMs,
    peakRssBytes,
    ms: { before: checkMs(ms200, offsetMs), after: checkMs(ms213, offsetMs) },
    bytes: {
      before: checkBytes(bytes300, peakRssBytes),
      after: checkBytes(bytes312, peakRssBytes),
    },
  };
}
