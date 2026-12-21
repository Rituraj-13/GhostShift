export interface Handover {
  mode: 'live' | 'live-diagnostic' | 'offline-rehearsal';
  status: 'verified' | 'incomplete';
  seconds: number;
  startedAt: string;
  finishedAt: string;
  runId: string;
  roles: string;
  log: string;
  calls: number;
  batches: number;
  peak: number;
  requests: number;
  revision: string;
  analysis: string;
  retained?: number;
  repositoryEvidence: boolean;
  accepted: string[];
  rejected: string[];
  held: string[];
  plan: string[];
  watch: string;
  memory: string;
  proof?: { pr: number; sha: string; status: 'pass' | 'hold'; reason: string };
  incidents: string[];
}

const html = (s: string) => s.replace(/[&<>"']/gu, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const md = (s: string) => html(s.replaceAll(/[\r\n]+/gu, ' ')).replaceAll(/([\\`*_[\]])/gu, '\\$1');
const number = (n: number) => Number.isFinite(n) && n >= 0
  ? n.toLocaleString('en-US', { maximumFractionDigits: 1 }) : 'Not recorded';
const mode = (d: Handover) => ({
  live: 'Live attempt',
  'live-diagnostic': 'Live diagnostic',
  'offline-rehearsal': 'Offline rehearsal',
})[d.mode];

function timing(d: Handover): string {
  const elapsed = (Date.parse(d.finishedAt) - Date.parse(d.startedAt)) / 1000;
  return `Elapsed ${Number.isFinite(elapsed) && elapsed >= 0 ? number(elapsed) + ' s' : 'not recorded'} · Target ${number(d.seconds)} s`;
}

function attempt(d: Handover): string {
  return d.mode === 'live'
    ? 'Check the original log for 360 continuous minutes.'
    : 'Excluded from official six-hour attempt evidence.';
}

function proof(d: Handover): string {
  const p = d.proof;
  if (!p) return 'Draft comparison skipped. Keep changes local.';
  return `Draft #${p.pr} · ${p.status} · ${p.sha.slice(0, 12)} · ${p.reason}`;
}

function links(d: Handover): { label: string; url: string }[] {
  const repo = 'https://github.com/Rituraj-13/GhostShift';
  const cloud = 'https://sonarcloud.io/dashboard?id=Rituraj-13_GhostShift';
  const refs = [{ label: 'Main analysis', url: cloud }];
  if (/^[a-f0-9]{40}$/u.test(d.revision)) refs.push({ label: 'Source', url: repo + '/commit/' + d.revision });
  if (d.proof?.pr === 1) refs.push({ label: 'Draft #1', url: repo + '/pull/1' },
    { label: 'PR analysis', url: cloud + '&pullRequest=1' }, { label: 'Checks', url: 'candidate-gate.json' });
  if (d.repositoryEvidence) refs.push({ label: 'Repository trials', url: 'watch.json' });
  return refs;
}

const logName = (d: Handover) => /^recovery-[a-f0-9-]{36}\.jsonl$/u.test(d.log) ? d.log : 'night.jsonl';

const mascot = `<svg width="52" height="58" viewBox="0 0 52 58" aria-hidden="true">
<path fill="#c8beff" d="M6 49V26a20 20 0 0 1 40 0v23l-10-5-10 7-10-7Z"/>
<path d="m16 27 6 2m8 0 6-2m-12 9q2 2 4 0" fill="none" stroke="#11182b" stroke-width="2.5" stroke-linecap="round"/>
<path fill="#91eed0" d="m35 5 9-3-4 7 7-2-1 3-12 3 5-8-5 2Z"/></svg>`;

const css = `
:root{color-scheme:dark;background:#10172a;color:#f3f3ff;font:14px/1.45 system-ui,sans-serif}
*{box-sizing:border-box}body{max-width:920px;margin:auto;padding:26px;overflow-wrap:anywhere}
header,nav,.stats{display:flex;gap:16px;align-items:center;flex-wrap:wrap}
header{justify-content:space-between}header>div{display:flex;gap:12px;align-items:center}
h1{font-size:30px;letter-spacing:-.04em;margin:0}h2{font-size:16px;margin:0 0 8px;color:#c8beff}
p{margin:7px 0}small,footer{color:#b9c4dc}a{color:#91eed0;text-underline-offset:3px}
a:focus-visible{outline:2px solid #c8beff;outline-offset:4px}
.attention{border-left:4px solid #91eed0;margin:20px 0;padding:14px;background:#1a2440}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
section{border:1px solid #39435c;border-radius:10px;padding:14px;min-width:0}
.stats{margin:16px 0}.stats p{flex:1;min-width:110px}.stats b{display:block;color:#91eed0;font-size:21px}
ul,ol{padding-left:19px;margin:6px 0}li{margin:4px 0}
footer{margin-top:16px;font-size:12px}.wide{grid-column:1/-1}
@media(max-width:600px){body{padding:16px}.grid{grid-template-columns:1fr}h1{font-size:26px}}
@page{size:A4;margin:12mm}
@media print{
:root{color-scheme:light;background:white;color:#172039;font-size:9pt}
body{padding:0;max-width:none}h1{font-size:23pt}h2,a{color:#413778}
small,footer{color:#38425a}.attention{background:white;border-color:#27755f;margin:10px 0}
.stats{margin:8px 0}.stats b{color:#216650;font-size:16pt}
section{padding:9px;border-color:#c2c7d2}section,li{break-inside:avoid}
.grid{gap:8px}footer{margin-top:9px}
}`;

export function handoverHtml(d: Handover): string {
  const list = (title: string, rows: string[], empty: string) =>
    `<section><h2>${title}</h2>${rows.length
      ? `<ul>${rows.map(s => `<li>${html(s)}</li>`).join('')}</ul>`
      : `<p>${empty}</p>`}</section>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>GhostShift morning brief</title><style>${css}</style></head><body>
<header><div>${mascot}<div><small>GHOSTSHIFT · MORNING HANDOVER</small><h1>Morning decisions</h1></div></div>
<nav aria-label="Evidence"><a href="dashboard.html">Dashboard</a><a href="${logName(d)}">Run log</a></nav></header>
<div class="attention"><strong>${html(mode(d))} · ${html(d.status)}</strong>
<p>${html(proof(d))}</p>
<p>${html(d.watch)}</p><small>No automatic approval. Nothing here authorizes merge or deployment.</small></div>
<p>${html(timing(d))} · ${html(attempt(d))}</p>
<div class="stats">${[
  [number(d.calls), 'Model attempts'], [number(d.requests), 'Queue operations'],
  [number(d.batches), 'Batches'], [number(d.peak), 'Peak RSS · MiB'],
].map(([value, label]) => `<p><b>${html(value!)}</b>${html(label!)}</p>`).join('')}</div>
<div class="grid">
${list('Held · human decision', d.held, 'No held changes recorded.')}
${list('Failures and incidents', d.incidents, 'No execution failures recorded.')}
${list('Accepted · local review only', d.accepted, 'No accepted changes recorded.')}
${list('Rejected · decision rationale', d.rejected, 'No rejected changes recorded.')}
${list('Review order', d.plan, 'No review order supplied.')}
<section><h2>Continuity</h2><p>${html(d.memory || 'No continuity note supplied.')}</p>
<p>${html(d.roles)}</p>
<p>${links(d).map(l => `<a href="${html(l.url)}">${html(l.label)}</a>`).join(' · ')}</p></section>
</div><footer>Run ${html(d.runId)}<br>Started ${html(d.startedAt)} · Finished ${html(d.finishedAt)}<br>Main ${html(d.revision)}<br>Analysis ${html(d.analysis)} · Max. extra listeners per batch ${html(String(d.retained ?? "unconfirmed"))}</footer>
</body></html>`;
}

export function handoverMarkdown(d: Handover): string {
  const group = (title: string, rows: string[]) =>
    `## ${title}\n\n${rows.length ? rows.map(s => `- ${md(s)}`).join('\n') : 'None recorded.'}\n`;
  return [
    '# GhostShift morning brief', `${md(mode(d))} · ${md(d.status)}`,
    '## Human attention', md(proof(d)), md(d.watch), 'No automatic approval. Nothing here authorizes merge or deployment.',
    md(timing(d)), attempt(d),
    md(`${number(d.calls)} model attempts · ${number(d.requests)} queue operations · ${number(d.batches)} batches · Peak ${number(d.peak)} MiB RSS`),
    group('Held', d.held), group('Failures and incidents', d.incidents),
    group('Accepted for local review only', d.accepted), group('Rejected and rationale', d.rejected),
    group('Review order', d.plan), '## Continuity', md(d.memory || 'No continuity note supplied.'),
    md(d.roles),
    md(`Run ${d.runId} · Started ${d.startedAt} · Finished ${d.finishedAt} · Main ${d.revision} · Analysis ${d.analysis} · Max. extra listeners per batch ${d.retained ?? 'unconfirmed'}`),
    '[Dashboard](dashboard.html) · [Run log](${logName(d)})',
    ...links(d).map(l => `[${l.label}](<${l.url.replace(/[<>\r\n\\]/gu, c => encodeURIComponent(c))}>)`), '',
  ].join('\n\n');
}
