import { readCloudGate } from './cloud-gate.ts';
import { isRecord } from './model.ts';
import type { QualityReport } from './quality.ts';

type Finding = { rule: string; file: string; line?: number; severity: string };

export type SonarSignal = {
  revision: string;
  analysisId: string;
  total: number;
  items: Finding[];
  action: 'proceed' | 'prioritize' | 'hold';
  reason: string;
};

const project = 'Rituraj-13_GhostShift';
const limit = 50;

const gitId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{40}$/u.test(value);
const sonarKey = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/u.test(value);

function approvedAnalysis(quality: QualityReport) {
  const { gate, main } = quality;
  if (quality.ok !== true || quality.matches !== true || quality.repository !== 'Rituraj-13/GhostShift'
    || quality.project !== project || quality.region !== 'eu' || !gitId(main?.revision) || !gitId(main.tree)
    || gate?.ok !== true || gate.project !== project || gate.status !== 'OK' || gate.revision !== main.revision
    || gate.url !== 'https://sonarcloud.io/dashboard?id=Rituraj-13_GhostShift' || !sonarKey(gate.analysisId)) {
    throw new Error('Expected a passing GhostShift main quality report');
  }
  return { revision: main.revision, analysisId: gate.analysisId };
}

function boundedCloud(request: typeof fetch): typeof fetch {
  const signal = AbortSignal.timeout(15_000);
  return async (input, options) => {
    const response = await request(input, { ...options, signal });
    if (response.status !== 200 || response.redirected || !response.body) throw new Error('Cloud request failed');
    let bytes = 0;
    const chunks: Uint8Array[] = [];
    for await (const chunk of response.body) {
      bytes += chunk.length;
      if (bytes > 512 * 1024) throw new Error('Oversized Cloud response');
      chunks.push(chunk);
    }
    return new Response(Buffer.concat(chunks));
  };
}

function mainScope(value: Record<string, unknown>) {
  return (value.branch === undefined || value.branch === 'main') && value.pullRequest === undefined;
}

async function unresolved(read: typeof fetch): Promise<unknown[]> {
  const url = new URL('https://sonarcloud.io/api/issues/search');
  url.search = new URLSearchParams({
    componentKeys: project, branch: 'main', resolved: 'false', p: '1', ps: String(limit),
  }).toString();
  let body: unknown;
  try {
    const response = await read(url, { method: 'GET', credentials: 'omit', redirect: 'error', cache: 'no-store' });
    body = await response.json();
  } catch {
    throw new Error('Could not read SonarQube issues');
  }
  if (!isRecord(body) || 'errors' in body || !Array.isArray(body.issues) || body.issues.length > limit
    || !isRecord(body.paging) || body.paging.pageIndex !== 1 || body.paging.pageSize !== limit
    || body.paging.total !== body.issues.length || body.p !== 1 || body.ps !== limit || body.total !== body.issues.length) {
    throw new Error('Incomplete SonarQube issue page');
  }
  if (!mainScope(body) || (body.project !== undefined && body.project !== project)) {
    throw new Error('Invalid SonarQube issue scope');
  }
  return body.issues;
}

// Cloud reports a type severity and may also report a severity for each software quality.
const rank = new Map(Object.entries({ INFO: 0, MINOR: 1, LOW: 1, MAJOR: 2, MEDIUM: 2, CRITICAL: 3, HIGH: 3, BLOCKER: 4 }));

function strongestImpact(severity: string, impacts: unknown = []) {
  if (!Array.isArray(impacts)) throw new Error('Invalid SonarQube issue impacts');
  for (const impact of impacts) {
    if (!isRecord(impact) || typeof impact.severity !== 'string' || !rank.has(impact.severity)) {
      throw new Error('Invalid SonarQube issue severity');
    }
    if (rank.get(impact.severity)! > rank.get(severity)!) severity = impact.severity;
  }
  return severity;
}

function validFinding(value: unknown): value is Finding {
  if (!isRecord(value) || !Object.keys(value).every(key => ['file', 'rule', 'severity', 'line'].includes(key))) return false;
  const { file, rule, line, severity } = value;
  return typeof file === 'string' && file.length <= 256
    && file.split('/').every(part => /^[A-Za-z0-9_.-]+$/u.test(part) && part !== '.' && part !== '..')
    && typeof rule === 'string' && /^[A-Za-z0-9_-]{1,64}:S\d{1,8}$/u.test(rule)
    && typeof severity === 'string' && rank.has(severity)
    && (line === undefined || (typeof line === 'number' && Number.isSafeInteger(line) && line > 0));
}

function openOnMain(issue: Record<string, unknown>) {
  return issue.project === project && mainScope(issue) && issue.resolution === undefined
    && (issue.resolved === undefined || issue.resolved === false)
    && (issue.issueStatus === undefined || issue.issueStatus === 'OPEN')
    && (issue.status === 'OPEN' || issue.status === 'REOPENED' || issue.status === 'CONFIRMED');
}

function finding(issue: unknown, keys: Set<string>): Finding {
  if (!isRecord(issue) || !openOnMain(issue) || !sonarKey(issue.key) || keys.has(issue.key)
    || typeof issue.component !== 'string' || !issue.component.startsWith(project + ':')) {
    throw new Error('Invalid SonarQube issue scope');
  }
  keys.add(issue.key);
  const { component, rule, severity, line } = issue;
  const file = component.slice(project.length + 1);
  const item = { file, rule, severity, ...(line === undefined ? {} : { line }) };
  if (!validFinding(item)) throw new Error('Invalid SonarQube issue fields');
  item.severity = strongestImpact(item.severity, issue.impacts);
  return item;
}

function decision(items: Finding[]): Pick<SonarSignal, 'action' | 'reason'> {
  if (items.some(item => rank.get(item.severity)! >= rank.get('CRITICAL')!)) {
    return { action: 'hold', reason: 'Blocking issues on main require review' };
  }
  if (items.length) return { action: 'prioritize', reason: 'Review unresolved issues on main first' };
  return { action: 'proceed', reason: 'No unresolved issues on main' };
}

/** Restore only the same bounded evidence and deterministic decision produced by a fresh read. */
export function validSignal(value: unknown): value is SonarSignal {
  if (!isRecord(value) || Object.keys(value).length !== 6 || !gitId(value.revision) || !sonarKey(value.analysisId)
    || !Array.isArray(value.items) || value.items.length > limit || value.total !== value.items.length
    || !Array.from(value.items).every(validFinding)) return false;
  const { action, reason } = decision(value.items);
  return value.action === action && value.reason === reason;
}

export async function readSonarSignal(quality: QualityReport, request: typeof fetch = fetch): Promise<SonarSignal> {
  const { revision, analysisId } = approvedAnalysis(quality);
  const read = boundedCloud(request);
  async function confirmAnalysis() {
    const latest = await readCloudGate(project, revision, 'eu', read);
    if (!latest.ok || latest.analysisId !== analysisId) throw new Error('Could not confirm the passing SonarQube main analysis');
  }

  // Issue search is scoped to a branch, so pin the latest analysis on both sides of the read.
  await confirmAnalysis();
  const keys = new Set<string>();
  const items = (await unresolved(read)).map(issue => finding(issue, keys));
  await confirmAnalysis();
  return { revision, analysisId, total: items.length, items, ...decision(items) };
}
