import { isRecord } from './model.ts';

export interface CloudGate {
  ok: boolean;
  status: string;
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
  if (isRecord(gate) && (gate.status === 'ERROR' || gate.status === 'WARN')) {
    return { ok: false, status: gate.status, reason: 'The SonarQube quality gate did not pass' };
  }
  if (!isRecord(gate) || gate.status !== 'OK') {
    return { ok: false, status: 'MISSING', reason: 'No confirmed SonarQube quality gate result' };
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

/** Read the public result for one exact main analysis, without uploading code or credentials. */
export async function readCloudGate(
  project: string, revision: string, region: 'eu' | 'us', request: typeof fetch = fetch,
): Promise<CloudGate> {
  const origin = region === 'us' ? 'https://sonarqube.us' : 'https://sonarcloud.io';
  const key = encodeURIComponent(project.toWellFormed());
  const result: CloudGate = { project, revision, url: `${origin}/dashboard?id=${key}`,
    ok: false, status: 'INVALID', reason: 'Expected a SonarQube project key, full Git commit ID and region' };
  if (!/^[A-Za-z0-9_.:-]{1,256}$/u.test(project) || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(revision)
      || (region !== 'eu' && region !== 'us')) return result;

  const signal = AbortSignal.timeout(15_000);
  async function read(path: string) {
    const response = await request(`${origin}/api/${path}`, {
      method: 'GET', redirect: 'error', credentials: 'omit', cache: 'no-store', signal,
    });
    if (!response.ok || response.redirected) throw new Error('Cloud request failed');
    const body = await response.json();
    if (!isRecord(body)) throw new Error('Invalid Cloud response');
    return body;
  }

  let step = 'main branch';
  try {
    const branch = mainBranch((await read(`project_branches/list?project=${key}`)).branches);
    if (!branch) return { ...result, status: 'MISMATCH', reason: 'Could not confirm main as the primary branch' };

    step = 'latest analysis';
    const { analyses } = await read(`project_analyses/search?project=${key}&branch=main&ps=1`);
    const latest = Array.isArray(analyses) && analyses[0];
    if (!isRecord(latest) || typeof latest.key !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/u.test(latest.key)
        || typeof latest.revision !== 'string') {
      return { ...result, status: 'MISSING', reason: 'No identifiable main analysis with a Git revision' };
    }
    if (latest.revision !== revision) {
      return { ...result, status: 'STALE', reason: 'The latest main analysis is for a different commit' };
    }
    result.analysisId = latest.key;
    if (typeof latest.date === 'string' && Number.isFinite(Date.parse(latest.date))) {
      result.analyzedAt = new Date(latest.date).toISOString();
    }

    // A branch-only status could refer to a newer analysis by the time this request runs.
    step = 'quality gate';
    const { projectStatus } = await read(`qualitygates/project_status?analysisId=${latest.key}`);
    return { ...result, ...gateVerdict(projectStatus, branch.status) };
  } catch {
    return { ...result, status: 'UNAVAILABLE', reason: `Could not read the SonarQube ${step}` };
  }
}
