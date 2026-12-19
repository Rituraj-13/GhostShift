import { isRecord } from './model.ts';

export interface CloudGate {
  ok: boolean;
  status: 'OK' | 'ERROR' | 'WARN' | 'NONE' | 'MISSING' | 'MISMATCH' | 'INVALID' | 'STALE' | 'UNAVAILABLE';
  reason: string;
  project: string;
  revision: string;
  analysisId?: string;
  url: string;
  analyzedAt?: string;
}

function mainBranch(branches: unknown) {
  if (!Array.isArray(branches) || !branches.every(isRecord)) return;
  const matches = branches.filter(branch => branch.isMain === true || branch.name === 'main');
  if (matches.length === 1 && matches[0].name === 'main' && matches[0].isMain === true) return matches[0];
}

type Verdict = Pick<CloudGate, 'ok' | 'status' | 'reason'>;

function gateVerdict(gate: unknown, branchStatus: unknown): Verdict {
  const missing: Verdict = { ok: false, status: 'MISSING', reason: 'No confirmed SonarQube quality gate result' };
  if (!isRecord(gate)) return missing;
  switch (gate.status) {
    case 'ERROR': return { ok: false, status: 'ERROR', reason: 'The SonarQube quality gate did not pass' };
    case 'WARN': return { ok: false, status: 'WARN', reason: 'The SonarQube quality gate issued a warning' };
    case 'NONE': return { ok: false, status: 'NONE', reason: 'SonarQube reported no gate verdict for this analysis' };
    case 'OK': break;
    default: return missing;
  }
  if (isRecord(branchStatus) && branchStatus.qualityGateStatus !== undefined && branchStatus.qualityGateStatus !== 'OK') {
    return { ok: false, status: 'MISMATCH', reason: 'The main branch and analysis gate results disagree' };
  }
  if (gate.conditions !== undefined && (!Array.isArray(gate.conditions) ||
      !gate.conditions.every(condition => isRecord(condition) && condition.status === 'OK'))) {
    return { ok: false, status: 'MISMATCH', reason: 'Gate conditions conflict with the passing result' };
  }
  if (gate.ignoredConditions !== undefined && typeof gate.ignoredConditions !== 'boolean') {
    return { ok: false, status: 'INVALID', reason: 'Invalid SonarQube condition summary' };
  }
  const reason = gate.ignoredConditions
    ? 'The gate passed on main. SonarQube skipped some conditions'
    : 'The gate passed on main for the requested commit';
  return { ok: true, status: 'OK', reason };
}

function latestAnalysis(analyses: unknown) {
  const first = Array.isArray(analyses) && analyses[0];
  if (!isRecord(first) || typeof first.key !== 'string' || typeof first.revision !== 'string') return;
  const id = /^[A-Za-z0-9_-]{1,128}$/u.exec(first.key)?.[0];
  if (!id) return;
  const time = typeof first.date === 'string' ? Date.parse(first.date) : Number.NaN;
  return { id, revision: first.revision, analyzedAt: Number.isFinite(time) ? new Date(time).toISOString() : undefined };
}

/** Read the public result for one exact main analysis, without uploading code or credentials. */
export async function readCloudGate(
  project: string, revision: string, region: 'eu' | 'us', request: typeof fetch = fetch,
): Promise<CloudGate> {
  const origin = region === 'us' ? 'https://sonarqube.us' : 'https://sonarcloud.io';
  const dashboard = new URL('/dashboard', origin);
  if (!/^[A-Za-z0-9_.:-]{1,256}$/u.test(project) || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(revision)
      || (region !== 'eu' && region !== 'us')) {
    return { project: '', revision: '', url: dashboard.href, ok: false, status: 'INVALID',
      reason: 'Expected a SonarQube project key, full Git commit ID and region' };
  }
  dashboard.searchParams.set('id', project);
  const result: Omit<CloudGate, 'status' | 'reason'> = { project, revision, url: dashboard.href, ok: false };

  const signal = AbortSignal.timeout(15_000);
  async function read(url: URL, query: Record<string, string>) {
    url.search = new URLSearchParams(query).toString();
    const response = await request(url, {
      method: 'GET', redirect: 'error', credentials: 'omit', cache: 'no-store', signal,
    });
    if (!response.ok || response.redirected) throw new Error('Cloud request failed');
    const body = await response.json();
    if (!isRecord(body)) throw new Error('Invalid Cloud response');
    return body;
  }

  let step = 'main branch';
  try {
    const { branches } = await read(new URL('/api/project_branches/list', origin), { project });
    const branch = mainBranch(branches);
    if (!branch) return { ...result, status: 'MISMATCH', reason: 'Could not confirm main as the primary branch' };

    step = 'latest analysis';
    const { analyses } = await read(new URL('/api/project_analyses/search', origin), { project, branch: 'main', ps: '1' });
    const latest = latestAnalysis(analyses);
    if (!latest) {
      return { ...result, status: 'MISSING', reason: 'No identifiable main analysis with a Git revision' };
    }
    if (latest.revision !== revision) {
      return { ...result, status: 'STALE', reason: 'The latest main analysis is for a different commit' };
    }
    result.analysisId = latest.id;
    if (latest.analyzedAt) result.analyzedAt = latest.analyzedAt;

    // A branch-only status could refer to a newer analysis by the time this request runs.
    step = 'quality gate';
    const { projectStatus } = await read(new URL('/api/qualitygates/project_status', origin), { analysisId: latest.id });
    return { ...result, ...gateVerdict(projectStatus, branch.status) };
  } catch {
    return { ...result, status: 'UNAVAILABLE', reason: `Could not read the SonarQube ${step}` };
  }
}
