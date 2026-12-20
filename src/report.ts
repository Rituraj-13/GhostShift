import type { Decision } from './maintenance.ts';
import { scenarios, versions } from './model.ts';

const names = {
  success: 'Success', mapper_error: 'Mapper error', pre_aborted: 'Already aborted', active_abort: 'Active abort',
};
const escape = (value: string | number) => String(value).replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const count = (value: number | null | undefined) => typeof value === 'number' ? value.toLocaleString('en-US') : '—';
const releases = versions.map(id => '7.0.' + id.slice(2));
const totalTrials = releases.length * scenarios.length * 2;
const modeLabel = (d: Decision) => d.mode === 'offline' ? 'Offline · deterministic' : 'Local · live agents';
const callLabel = (d: Decision) => d.mode === 'offline' ? `${count(d.calls)} model calls`
  : `${count(d.calls)} / ${count(d.maxCalls)} model calls`;
const result = (d: Decision, version: string, path: typeof scenarios[number]) =>
  d.matrix.find(row => row.version === version && row.scenario === path);
const activeNote = 'Active abort shows the last fresh signal in each trial. The other paths reuse one signal.';
const missingNote = 'A dash marks missing evidence. A question mark indicates an inconclusive trial pair.';
const middleNote = 'Both still accumulate listeners when the signal is already aborted.';
const skipMiddle = (d: Decision) => ['7.0.3', '7.0.5'].every(version => result(d, version, 'pre_aborted')?.classification === 'growth');

function comparison({ baseline, candidate }: Decision) {
  const cell = (value?: number) => value == null ? '<td>—</td>'
    : `<td class="${value ? 'bad' : 'good'}"><b aria-hidden="true">${value ? '×' : '✓'}</b>${count(value)}</td>`;
  return `<section><h2>Cleanup check</h2>
    <p>Added listeners after one call per path.</p>
    <table aria-label="Listener counts after a single call">
      <thead><tr><th scope="col">Path</th><th scope="col">${escape(baseline?.version ?? 'Baseline')}</th>
      <th scope="col">${escape(candidate?.version ?? 'Candidate')}</th></tr></thead>
      <tbody>${scenarios.map((key, i) => `<tr><th scope="row">${names[key]}</th>
        ${cell(baseline?.retained[i])}${cell(candidate?.retained[i])}</tr>`).join('')}</tbody>
    </table><p class="note">${baseline && candidate
      ? 'Both releases passed the behavior checks. Zero means no added listener remained.'
      : 'A dash marks missing evidence. Zero means no added listener remained.'}</p></section>`;
}

function calibration(d: Decision) {
  const rows = releases.map(version => {
    const cells = scenarios.map(path => {
      const row = result(d, version, path);
      const kind = !row || row.classification === 'inconclusive' ? 'warn'
        : row.classification === 'clean' ? 'good' : 'bad';
      return `<td class="${kind}">${row?.observed.map(count).join('<span> / </span>') ?? '—'}
        ${kind === 'warn' && row ? '<sup>?</sup>' : ''}</td>`;
    });
    return `<tr><th scope="row">${escape(version)}</th>${cells.join('')}</tr>`;
  });
  return `<section class="matrix"><h2>Release calibration <small>${count(d.trials)} / ${totalTrials} trials</small></h2>
    <p>Added listeners in trial 1 / trial 2, each after 1,000 calls.</p>
    <table aria-label="Retained listeners by release, scenario and trial">
      <thead><tr><th scope="col">p-map</th>${scenarios.map(path =>
        `<th scope="col">${names[path]}</th>`).join('')}</tr></thead>
      <tbody>${rows.join('')}</tbody>
    </table><p class="note">${activeNote}</p></section>`;
}

