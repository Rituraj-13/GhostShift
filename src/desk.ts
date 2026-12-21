// A public projection of the shift. No store, provider response or client log access.
export interface Desk {
  runId: string;
  mode: 'live' | 'offline-rehearsal' | 'live-diagnostic';
  state: 'running' | 'verified' | 'blocked' | 'interrupted';
  startedAt: string;
  at: string;
  seconds: number;
  completed: number;
  calls: number;
  maxCalls: number;
  peakRssBytes: number;
  retained: number;
  revision: string;
  analysisId: string;
  sonar: { total: number; action: string; reason: string; rules: string[] };
  events: { at: string; stage: string; outcome: string; role?: string }[];
  changes: {
    name: string; from: string; to: string;
    status: 'accepted' | 'rejected' | 'held' | 'pending';
    reason: string;
    tests: { label: string; before: boolean; after: boolean }[];
  }[];
  history: { at: string; calls: number; peakRssBytes: number }[];
  restored: number;
  note: string;
  patch?: boolean;
  plan?: { samples: number; queue: { name: string; action: string; reason: string }[] };
  recoveryLog?: string;
  watch?: { calls: number; summary: string; confirmed: boolean };
  brief?: boolean;
  compared?: boolean;
}

const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const stamp = (s: string) => s.slice(0, 19).replace('T', ' ') + ' UTC';
const modes = { 'offline-rehearsal': 'Offline rehearsal', 'live-diagnostic': 'Live diagnostic', live: 'Live attempt' };
const titles = { running: 'Dependency watch', verified: 'Morning brief', blocked: 'Shift blocked', interrupted: 'Shift interrupted' };
const evidence = (d: Desk) => [
  ...(d.brief ? [['Handover', 'handover.html']] : []),
  ...(d.compared ? [['Draft checks', 'candidate-gate.json']] : []),
  ...(d.watch ? [['Repository trials', 'watch.json']] : []),
  ...(d.watch?.confirmed ? [['Separate repository diff', 'watch.patch']] : []),
  ...(d.state === 'verified' ? [['Queue report', 'report.html'], ['Decision', 'decision.json'], ['Stage log', 'events.jsonl']] : []),
  ...(d.state === 'verified' && d.patch ? [['Manifest diff', 'proposals.patch']] : []),
  ...(d.recoveryLog && /^recovery-[0-9a-f-]{36}\.jsonl$/u.test(d.recoveryLog) ? [['Recovery log', d.recoveryLog]] : []),
];

const count = (n: number) => n.toLocaleString('en-US');
const clock = (s: string) => s.slice(11, 19);
const mib = (bytes: number) => (bytes / 1048576).toLocaleString('en-US', { maximumFractionDigits: 1 }) + ' MiB';
const target = (d: Desk) => `${count(d.seconds)} s target` + (d.mode === 'live' ? '' : ' · Excluded from six-hour evidence');
const batches = (d: Desk) => `${count(d.completed)} / ${count(d.seconds)} batches`;

