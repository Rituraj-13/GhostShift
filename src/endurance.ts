import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { projectPaths } from './local.ts';
import { isRecord } from './model.ts';

export type Endurance = {
  seconds: number; elapsedMs: number; batches: number; calls: number; maxRetained: number;
  peakRssBytes: number; startedAt: string; finishedAt: string; log: string; sha256: string;
};

export type EnduranceProgress = Pick<Endurance, 'batches' | 'calls' | 'finishedAt' | 'peakRssBytes' | 'maxRetained'>;

const maxGap = 5000;
// Leave room for scheduling jitter between clock samples, but reject suspend
// or a wall-clock step even when individual batches remain under the gap limit.
const maxClockSkewMs = 250;
const maxRowBytes = 384; // Under 8 MiB at 21,600 batches.
const maxRss = 256 * 1024 * 1024;

function requireEvidence(valid: unknown): asserts valid {
  if (!valid) throw new Error('Invalid or incomplete endurance evidence');
}

function utcMillis(timestamp: string) {
  const ms = Date.parse(timestamp);
  requireEvidence(Number.isFinite(ms) && new Date(ms).toISOString() === timestamp);
  return ms;
}

// Use the same checks on live output and persisted evidence. A retry must start
// at batch one in its own file, never append to an interrupted worker's log.
function evidence(seconds: number, log: string) {
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 21_600) {
    throw new Error('Endurance duration must be an integer from 1 to 21600 seconds');
  }
  const hash = createHash('sha256');
  let pid: number | undefined;
  let batches = 0, calls = 0, maxRetained = 0, peakRssBytes = 0, elapsedMs = 0;
  let startedAt = '', finishedAt = '', wallElapsedMs = 0;
  return {
    record(line: string, sourcePid?: number) {
      requireEvidence(Buffer.byteLength(line) + 1 <= maxRowBytes && batches < seconds);
      const row: unknown = JSON.parse(line);
      // Only accept the worker's compact JSON. Duplicate keys can hide conflicting counts.
      requireEvidence(isRecord(row) && Object.keys(row).length === 12 && JSON.stringify(row) === line
        && row.batch === batches + 1 && row.calls === 30
        && row.steady === 20 && row.burst === 7 && row.retained === 0
        && typeof row.pid === 'number' && Number.isSafeInteger(row.pid) && row.pid > 0
        && typeof row.rss === 'number' && Number.isSafeInteger(row.rss) && row.rss > 0
        && typeof row.heapUsed === 'number' && Number.isSafeInteger(row.heapUsed) && row.heapUsed > 0
        && typeof row.peakRssBytes === 'number' && Number.isSafeInteger(row.peakRssBytes)
        && row.peakRssBytes >= row.rss && row.peakRssBytes <= maxRss
        && typeof row.startedAt === 'string' && typeof row.finishedAt === 'string'
        && typeof row.elapsedMs === 'number' && Number.isSafeInteger(row.elapsedMs));
      pid ??= sourcePid ?? row.pid;
      startedAt ||= row.startedAt;
      const wallMs = utcMillis(row.finishedAt) - utcMillis(startedAt);
      requireEvidence(row.pid === pid && row.startedAt === startedAt
        && wallMs > wallElapsedMs && wallMs - wallElapsedMs <= maxGap
        && Math.abs(wallMs - row.elapsedMs) <= maxClockSkewMs
        && (row.batch !== seconds || wallMs >= seconds * 1000)
        && row.elapsedMs > elapsedMs && row.elapsedMs - elapsedMs <= maxGap
        && row.elapsedMs >= row.batch * 1000 && row.elapsedMs < row.batch * 1000 + maxGap);
      hash.update(line + '\n');
      batches++;
      calls += row.calls;
      maxRetained = Math.max(maxRetained, row.retained);
      peakRssBytes = Math.max(peakRssBytes, row.peakRssBytes);
      wallElapsedMs = wallMs;
      elapsedMs = row.elapsedMs;
      finishedAt = row.finishedAt;
      if (batches % 60 === 0 || batches === seconds) {
        return { batches, calls, finishedAt, peakRssBytes, maxRetained };
      }
    },
    summary(): Endurance {
      requireEvidence(batches === seconds);
      return { seconds, elapsedMs, batches, calls, maxRetained, peakRssBytes,
        startedAt, finishedAt, log, sha256: hash.digest('hex') };
    },
  };
}

export async function runEndurance(directory: string, seconds: number,
  onProgress?: (point: EnduranceProgress) => void): Promise<Endurance> {
  const log = `endurance-${randomUUID()}.jsonl`;
  const progress = evidence(seconds, log);
  const output = await open(join(directory, log), 'wx', 0o600);
  try {
    const extension = import.meta.url.endsWith('.js') ? 'js' : 'ts';
    const worker = new URL(`./endurance-worker.${extension}`, import.meta.url);
    const start = performance.now();
    const child = spawn(process.execPath, ['--max-old-space-size=128', fileURLToPath(worker), String(seconds)], {
      cwd: projectPaths().root, env: { LANG: 'C', TZ: 'UTC' }, stdio: ['ignore', 'pipe', 'pipe'],
      timeout: seconds * 1000 + 2 * maxGap, killSignal: 'SIGKILL',
    });
    const closed = once(child, 'close').then(([code]) => code, () => null);
    const watchdog = setTimeout(() => child.kill('SIGKILL'), maxGap);
    let partial = '';
    let failed = false;
    child.stderr.once('data', () => { failed = true; child.kill('SIGKILL'); });
    try {
      for await (const chunk of child.stdout) {
        const lines = (partial + chunk.toString()).split('\n');
        partial = lines.pop()!;
        requireEvidence(Buffer.byteLength(partial) < maxRowBytes);
        for (const line of lines) {
          const point = progress.record(line, child.pid);
          await output.writeFile(line + '\n');
          watchdog.refresh();
          if (point) onProgress?.(point);
        }
      }
      if (await closed !== 0 || failed) throw new Error('Endurance worker failed or exceeded its deadline');
      requireEvidence(!partial && performance.now() - start >= seconds * 1000);
      await output.sync();
      return progress.summary();
    } finally {
      clearTimeout(watchdog);
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      await closed;
    }
  } finally { await output.close(); }
}

export async function verifyEndurance(directory: string, summary: Endurance): Promise<void> {
  requireEvidence(typeof summary?.log === 'string'
    && /^endurance-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.jsonl$/.test(summary.log));
  const progress = evidence(summary.seconds, summary.log);
  const file = await open(join(directory, summary.log), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    requireEvidence(info.isFile() && info.nlink === 1 && info.uid === process.getuid!()
      && !(info.mode & 0o077) && info.size <= summary.seconds * maxRowBytes);
    const bytes = Buffer.alloc(info.size + 1);
    // A single read may return only part of a multi-megabyte log. Leave one
    // byte of headroom to catch an append past the size checked above.
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    requireEvidence(offset === info.size && bytes[offset - 1] === 10);
    for (const line of bytes.toString('utf8', 0, offset - 1).split('\n')) progress.record(line);
    assert.deepEqual(progress.summary(), summary, 'Endurance summary does not match log');
  } finally { await file.close(); }
}