function audit(d: Decision) {
  return `<section class="audit"><h2>Agent handoffs <small>${callLabel(d)}</small></h2>
    ${d.handoffs.map((h, i) => `<details>
      <summary><span class="index">${String(i + 1).padStart(2, '0')}</span>
        <strong>${escape(h.role)}</strong> → ${escape(h.action)}</summary>
      <p>${escape(h.justification)}</p><p><strong>Uncertainty</strong> · ${escape(h.uncertainty)}</p>
      <p class="note">Finding <code>${escape(h.findingId)}</code> · Revision <code>${escape(h.revision)}</code></p>
      <p class="note">Evidence <code>${h.evidenceIds.map(escape).join(', ')}</code></p>
    </details>`).join('') || '<p>No handoffs recorded.</p>'}
    <details><summary>Run timeline · ${d.events.length} events</summary>
      <p><a href="events.jsonl">Stage log ↗</a></p>
      ${d.events.map(e => `<p><time>${escape(e.at)}</time> · <strong>${escape(e.stage)}</strong> · ${escape(e.outcome)}</p>`)
        .join('') || '<p>No events recorded.</p>'}
    </details>
    <details><summary>Run details and receipts</summary>
      <p>Run <code>${escape(d.runId)}</code> · Calibration <code>${escape(d.calibrationRunId ?? '—')}</code></p>
      <p>Optional Vortex · ${d.vortex.ready ? 'Ready' : 'Unavailable'} · ${escape(d.vortex.project ?? '—')} · ${escape(d.vortex.reason)}</p>
      ${[d.baseline, d.candidate].map(s => s ? `<p><strong>p-map ${escape(s.version)}</strong><br>
        Test <code>${escape(s.testHash)}</code><br>Manifest <code>${escape(s.manifestHash)}</code></p>` : '').join('')}
      ${d.receipts.map(r => `<p><strong>${escape(r.stage)}</strong> · Session prefix <code>${escape(r.sessionPrefix)}</code>
        · Requests ${count(r.requests)} · Provider attempts ${count(r.providerAttempts)}
        · Input tokens ${count(r.inputTokens)} · Output tokens ${count(r.outputTokens)}</p>`).join('') || '<p>No receipts recorded.</p>'}
    </details></section>`;
}

// A vector night skyline, kept inline so the brief can travel with its evidence.
const skyline = `<svg viewBox="0 0 456 238" aria-hidden="true" class="sky">
  <defs>
    <linearGradient id="dawn" x2="0" y2="1"><stop stop-color="#7f6fe5" stop-opacity="0"/>
      <stop offset=".74" stop-color="#7563d4" stop-opacity=".55"/><stop offset="1" stop-color="#ed9784"/></linearGradient>
    <linearGradient id="veil"><stop/><stop offset=".36" stop-color="white"/><stop offset=".88" stop-color="white"/><stop offset="1"/></linearGradient>
    <mask id="fade"><rect width="456" height="238" fill="url(#veil)"/></mask>
    <path id="star" d="M0-7 1.6-1.6 7 0 1.6 1.6 0 7-1.6 1.6-7 0-1.6-1.6Z"/>
    <pattern id="windows" width="10" height="12" patternUnits="userSpaceOnUse"><path d="M0 0h3v5H0Z" fill="#9d87ec" opacity=".45"/></pattern>
  </defs>
  <g mask="url(#fade)">
    <rect width="456" height="238" fill="url(#dawn)"/>
    <circle cx="323" cy="113" r="76" fill="#ffe6ac"/>
    <path fill="#f7c295" d="M263 160h120a76 76 0 0 1-120 0m-8-12h136v5H255Zm-5-9h146v3H250Z"/>
    <path fill="#514683" d="M0 238V150h84v-16h26v27h19v-8h42v-14h32v15h46v-35h13v-7h11v7h8v47h20v-15h19v8h34v-30h18v-19h25v30h59v98Z"/>
    <defs><path id="city" d="M0 238V174h102v-54h8v-9h12v9h9v74h21v-19h43v27h60v-30h28v22h47v-38h11v-9h12v9h13v-32h21v-14h9v14h13v40h47v74Z"/></defs>
    <use href="#city" fill="#28274c"/><use href="#city" fill="url(#windows)"/>
    <path fill="#10121e" d="M0 238v-63h72v29h62v-15h39v15h101v11h31v-27h32v8h46v-16h73v58Z"/>
    <path stroke="#ffc691" stroke-width="4" stroke-dasharray="3 7" d="M100 137h25m202 30h29m24-28h20m-273 85h17m165-21h10m18 11h32"/>
    <g fill="#edeaff"><use href="#star" x="134" y="62"/><use href="#star" x="228" y="25"/><use href="#star" x="394" y="74"/>
      <path stroke="#dad6ff" stroke-width="2" d="M83 88h2m24-54h2m48-5h2m7 53h2m93-48h2m120 4h2m18 58h2m-253 37h2"/></g>
  </g>
  <g stroke="#151633" stroke-width="5" stroke-linejoin="round">
    <path fill="#c7bcff" d="M144 161q29-5 35-49 4-49 48-49 51 0 51 51v62q-13-2-27-15-16 27-36 6-23 24-38 2-18 6-33-8Z"/>
    <path fill="#f3f0ff" stroke="none" d="M167 155q12-14 15-43 4-46 45-46 48 0 48 48v52l-25-15q-16 27-35 6-21 26-36 1Z"/>
    <path fill="#161635" stroke-linecap="round" stroke-width="9" d="M219 106v11m29-11v11"/>
    <path stroke="#aa99f4" stroke-width="9" stroke-linecap="round" d="m291 145 26 26"/>
    <circle cx="272" cy="125" r="27" fill="#ab97ff"/><circle cx="272" cy="125" r="19" stroke-width="3" fill="#98dddf"/>
    <path stroke="white" fill="none" stroke-linecap="round" d="M260 123q1-7 9-9"/>
    <ellipse transform="rotate(-38 302 157)" fill="#f3f0ff" cx="302" cy="157" rx="12" ry="9"/>
  </g>
</svg>`;