// Each series is cumulative. Preserve the endpoints, place samples by time
// (the recording cadence can vary), and scale from zero to the last value.
function series(history: Desk['history'], key: 'calls' | 'peakRssBytes') {
  const first = history[0], last = history.at(-1)!;
  const title = key === 'calls' ? 'Queue operations' : 'Peak RSS';
  const format = key === 'calls' ? count : mib;
  const start = Date.parse(first.at), span = Date.parse(last.at) - start;
  const step = Math.ceil(history.length / 300);
  const points = history.filter((_, i) => i % step === 0 || i === history.length - 1)
    .map(point => {
      const x = span > 0 ? 300 * (Date.parse(point.at) - start) / span : 300;
      const y = 60 * (1 - point[key] / Math.max(1, last[key]));
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');
  return `<figure class="${key}">
    <figcaption>${title}<strong>${format(last[key])}</strong></figcaption>
    <svg viewBox="0 -6 306 72" preserveAspectRatio="none" role="img"
      aria-label="${title} from ${format(first[key])} to ${format(last[key])}">
      <path d="M0 0H300M0 30H300M0 60H300" stroke="var(--line)" stroke-dasharray="3 4"/>
      ${span > 0 ? `<polygon points="0,60 ${points} 300,60" fill="currentColor" opacity=".1"/>
      <polyline points="${points}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>` : ''}
      <path d="M300 ${last[key] === 0 ? 60 : 0}v.01" stroke="currentColor" stroke-linecap="round" stroke-width="7" vector-effect="non-scaling-stroke"/>
    </svg>
    <div class="axis">${span > 0 ? escape(clock(first.at)) : 'First sample'} <span>${escape(clock(last.at))} UTC</span></div>
  </figure>`;
}

function workload(d: Desk) {
  const progress = d.seconds > 0 ? Math.floor(1000 * d.completed / d.seconds) / 10 : 0;
  const history = d.history.length
    ? `<div class="plots">${series(d.history, 'calls')}${series(d.history, 'peakRssBytes')}</div>`
    : `<p>${d.state === 'running' ? 'Awaiting the first batch' : 'No workload samples recorded.'}</p>`;
  return `<section class="workload">
    <h2>Queue workload <small>${batches(d)}</small></h2>
    <div class="track"><progress aria-label="Completed batches" value="${d.completed}" max="${d.seconds}"></progress>${d.completed && !progress ? '&lt;0.1' : progress}%</div>
    ${history}
    <div class="retained">Retained listeners <strong>${d.completed ? count(d.retained) : '—'}</strong><span>${target(d)}</span></div>
  </section>`;
}

const plural = (n: number, word: string) => `${count(n)} ${word}${n === 1 ? '' : 's'}`;
const budget = (d: Desk) => d.maxCalls === 0 ? plural(d.calls, 'model call')
  : `${count(d.calls)} / ${count(d.maxCalls)} model calls`;
const recovery = (d: Desk) => `${plural(d.restored, 'stage')} restored. Workload intervals remain separate.`;

function handoffs(d: Desk) {
  const events = d.events.toReversed().map(e => `<li>
    <time datetime="${escape(e.at)}" title="${escape(stamp(e.at))}">${escape(clock(e.at))}</time>
    <div><b>${escape(e.role ?? e.stage)}</b>${e.role ? ` <span>· ${escape(e.stage)}</span>` : ''}
    <span class="action">→ ${escape(e.outcome)}</span></div>
  </li>`).join('');
  return `<section class="handoffs">
    <h2>Agent handoffs <small>${budget(d)}</small></h2>
    ${d.restored ? `<p class="recovery">${recovery(d)}</p>` : ''}
    ${events ? `<div class="legend">${plural(d.events.length, 'event')} · Latest first · UTC</div><ol>${events}</ol>`
      : '<p>No stages recorded yet.</p>'}
  </section>`;
}

function assessment(d: Desk) {
  const s = d.sonar;
  return `<section class="cloud">
    <h2>SonarQube Cloud <small>${plural(s.total, 'open issue')}</small></h2>
    <p><b>${escape(s.action)}</b> · ${escape(s.reason)}</p>
    ${s.rules.length ? `<p><code>${s.rules.map(escape).join(' · ')}</code></p>` : ''}
    <dl><dt>Revision</dt><dd>${escape(d.revision)}</dd>
      <dt>Analysis ID</dt><dd>${escape(d.analysisId)}</dd></dl>
  </section>`;
}

const pass = (ok: boolean) => ok ? 'Pass' : 'Fail';
const scope = 'Accepted changes stay local for human review. Nothing is merged or deployed.';
const states = ['accepted', 'rejected', 'held', 'pending'] as const;

function totals(d: Desk) {
  return states.flatMap(status => {
    const n = d.changes.filter(change => change.status === status).length;
    return n || status !== 'pending' ? [`${count(n)} ${status}`] : [];
  });
}

function decisions(d: Desk) {
  const plan = d.plan ? `<h3>Review order after ${count(d.plan.samples)} readings</h3>
    <ol>${d.plan.queue.map(row => `<li><b>${escape(row.action)} ${escape(row.name)}</b> · ${escape(row.reason)}</li>`).join('')}</ol>` : '';
  const result = (ok: boolean) => `<td class="${ok ? 'accepted' : 'rejected'}">${pass(ok)}</td>`;
  const rows = d.changes.map(c => `<article>
    <h3>${escape(c.name)} <code>${escape(c.from)} <span>→</span> ${escape(c.to)}</code>
      <span class="badge ${escape(c.status)}">${escape(c.status)}</span></h3>
    <p>${escape(c.reason)}</p>
    ${c.tests.length ? `<table aria-label="Regression checks for ${escape(c.name)} ${escape(c.to)}">
      <thead><tr><th scope="col">Check</th><th scope="col">Before</th><th scope="col">After</th></tr></thead>
      <tbody>${c.tests.map(t => `<tr><th scope="row">${escape(t.label)}</th>${result(t.before)}${result(t.after)}</tr>`).join('')}</tbody>
    </table>` : '<p class="missing">No test results recorded.</p>'}
  </article>`).join('');
  return `<section class="decisions"><h2>Dependency review <small>${plural(d.changes.length, 'change')}</small></h2>
    <p>${scope}</p>${plan}${rows || '<p>No proposals recorded yet.</p>'}
  </section>`;
}

// The investigator and skyline are inline vectors so a copy still works offline.
const investigator = `<svg class="sky" viewBox="0 0 500 260" aria-hidden="true">
  <defs>
    <radialGradient id="haze" cy="94%" r="94%"><stop stop-color="#ffa899"/>
      <stop offset=".44" stop-color="#6757c3"/><stop offset="1" stop-color="#29254f" stop-opacity="0"/></radialGradient>
    <linearGradient id="moon" x2="0" y2="1"><stop stop-color="#fff5c9"/><stop offset="1" stop-color="#ffbd8b"/></linearGradient>
    <linearGradient id="edges"><stop/><stop offset=".24" stop-color="white"/>
      <stop offset=".87" stop-color="white"/><stop offset="1"/></linearGradient>
    <mask id="skyline"><rect width="500" height="260" fill="url(#edges)"/></mask>
    <pattern id="lights" width="13" height="17" patternUnits="userSpaceOnUse">
      <path fill="#8474c1" d="M0 0h4v7H0Z" opacity=".65"/></pattern>
    <pattern id="tartan" width="18" height="18" patternUnits="userSpaceOnUse" patternTransform="rotate(-8)">
      <rect width="18" height="18" fill="#9d93f0"/><path stroke="#6955b4" stroke-width="6" d="M6 0v18M0 6h18" opacity=".65"/></pattern>
    <path id="star" d="M0-8Q1-1 8 0Q1 1 0 8Q-1 1-8 0Q-1-1 0-8"/>
    <path id="houses" d="M0 260V163h75v24h23v-61h10v-12h14v12h11v70h35v-28h16v49h33v-15h27v24h93v-49h35v-23h35v-31h11v-16h15v16h20v77h47v60Z"/>
  </defs>
  <g mask="url(#skyline)">
    <rect width="500" height="244" fill="url(#haze)"/>
    <circle cx="352" cy="112" r="78" fill="url(#moon)"/>
    <path stroke="#fcb089" stroke-width="5" d="M283 148h138m-132 10h126m-116 11h106"/>
    <path fill="#524888" d="M0 250V182h62v-42h24v23h36v-14h21v-10h27v36h44v-14h65v22h31v9h41v-44h13v-13h31v7h48v30h57v78Z"/>
    <use href="#houses" fill="#272549"/><use href="#houses" fill="url(#lights)"/>
    <path stroke="#272549" stroke-width="3" d="M426 110V84m-310 32V99"/>
    <path fill="#101320" d="M0 260v-44h65v-15h67v20h17v-14h49v28h98v-12h39v8h24v-30h53v-19h26v30h62v48Z"/>
    <path stroke="#ffcf91" stroke-dasharray="4 9" stroke-width="5" d="M104 140h18m-5 16h9m-39 60h32m252-50h27m-20 50h16m18-78h31m-66 95h27m16-34h6m-254 33h8"/>
    <g fill="#fff3e7"><use href="#star" x="144" y="71"/><use href="#star" x="292" y="32"/>
      <use href="#star" x="440" y="67"/><use href="#star" x="367" y="111" opacity=".7"/>
      <path stroke="#ebe6ff" stroke-width="2.5" d="M81 96h2m12-43h2m32-21h2m44 15h2m17 37h2m47-62h2m81 3h2m81 10h2m43 63h2"/></g>
  </g>
  <g stroke="#161533" stroke-width="5" stroke-linejoin="round" stroke-linecap="round">
    <path fill="#c7c0ff" d="M145 189q40-7 46-65 6-56 55-56 56 0 56 60v77q-19-5-32-21-15 30-38 7-24 28-42 2-24 11-45-4Z"/>
    <path fill="#f6f4ff" stroke="none" d="M165 182q24-11 29-58 6-52 52-52 53 0 53 56v65l-29-21q-17 30-38 7-25 28-42 2-14 6-25 1Z"/>
    <path d="M232 127v11m24-11v11" stroke-width="10"/>
    <g transform="rotate(-8 244 91)">
      <path fill="#6955b4" d="M215 106q-42 10-53 1 14-6 34-15Z"/>
      <circle cx="243" cy="49" r="7" fill="#dcd6ff"/>
      <path fill="url(#tartan)" d="M190 101q3-51 54-51 46 0 55 50Z"/>
      <path fill="#baafff" d="M224 100q43-15 75 0 26 16 4 15-39-13-79-15Z"/>
      <path fill="#8574d2" d="M200 100q-3-35 18-31 20 5 5 32-18 23-23-1Z"/>
    </g>
    <path d="M313 171l31 32" stroke-width="17"/><path stroke="#bca9ff" stroke-width="8" d="M313 171l31 32"/>
    <circle cx="294" cy="152" r="31" fill="#af9aff"/>
    <circle cx="294" cy="152" r="22" fill="#9ce2e9" stroke-width="3"/>
    <path stroke="white" fill="none" d="M280 150q2-9 11-11"/>
    <ellipse transform="rotate(-38 325 184)" cx="325" cy="184" rx="14" ry="10" fill="#f6f4ff"/>
  </g>
</svg>`;

const style = `
:root{color-scheme:dark;--bg:#101320;--panel:#191d2f;--ink:#f5f6ff;--dim:#bac1dc;--line:#353a51;
  --iris:#b9aeff;--mint:#76e8c5;--rose:#ff9eaa;--amber:#ffd293;--mono:ui-monospace,"Liberation Mono",monospace}
*{box-sizing:border-box}
body{margin:auto;width:min(92%,1180px);background:var(--bg);color:var(--ink);
  font:15px/1.5 system-ui,sans-serif;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
a{display:inline-block;padding:7px 12px;color:var(--ink);text-decoration:none;border-radius:7px;
  border:1px solid #5b6384;font:13px/1.4 var(--mono)}
a:hover{background:var(--panel);color:var(--iris);border-color:currentColor}
a:focus-visible{outline:3px solid var(--iris);outline-offset:4px}
header,footer,h2,h3,.brand,nav,.totals,.mode,.track,.axis,.retained,.hero{display:flex;gap:12px;align-items:center}
header,footer,h2,.axis,.hero{justify-content:space-between}
header,footer,h2,h3,.totals,nav{flex-wrap:wrap}
header{padding:17px 0;border-bottom:1px solid var(--line)}
.brand{font-size:21px;font-weight:750;letter-spacing:-.7px;gap:8px}
.brand span{border-left:1px solid var(--line);padding-left:18px;margin-left:10px;
  font:500 15px system-ui;letter-spacing:0;color:var(--dim)}
.hero{padding-top:10px;min-height:265px}
.hero>div{padding:20px 0 30px}
.sky{width:42%;flex:none;align-self:flex-end}
.mode{font:700 13px var(--mono);text-transform:uppercase;letter-spacing:.08em;color:var(--mint)}
.mode.blocked,.mode.interrupted,.held,.recovery{color:var(--amber)}
.mode:before{content:'';background:currentColor;width:8px;height:8px;border-radius:50%;margin-left:4px;
  box-shadow:0 0 0 4px color-mix(in srgb,currentColor 13%,transparent)}
h1{font-size:clamp(35px,4.2vw,56px);line-height:1.08;letter-spacing:-.05em;margin:14px 0 15px}
.totals{gap:10px 22px;font-size:16px}
.totals b{font-weight:600}
.accepted,.peakRssBytes{color:var(--mint)}
.rejected{color:var(--rose)}
.pending,.calls,h3 code span{color:var(--iris)}
p{margin:10px 0;color:var(--dim)}
small,.stamp,footer,.legend,.missing,.axis,time,.retained,dt{font-size:13px;color:var(--dim);font-weight:450;letter-spacing:0}
.stamp{margin-bottom:0}
.cards{display:grid;grid-template-columns:minmax(0,1.44fr) minmax(0,1fr);gap:18px}
section{background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:22px 24px;min-width:0}
h2,h3{font-size:21px;line-height:1.3;letter-spacing:-.03em;margin:0;gap:7px 12px}
small,.track,.axis,time,dd,code{font-family:var(--mono)}
.track{margin:14px 0 20px;font-size:13px;color:var(--iris)}
progress{appearance:none;flex:1;width:0;height:7px;border:none;border-radius:6px;background:var(--line);overflow:hidden}
progress::-webkit-progress-bar{background:var(--line)}
progress::-webkit-progress-value{background:var(--iris);border-radius:6px}
progress::-moz-progress-bar{background:var(--iris);border-radius:6px}
.plots{display:grid;gap:32px;grid-template-columns:1fr 1fr}
figure,dd{margin:0}
figcaption{color:var(--dim);font-size:14px}
figcaption strong{display:block;color:var(--ink);font-size:27px;letter-spacing:-.035em;line-height:1.3}
figure svg{width:100%;height:64px;display:block;margin:6px 0 4px}
.axis{font-size:12px}
.retained{flex-wrap:wrap;margin-top:16px;border-top:1px solid var(--line);padding-top:14px;gap:8px}
.retained span{margin-left:auto}
.retained strong{font:700 15px var(--mono);color:var(--ink)}
.cloud b,.handoffs b,.badge{text-transform:capitalize}
.cloud p{margin:18px 0}
.cloud b{color:var(--iris)}
.cloud code{font-size:13px}
dl{margin:0;border-top:1px solid var(--line)}
dt{margin:13px 0 4px}
dd{font-size:14px}
.cards section:nth-child(n+3){align-self:start}
article{border-top:1px solid var(--line);margin-top:20px;padding-top:20px}
h3{font-size:18px}
h3 code{font-size:15px;letter-spacing:0;font-weight:500}
.badge{font-size:13px;font-weight:600;border-radius:6px;padding:5px 10px;margin-left:auto;
  background:color-mix(in srgb,currentColor 10%,transparent);letter-spacing:0}
table{width:100%;border-collapse:collapse;text-align:left;font-size:14px}
th,td{padding:7px 0;font-weight:500}
thead th{color:var(--dim);font-size:13px}
tbody tr{border-top:1px solid var(--line)}
th+th,td{width:18%;text-align:center}
.legend{margin:10px 0 18px}
ol{list-style:none;margin:0;padding:0;font-size:14px}
li{display:flex;gap:16px;position:relative;padding:0 0 19px 22px}
li:not(:last-child):before{content:'';position:absolute;top:12px;bottom:-12px;left:4px;border-left:1px solid var(--line)}
li:after{content:'';position:absolute;top:7px;left:1px;width:7px;height:7px;border-radius:50%;background:var(--iris)}
li:first-child:after{background:var(--mint);box-shadow:0 0 0 4px #76e8c51c}
li:last-child{padding-bottom:0}
time{flex:none;line-height:21px}
li span{color:var(--dim)}
.action{display:block;margin-top:3px;color:var(--iris)}
footer{padding:22px 0 32px}
@media(max-width:1020px){
  .cards{grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);gap:14px}
  section{padding:18px}
  .plots{gap:18px}
  .axis,dd{font-size:12px}
  .axis{gap:3px;flex-wrap:wrap}
  li{gap:9px}
  .hero{min-height:0}
}
@media(max-width:850px){
  .cards{grid-template-columns:minmax(0,1fr)}
  .cloud{grid-row:4}
  .handoffs{grid-row:2}
  .brand span{display:none}
  .sky{align-self:center;width:37%}
  .totals{gap:5px 16px}
}
@media(max-width:650px){
  header{padding:13px 0}
  .brand{font-size:18px;gap:5px}
  .brand svg{width:22px}
  nav{gap:7px}
  a{padding:6px 8px;font-size:12px}
  .hero{display:block;padding:24px 0 0}
  .hero>div{padding:0}
  .sky{display:block;margin:0 auto;width:80%;max-width:330px}
  .totals{font-size:14px}
  section{padding:16px}
  h2{font-size:19px}
  th+th,td{width:23%}
  .plots{gap:14px}
  .axis{font-size:11px}
  figcaption strong{font-size:22px}
  .mode{letter-spacing:.04em}
}
@media(max-width:480px){
  .axis{display:grid;gap:0}
  .axis span:before{content:'→ '}
  .retained span{margin-left:0}
  .stamp span{display:inline-block}
  h3{gap:8px}
}
@media print{
  :root{color-scheme:light;--bg:white;--panel:white;--ink:#111;--dim:#333;--line:#ccc;
    --iris:#49338b;--mint:#006044;--rose:#a72340;--amber:#815200}
  body{width:100%;font-size:11pt}
  .cards,.hero{display:block}
  .sky,nav,a{display:none}
  .hero{min-height:0}
  .hero>div{padding:6px 0 15px}
  h1{font-size:25pt}
  section{padding:12px;margin-bottom:12px;border-radius:6px}
  h2,h3{break-after:avoid}
  article,.workload,.cloud,li,table{break-inside:avoid}
  ol{columns:2}
  li{padding-bottom:10px}
  .axis{display:flex}
}
`;

export function renderDesk(d: Desk): string {
  const running = d.state === 'running';
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
${running ? '<meta http-equiv="refresh" content="4">' : ''}
<title>GhostShift · ${modes[d.mode]} · ${d.state}</title>
<style>${style}</style>
</head>
<body>
<header>
  <div class="brand"><svg width="27" height="30" viewBox="0 0 28 30" aria-hidden="true">
    <path fill="#b9aeff" d="M1 28V14a13 13 0 0 1 26 0v14l-6-4-7 5-7-5Z"/>
    <path stroke="#101320" stroke-linecap="round" stroke-width="3.6" d="M10 12v4m8-4v4"/>
  </svg>GhostShift<span>Night Shift</span></div>
  <nav><a href="night.jsonl">Night log ↗</a> <a href="review.md">Review ↗</a> ${d.brief ? '<a href="handover.html">Handover ↗</a>' : ''}</nav>
</header>
<main>
  <div class="hero"><div>
    <div class="mode ${d.state}">${modes[d.mode]} · ${d.state}</div>
    <h1>${titles[d.state]}</h1>
    <div class="totals">${totals(d).map((label, i) => `<b class="${states[i]}">${label}</b>`).join('')}</div>
    <p>${escape(d.note)}</p>
    ${d.watch ? `<p><b>Separate repository job</b> · ${escape(d.watch.summary)}</p>` : ''}
    <p class="stamp">${running ? 'Pending final verification · ' : ''}<span>Last update ${escape(stamp(d.at))}</span></p>
  </div>${investigator}</div>
  <div class="cards">${workload(d)}${assessment(d)}${decisions(d)}${handoffs(d)}</div>
</main>
<footer>Run ${escape(d.runId)} · Started ${escape(stamp(d.startedAt))}
  ${evidence(d).map(([label, href]) => `<a href="${href}">${label} ↗</a>`).join(' ')}</footer>
</body></html>`;
}

// Keep each value in one Markdown cell. Neutralize link syntax and bare URLs.
const text = (value: string) => escape(value).replace(/[\r\n]+/g, ' ').replace(/[\\|`*_[\]~]/g, '\\$&')
  .replaceAll('://', '&#58;//').replaceAll(/www\./gi, 'www&#46;');

export function renderReview(d: Desk): string {
  const s = d.sonar;
  const lines = [
    `# GhostShift · ${titles[d.state]}`, '',
    `**${modes[d.mode]} · ${d.state}** · ${budget(d)}`, '',
    totals(d).join(' · '), '', text(d.note), '',
    ...(d.watch ? ['Separate repository job · ' + text(d.watch.summary), ''] : []),
    d.state === 'running' ? 'Pending final verification. ' + scope : scope, '',
    '## Dependency review', '',
  ];
  if (d.plan) lines.push(`Review order after ${count(d.plan.samples)} readings`, '',
    ...d.plan.queue.map((row, i) => `${i + 1}. **${text(row.action)} ${text(row.name)}** · ${text(row.reason)}`), '');
  if (!d.changes.length) lines.push('No proposals recorded yet.', '');
  for (const c of d.changes) {
    lines.push(`### ${text(c.name)} ${text(c.from)} → ${text(c.to)} · ${c.status}`, '', text(c.reason), '');
    if (c.tests.length) lines.push('| Check | Before | After |', '| --- | --- | --- |',
      ...c.tests.map(t => `| ${text(t.label)} | ${pass(t.before)} | ${pass(t.after)} |`), '');
    else lines.push('No test results recorded.', '');
  }
  const latest = d.history.at(-1);
  lines.push('## Queue workload', '', target(d), '', batches(d),
    latest ? `· ${count(latest.calls)} queue operations · Peak RSS ${mib(d.peakRssBytes)} · Retained listeners ${count(d.retained)}`
      : '· No workload samples recorded.', '',
    '## SonarQube Cloud', '', `${plural(s.total, 'open issue')} · **${text(s.action)}** · ${text(s.reason)}`, '',
    `- Revision ${text(d.revision)}`, `- Analysis ID ${text(d.analysisId)}`);
  if (s.rules.length) lines.push(`- Rules ${s.rules.map(text).join(', ')}`);
  lines.push('', '## Agent handoffs', '');
  if (d.restored) lines.push(recovery(d), '');
  if (d.events.length) lines.push('| UTC | Stage | Role | Outcome |', '| --- | --- | --- | --- |',
    ...d.events.map(e => `| ${text(e.at)} | ${text(e.stage)} | ${text(e.role ?? '—')} | ${text(e.outcome)} |`), '');
  else lines.push('No stages recorded yet.', '');
  lines.push(`Run ${text(d.runId)} · Started ${text(d.startedAt)} · Last update ${text(d.at)}`, '',
    '[Dashboard](dashboard.html) · [Night log](night.jsonl)' +
    evidence(d).map(([label, href]) => ` · [${label}](${href})`).join(''), '');
  return lines.join('\n');
}
