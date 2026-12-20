import { setTimeout } from 'node:timers/promises';

const transientCodes = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'EPIPE',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
]);

const transientStatuses = new Set([429, 502, 503, 504]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function retryable(error: unknown): boolean {
  const seen = new Set<object>();
  let transient = false;

  while (isRecord(error)) {
    if (seen.has(error) || seen.size >= 8) return false;
    seen.add(error);

    if (error.name === 'AbortError' || error.name === 'SyntaxError'
      || error.code === 'ABORT_ERR' || error.code === 'ERR_CANCELED') {
      return false;
    }

    const status = error.status ?? error.statusCode;
    if (status !== undefined) {
      if (typeof status !== 'number' || !transientStatuses.has(status)) return false;
      transient = true;
    }

    if (error.name === 'TimeoutError'
      || (typeof error.code === 'string' && transientCodes.has(error.code))) {
      transient = true;
    }

    error = error.cause;
  }

  return transient;
}

/**
 * Retry only idempotent public network reads.
 * The reader must throw HTTP failures with a numeric status or statusCode.
 * onRetry receives the next attempt number (2 or 3).
 */
export async function retryRead<T>(
  read: () => Promise<T>,
  onRetry?: (attempt: number) => void,
  pause: (ms: number) => Promise<void> = setTimeout,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await read();
    } catch (error: unknown) {
      if (attempt >= 3 || !retryable(error)) throw error;
      onRetry?.(attempt + 1);
      await pause(attempt * 100);
    }
  }
}

// One retry boundary per public request, including reading the response body.
export function publicJson(request: typeof fetch, url: URL | string, headers?: Record<string, string>): Promise<unknown> {
  return retryRead(async () => {
    const response = await request(url, {
      method: 'GET', redirect: 'error', credentials: 'omit', cache: 'no-store', headers,
      signal: AbortSignal.timeout(15_000),
    });
    if (response.redirected) throw new Error('Unexpected redirect');
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => {});
      throw Object.assign(new Error('Public read failed'), { status: response.status });
    }
    return response.json();
  });
}