const css = `
:root{color-scheme:dark;--bg:#10121e;--panel:#181b2c;--line:#303448;--ink:#f6f6ff;--muted:#b3bad2;
  --accent:#b9adff;--good:#6ce8bd;--bad:#ff949f;--warn:#ffd391;--mono:ui-monospace,"Liberation Mono",monospace}
*{box-sizing:border-box}
body{margin:0 auto;width:min(92vw,1160px);background:var(--bg);color:var(--ink);
  font:15px/1.55 system-ui,sans-serif;overflow-wrap:anywhere}
header,header div,footer,.mode,h2,.gate{display:flex;align-items:center;gap:12px}
header,footer,h2{justify-content:space-between}
header{padding:19px 0;border-bottom:1px solid var(--line)}
.logo{font-size:21px;font-weight:750;letter-spacing:-.7px;gap:8px}
.logo span{padding-left:16px;margin-left:9px;border-left:1px solid var(--line);font:500 15px system-ui;letter-spacing:0;color:var(--muted)}
a{color:var(--ink);font:13px var(--mono);text-decoration:none;border:1px solid #515673;padding:8px 12px;border-radius:7px}
a:hover,summary:hover{color:var(--accent)}
:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
.mode,.gate,small,.note,footer{font-size:13px;color:var(--muted);font-weight:450;letter-spacing:0}
.mode{margin-right:6px;gap:8px}
.mode:before,.status:before{content:"";display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--accent)}
.hero{position:relative;padding:42px 0 36px;isolation:isolate}
.sky{position:absolute;right:0;bottom:0;width:40%;z-index:-1}
.hero>div{max-width:63%}
.status{display:flex;align-items:center;gap:10px;font:700 13px var(--mono);letter-spacing:.09em;text-transform:uppercase}
.status:before{background:currentColor;box-shadow:0 0 0 4px color-mix(in srgb,currentColor 12%,transparent);margin-left:4px}
h1{font-size:clamp(31px,4.5vw,57px);line-height:1.1;margin:16px 0 12px;letter-spacing:-.052em}
h1 span{color:var(--accent);font-weight:400}
p{color:var(--muted);margin:5px 0 17px}
.hero p{font-size:16px;max-width:60ch}
.gate{gap:8px}
.cards{display:grid;grid-template-columns:1fr 1.64fr;gap:18px}
section{background:var(--panel);border:1px solid var(--line);padding:22px 24px;border-radius:15px;min-width:0}
h2{font-size:21px;line-height:1.35;letter-spacing:-.03em;margin:0}
small{white-space:nowrap;font-family:var(--mono)}
table{width:100%;border-collapse:collapse;font-size:14px}
th,td{text-align:center;padding:10px 0;border-bottom:1px solid var(--line);line-height:23px}
th{font-weight:500}
th:first-child{text-align:left}
thead th{color:var(--muted);font-size:13px}
td,.matrix tbody th,time,code{font-family:var(--mono)}
td{font-weight:600}
td span{color:var(--muted);font-weight:400}
td b{display:inline-grid;place-items:center;font:700 15px/20px system-ui;width:20px;
  margin-right:8px;background:color-mix(in srgb,currentColor 11%,transparent);border-radius:50%}
.good{color:var(--good)}.bad{color:var(--bad)}.warn{color:var(--warn)}
.note{margin:15px 0 0}
aside{border-left:3px solid var(--accent);margin:20px 0 28px;padding:10px 16px;color:var(--muted)}
aside strong{color:var(--accent);margin-right:7px}
.audit h2{margin-bottom:14px}
.audit+.audit{margin-top:18px}
.audit p a{display:inline-block;padding:4px 9px}
header div{flex-wrap:wrap}
details{border-top:1px solid var(--line)}
details:last-child{margin-bottom:-10px}
summary{padding:14px 0;cursor:pointer;color:var(--muted)}
summary strong{text-transform:capitalize;color:var(--ink);margin-right:6px}
summary::marker,.index{color:var(--accent)}
.index{font:14px var(--mono);margin:0 14px}
details p{max-width:85ch}
details .note{margin:8px 0}
details[open]{padding-bottom:12px}
footer{padding:18px 0 30px}
@media(max-width:1060px){
  section{padding:18px}
  .cards{grid-template-columns:1fr 1.55fr}
  table,thead th{font-size:12px}
}
@media(max-width:920px){
  .cards{grid-template-columns:1fr}
  table{font-size:14px}
  .logo span{display:none}
  .hero{padding:30px 0}
}
@media(max-width:680px){
  header,footer{flex-wrap:wrap}
  header{padding:13px 0;gap:8px}
  header div:last-child{gap:7px}
  header a{padding:5px 8px;font-size:12px}
  .mode{font-size:12px;gap:6px;margin-right:0}
  .hero>div{max-width:none}
  .hero{padding:24px 0 0}
  .sky{position:relative;width:80%;margin:-8px auto 0;display:block;max-width:290px}
  .hero p{font-size:15px}
  .matrix table{table-layout:fixed;font-size:12px}
  .matrix td span{display:block;line-height:12px}
  .matrix th{line-height:1.3}
  h2{flex-wrap:wrap;gap:4px;font-size:19px}
  section{padding:14px}
  footer{gap:2px}
}
@media(max-width:389px){.mode{flex-basis:100%}}
@media print{
  :root{color-scheme:light;--bg:white;--ink:#111;--muted:#333;--panel:white;--line:#ccc;--accent:#504089;
    --good:#006c4a;--bad:#b02035;--warn:#885500}
  body{width:100%;font-size:11pt}
  .sky,a{display:none}
  .hero>div{max-width:none}
  .hero{padding:20px 0}
  .cards{display:block}
  .cards section,details{break-inside:avoid;margin-bottom:12px}
  details::details-content{content-visibility:visible;display:block}
  summary{padding:8px 0}
}`;

export function renderReport(decision: Decision): string {
  const { status, reason, baseline, candidate } = decision;
  const heading = baseline && candidate
    ? `p-map ${escape(baseline.version)} <span>→</span> ${escape(candidate.version)}`
    : 'p-map listener check';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>GhostShift · Morning brief · ${escape(status)}</title>
<style>${css}</style>
</head>
<body>
<header>
  <div class="logo"><svg width="28" height="30" viewBox="0 0 28 30" aria-hidden="true">
    <path fill="#b9adff" d="M1 28V14a13 13 0 0 1 26 0v14l-6-4-7 5-7-5Z"/>
    <path stroke="#10121e" stroke-linecap="round" stroke-width="3.6" d="M10 12v4m8-4v4"/>
  </svg>GhostShift<span>Night Shift · Morning brief</span></div>
  <div><span class="mode">${modeLabel(decision)}</span>
  <a href="report.md">Summary ↗</a> <a href="decision.json">JSON ↗</a></div>
</header>
<main>
  <div class="hero"><div>
    <div class="status ${status === 'verified' ? 'good' : 'warn'}">Queue sample · ${escape(status)}</div>
    <h1>${heading}</h1><p>${status === 'verified' && candidate?.clean
      ? 'No extra abort listeners remained on any of the four paths. ' : ''}${escape(reason)}</p>
    <div class="gate"><svg width="14" height="16" viewBox="0 0 14 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
      <rect x="1" y="7" width="12" height="8" rx="1.5"/><path d="M3 7V5a4 4 0 0 1 8 0v2m-4 3v2"/>
    </svg>Review held · Production held</div>
  </div>${skyline}</div>
  <div class="cards">${comparison(decision)}${calibration(decision)}</div>
  <aside>${skipMiddle(decision) ? '<strong>Why skip 7.0.3 and 7.0.5?</strong> ' + middleNote : missingNote}</aside>
  ${decision.endurance ? `<section class="audit">
    <h2>Candidate endurance <small>${count(decision.endurance.seconds)} seconds</small></h2>
    <p>${count(decision.endurance.calls)} queue calls in ${count(decision.endurance.batches)} batches on one worker.
    The maximum added listener count after each batch was ${count(decision.endurance.maxRetained)}.
    Peak resident memory was ${count(Math.ceil(decision.endurance.peakRssBytes / 1048576))} MiB.</p>
    <p class="note">${escape(decision.endurance.startedAt)} to ${escape(decision.endurance.finishedAt)} ·
    ${enduranceLabel(decision)} ·
    ${/^endurance-[0-9a-f-]{36}\.jsonl$/.test(decision.endurance.log) ? `<a href="${escape(decision.endurance.log)}">Batch log ↗</a>` : ''}</p>
  </section>` : ''}
  ${audit(decision)}
</main>
<footer>GhostShift · Night Shift morning brief <span>Listener counts cannot establish retained bytes.</span></footer>
</body></html>`;
}

function enduranceLabel(d: Decision) {
  if (d.endurance?.seconds !== 21_600) return 'Short diagnostic run';
  return d.mode === 'local' ? 'Six-hour candidate run' : 'Six-hour offline test';
}

// Keep the portable summary limited to host measurements and the tested dependency change.
export function renderMarkdown(d: Decision): string {
  const { baseline, candidate, status } = d;
  const pin = (version: string | undefined, fallback: string) =>
    version && releases.includes(version) ? version : fallback;
  const lines = [
    '# GhostShift · Morning brief', '',
    `**Queue sample · ${escape(status)}** · ${modeLabel(d)} · ${callLabel(d)}`, '',
    'Local queue example only. Review and production remain on hold.', '',
  ];
  if (status === 'verified' && baseline && candidate
    && releases.includes(baseline.version) && releases.includes(candidate.version)) {
    lines.push('The same regression test ran on both copies. The dependency in `package.json` changed by one line.', '',
      '```diff', `-    "p-map": "${baseline.version}"`, `+    "p-map": "${candidate.version}"`, '```', '');
  }
  lines.push('## Added listeners after one call per path', '',
    `| Path | ${pin(baseline?.version, 'Baseline')} | ${pin(candidate?.version, 'Candidate')} |`,
    '| --- | ---: | ---: |',
    ...scenarios.map((key, i) => `| ${names[key]} | ${count(baseline?.retained[i])} | ${count(candidate?.retained[i])} |`), '',
    `## Calibration · ${count(d.trials)} / ${totalTrials} trials`, '',
    'Each cell shows added listeners in trial 1 / trial 2 after 1,000 calls per trial.', '',
    `| p-map | ${scenarios.map(key => names[key]).join(' | ')} |`, '| --- | ---: | ---: | ---: | ---: |');
  for (const version of releases) {
    const values = scenarios.map(key => {
      const row = result(d, version, key);
      if (!row) return '—';
      return row.observed.map(count).join(' / ') + (row.classification === 'inconclusive' ? ' ?' : '');
    });
    lines.push(`| ${version} | ${values.join(' | ')} |`);
  }
  lines.push('', activeNote, '',
    skipMiddle(d) ? '**Why skip 7.0.3 and 7.0.5?** ' + middleNote : missingNote, '');
  if (d.endurance) lines.push('## Candidate endurance', '',
    `${count(d.endurance.calls)} calls in ${count(d.endurance.batches)} batches over ${count(d.endurance.elapsedMs)} ms. The maximum number of added listeners after drain was ${count(d.endurance.maxRetained)}.`,
    enduranceLabel(d) + '.', '');
  lines.push('Listener counts cannot establish retained bytes. [Full report](report.html) · [Decision data](decision.json)', '');
  return lines.join('\n');
}
