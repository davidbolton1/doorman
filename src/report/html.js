import { CHECKS, GROUPS, titleOf } from '../catalog.js';
import { toCurl } from '../http.js';
import { recipeFor } from '../recipes.js';
import { headline, fixList, RANK_LABEL } from './summary.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

const STATUS = {
  pass: { label: 'Pass' },
  fail: { label: 'Fail' },
  warn: { label: 'Warning' },
  skip: { label: 'Skipped' },
  info: { label: 'Note' },
};

const ICON = {
  pass: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 10.5l3.2 3.2L15 6.8" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  fail: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 6l8 8M14 6l-8 8" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',
  warn: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 5.5v5.5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><circle cx="10" cy="14.6" r="1.4" fill="currentColor"/></svg>',
  skip: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 10h8" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',
  info: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="5.8" r="1.4" fill="currentColor"/><path d="M10 9v5.5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',
};

function evidenceBlock(report, idxs, { open = false } = {}) {
  if (!idxs?.length) return '';
  const items = [...new Set(idxs)].map((i) => report.transcript[i]).filter(Boolean);
  if (!items.length) return '';
  const rows = items.map((e) => {
    const res = e.response
      ? `HTTP ${e.response.status}  ·  ${e.response.ms}ms${e.response.finalUrl ? `  ·  redirected to ${e.response.finalUrl}` : ''}\n${Object.entries(e.response.headers).map(([k, v]) => `${k}: ${v}`).join('\n')}${e.response.bodyPreview ? `\n\n${e.response.bodyPreview}${e.response.truncated ? '\n…' : ''}` : ''}`
      : `Error: ${e.error}`;
    return `<div class="ex">
  <div class="ex-head"><span class="ex-label">${esc(e.label || 'Request')}</span><button type="button" class="copy" data-copy>Copy as curl</button></div>
  <pre class="req">${esc(toCurl(e))}</pre>
  <pre class="res">${esc(res)}</pre>
</div>`;
  }).join('');
  const what = items.length > 1 ? `${items.length} requests` : '1 request';
  return `<details class="evidence"${open ? ' open' : ''}><summary>Evidence and replay · ${what}</summary>${rows}</details>`;
}

function codeBlock(id) {
  const r = recipeFor(id);
  if (!r) return '';
  return `<details class="evidence code"><summary>Show me the code</summary><p class="detail">${esc(r.why)}</p>${Object.entries(r.code).map(([name, code]) => `<div class="ex">
  <div class="ex-head"><span class="ex-label">${esc(name)}</span><button type="button" class="copy" data-copy>Copy</button></div>
  <pre class="req solo">${esc(code)}</pre>
</div>`).join('')}</details>`;
}

function problemCard(report, r) {
  const def = CHECKS[r.id];
  return `<article class="check card ${r.status}" id="${r.id}" data-status="${r.status}">
  <div class="check-head">
    <span class="pill ${r.status}">${ICON[r.status]}${STATUS[r.status].label}</span>
    <h3>${esc(titleOf(r))}</h3>
    <span class="meta"><span class="lvl ${def.level.toLowerCase()}">${def.level}</span><code class="id">${r.id}</code></span>
  </div>
  <p class="detail">${esc(r.detail).replace(/\n/g, '<br>')}</p>
  <div class="fix"><span class="fix-label">How to fix</span><p>${esc(def.fix)}</p></div>
  ${codeBlock(r.id)}
  <p class="ref"><a href="${esc(def.ref.url)}" target="_blank" rel="noopener">${esc(def.ref.label)} ↗</a></p>
  ${evidenceBlock(report, r.evidence)}
</article>`;
}

function compactRow(report, r) {
  const def = CHECKS[r.id];
  return `<details class="check row ${r.status}" id="${r.id}" data-status="${r.status}">
  <summary>
    <span class="dot ${r.status}" title="${STATUS[r.status].label}">${ICON[r.status]}<span class="sr">${STATUS[r.status].label}</span></span>
    <span class="row-title">${esc(def.title)}</span>
    <span class="meta"><span class="lvl ${def.level.toLowerCase()}">${def.level}</span><code class="id">${r.id}</code></span>
  </summary>
  <div class="row-body">
    <p class="detail">${esc(r.detail).replace(/\n/g, '<br>')}</p>
    <p class="ref"><a href="${esc(def.ref.url)}" target="_blank" rel="noopener">${esc(def.ref.label)} ↗</a></p>
    ${evidenceBlock(report, r.evidence)}
  </div>
</details>`;
}

export function renderHtml(report) {
  const { score } = report;
  const n = score.counts;
  const total = report.results.length;
  const fixes = fixList(report);
  const problems = n.fail + n.warn;

  const groups = Object.entries(GROUPS).map(([group, label]) => {
    const rows = report.results.filter((r) => CHECKS[r.id].group === group);
    const ran = rows.filter((r) => r.status !== 'skip');
    const passed = rows.filter((r) => r.status === 'pass' || r.status === 'info').length;
    const bad = rows.filter((r) => r.status === 'fail').length;
    const warned = rows.filter((r) => r.status === 'warn').length;
    const summary = ran.length
      ? `${passed} of ${ran.length} passed${bad ? ` · <b class="c-fail">${bad} failed</b>` : ''}${warned ? ` · <b class="c-warn">${warned} warning${warned > 1 ? 's' : ''}</b>` : ''}${rows.length > ran.length ? ` · ${rows.length - ran.length} skipped` : ''}`
      : 'Not run';
    const pct = ran.length ? Math.round((passed / ran.length) * 100) : 0;
    const meter = ran.length
      ? [['pass', passed], ['warn', warned], ['fail', bad]].filter(([, c]) => c).map(([k, c]) => `<span class="m-${k}" style="flex:${c}"></span>`).join('')
      : '';
    const items = rows.map((r) => ((r.status === 'fail' || r.status === 'warn') ? problemCard(report, r) : compactRow(report, r))).join('\n');
    return `<section class="group" id="g-${group}">
  <div class="group-head">
    <h2>${esc(label)}</h2>
    <div class="group-sum">${summary}</div>
    <div class="meter" role="img" aria-label="${pct}% of checks that ran passed">${meter}</div>
  </div>
  <div class="rows">${items}</div>
</section>`;
  }).join('\n');

  const v = score.verdicts;
  const connectCard = v.connect === 'open'
    ? ['neutral', 'No auth required', 'The server answered without asking for a token.']
    : v.connect === 'yes'
      ? ['good', 'Yes', report.mode.lab ? "Your server's challenge and metadata line up. Scan it running to check your real login provider too." : 'Discovery, metadata and PKCE all line up.']
      : ['bad', 'No', 'A blocking check failed so spec-compliant clients stop before login.'];
  const lockedCard = {
    yes: ['good', 'Yes', 'Every forged and broken token was turned away.'],
    no: ['bad', 'No', report.results.some((r) => r.id === 'RS-06' && r.status === 'fail') ? 'Some requests get in with no token at all.' : 'A forged, misdirected or misplaced token got in.'],
    probably: ['warn', 'Probably', 'Bad tokens were turned away but no good token got in either, so this could be a server that rejects everyone.'],
    unclear: ['warn', 'Unclear', report.results.some((r) => r.inconclusive) ? 'A bad token got no answer at all. Check your server logs.' : 'A token got an answer that might mean it was accepted.'],
    unknown: ['neutral', 'Not tested', report.setupProblem ? 'Your server turned away a valid token too so this run proves nothing yet.' : report.mode.passive ? 'Passive mode so no tokens were sent.' : "Token probes couldn't run without a 401 baseline."],
  }[v.locked];
  const vcard = (q, [tone, word, why]) => `<div class="vcard ${tone}"><div class="q">${q}</div><div class="v">${word}</div><p class="why">${why}</p></div>`;

  const seg = ['pass', 'warn', 'fail', 'skip'].map((s) => {
    const count = s === 'pass' ? n.pass + n.info : n[s];
    return count ? `<span class="seg ${s}" style="flex:${count}" title="${count} ${STATUS[s].label.toLowerCase()}"></span>` : '';
  }).join('');
  const legend = [['pass', n.pass + n.info, 'passed'], ['fail', n.fail, 'failed'], ['warn', n.warn, n.warn === 1 ? 'warning' : 'warnings'], ['skip', n.skip, 'skipped']]
    .filter(([, c]) => c > 0).map(([s, c, w]) => `<span class="lg"><i class="sw ${s}"></i>${c} ${w}</span>`).join('');

  const fixPanel = fixes.length
    ? `<section class="fixfirst" aria-labelledby="ff-title">
  <h2 id="ff-title">Fix these first</h2>
  <ol>${fixes.map((f) => `<li class="ff r${f.rank}">
    <span class="ff-tag">${RANK_LABEL[f.rank]}</span>
    <div class="ff-body"><a href="#${f.id}" class="ff-title"><code class="id">${f.id}</code> ${esc(titleOf(f))}</a><p>${esc(f.check.fix)}</p></div>
  </li>`).join('')}</ol>
</section>`
    : `<section class="fixfirst clean"><h2>Nothing to fix</h2><p>Every check that ran passed. ${report.mode.authenticated ? '' : 'Add <code>--token</code> and <code>--foreign-token</code> to cover the real-token checks.'}</p></section>`;

  const groupNav = Object.entries(GROUPS).map(([g, label]) => `<a href="#g-${g}">${esc(label)}</a>`).join('');
  const filterBtn = (f, label, count) => `<button type="button" data-filter="${f}" aria-pressed="false">${label} <span class="count">${count}</span></button>`;

  const facts = [
    ['Mode', [report.mode.lab ? 'Lab mode with a throwaway login server' : report.mode.passive ? 'Passive, no forged tokens sent' : 'Active probes', report.mode.lab ? null : report.mode.authenticated ? 'with a real token' : 'no real token', report.mode.forgedFrom ? `forged tokens built from ${report.mode.forgedFrom}` : null].filter(Boolean).join(' · ')],
    report.discovered.prmUrl ? ['Resource metadata', `<code>${esc(report.discovered.prmUrl)}</code> <span class="muted">via ${esc(report.discovered.prmVia)}</span>`] : null,
    ...(report.discovered.authorizationServers || []).map((a) => ['Authorization server', `<code>${esc(a.issuer)}</code> <span class="muted">${a.kind === 'oidc' ? 'OIDC discovery' : 'RFC 8414'}</span>`]),
    ['Request shape', esc(report.discovered.probeShape ? `MCP ${report.discovered.probeShape}` : 'n/a')],
    ['Traffic', `${report.transcript.length} requests in ${report.durationMs}ms. Real tokens and custom header values are scrubbed. ${report.mode.lab ? "Lab tokens are shown in full but their signing key was thrown away after the run so a replay won't reproduce the result." : "Forged tokens are Doorman's own so they're shown in full for replay."}`],
  ].filter(Boolean);

  const when = new Date(report.scannedAt);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(score.grade)} · Doorman report for ${esc(report.target)}</title>
<style>
:root{--ink:#121418;--ink2:#3b414b;--muted:#646b76;--line:#e3e1da;--bg:#f6f5f1;--card:#fff;
--pass:#12773a;--pass-bg:#e5f3e9;--fail:#b3261e;--fail-bg:#fbe9e7;--warn:#8f5300;--warn-bg:#fff1d6;--warn-line:#d18a00;--skip:#5d6470;--skip-bg:#eceef2;--info:#1c5ca3;--info-bg:#e6effa;
--mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;--sans:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
*{box-sizing:border-box}
html{scroll-behavior:smooth;scroll-padding-top:76px}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 var(--sans);-webkit-font-smoothing:antialiased}
a{color:var(--info)}
:focus-visible{outline:3px solid #f3c969;outline-offset:2px;border-radius:6px}
.wrap{max-width:1040px;margin:0 auto;padding:32px 22px 64px}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
code{font-family:var(--mono);font-size:.86em;background:#efede6;padding:1px 6px;border-radius:5px;overflow-wrap:anywhere}
.muted{color:var(--muted)}

/* Hero */
.hero{background:var(--ink);color:#fff;border-radius:20px;padding:28px 30px 24px;display:grid;grid-template-columns:1fr auto;gap:0 28px}
.hero-id{grid-column:1}.hero-text{grid-column:1}
.brand{font-weight:800;letter-spacing:.14em;text-transform:uppercase;font-size:12.5px;color:#f3c969}
.hero h1{margin:6px 0 0;font-size:clamp(20px,3vw,26px);font-weight:800;line-height:1.25;overflow-wrap:anywhere;color:#fff}
.headline{margin:14px 0 0;font-size:clamp(17px,2.2vw,20px);font-weight:600;line-height:1.45;color:#fff;max-width:62ch}
.sub{margin-top:10px;color:#c9ccd2;font-size:13.5px;font-weight:500}
.grade{grid-row:1/3;grid-column:2;align-self:start;width:112px;height:112px;border-radius:22px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;font-weight:900;font-size:54px;line-height:1;border:4px solid currentColor;background:#fff}
.grade small{font-size:12.5px;font-weight:700;color:var(--ink2);letter-spacing:.03em}
.ga{color:var(--pass)}.gb{color:#3e7a1c}.gc{color:var(--warn)}.gd{color:#c0410b}.gf{color:var(--fail)}.gn{color:var(--info);font-size:34px}
.bar{grid-column:1/-1;margin-top:18px}
.segs{display:flex;gap:3px;height:12px;border-radius:99px;overflow:hidden;background:#2a2e36}
.seg.pass{background:#3fb96b}.seg.fail{background:#ef5a4f}.seg.warn{background:#f2b33d}.seg.skip{background:#6b7280}
.legend{display:flex;flex-wrap:wrap;gap:6px 18px;margin-top:10px;font-size:14px;font-weight:600;color:#e6e8eb}
.sw{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:7px;vertical-align:0}
.sw.pass{background:#3fb96b}.sw.fail{background:#ef5a4f}.sw.warn{background:#f2b33d}.sw.skip{background:#6b7280}

/* Verdicts */
.verdicts{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin:16px 0}
.vcard{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px 20px;border-top:5px solid var(--skip)}
.vcard.good{border-top-color:var(--pass)}.vcard.bad{border-top-color:var(--fail)}.vcard.warn{border-top-color:var(--warn-line)}
.q{font-size:12.5px;font-weight:800;color:var(--ink2);text-transform:uppercase;letter-spacing:.07em}
.v{font-size:28px;font-weight:850;margin-top:2px;line-height:1.2}
.good .v{color:var(--pass)}.bad .v{color:var(--fail)}.warn .v{color:var(--warn)}.neutral .v{color:var(--skip)}
.why{margin:4px 0 0;color:var(--ink2);font-size:14.5px}

/* Fix first */
.fixfirst{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:20px 22px 8px;margin-bottom:8px}
.fixfirst h2{margin:0 0 10px;font-size:20px;font-weight:800}
.fixfirst ol{list-style:none;margin:0;padding:0;counter-reset:ff}
.ff{display:grid;grid-template-columns:150px 1fr;gap:4px 16px;align-items:start;padding:12px 0;border-top:1px solid var(--line);counter-increment:ff}
.ff:first-child{border-top:0}
.ff-tag{justify-self:start;font-size:11.5px;font-weight:800;text-transform:uppercase;letter-spacing:.05em;padding:4px 9px;border-radius:7px;white-space:nowrap;margin-top:2px}
.ff-tag::before{content:counter(ff) "  ";font-variant-numeric:tabular-nums;opacity:.75}
.ff.r0 .ff-tag{background:var(--fail);color:#fff}.ff.r1 .ff-tag{background:var(--fail-bg);color:var(--fail)}.ff.r2 .ff-tag{background:var(--fail-bg);color:var(--fail)}.ff.r3 .ff-tag{background:var(--warn-bg);color:var(--warn)}.ff.r4 .ff-tag{background:var(--skip-bg);color:var(--ink2)}
.ff.r5 .ff-tag{background:var(--info-bg);color:var(--info)}
.ff-title{font-weight:750;color:var(--ink);text-decoration:none;font-size:16px}
.ff-title:hover{text-decoration:underline}
.ff-body p{margin:3px 0 0;color:var(--ink2);font-size:14.5px}
.fixfirst.clean{border-top:5px solid var(--pass);padding-bottom:16px}.fixfirst.clean p{margin:0;color:var(--ink2)}

/* Toolbar */
.toolbar{position:sticky;top:0;z-index:5;background:rgba(246,245,241,.94);backdrop-filter:blur(8px);margin:18px -22px 0;padding:10px 22px;border-bottom:1px solid var(--line);display:flex;flex-wrap:wrap;gap:10px 18px;align-items:center;justify-content:space-between}
.filters{display:inline-flex;background:#e7e5de;border-radius:11px;padding:3px;gap:2px}
.filters button{font:inherit;font-size:14px;font-weight:700;color:var(--ink2);background:none;border:0;border-radius:9px;padding:6px 12px;cursor:pointer}
.filters button[aria-pressed="true"]{background:#fff;color:var(--ink);box-shadow:0 1px 2px rgba(0,0,0,.12)}
.filters .count{font-weight:600;color:var(--muted);margin-left:2px}
.jump{display:flex;gap:6px;flex-wrap:wrap;font-size:13.5px}
.jump a{color:var(--ink2);text-decoration:none;font-weight:650;padding:4px 9px;border-radius:7px}
.jump a:hover{background:#e7e5de;color:var(--ink)}

/* Groups */
.group{margin-top:30px}
.group-head{display:grid;grid-template-columns:auto 1fr;align-items:baseline;gap:4px 16px;margin-bottom:12px}
.group h2{margin:0;font-size:22px;font-weight:800}
.group-sum{font-size:14px;color:var(--ink2);text-align:right}
.c-fail{color:var(--fail)}.c-warn{color:var(--warn)}
.meter{grid-column:1/-1;height:6px;border-radius:99px;background:#e4e2db;overflow:hidden;display:flex;gap:2px}
.meter span{display:block;height:100%}
.m-pass{background:var(--pass)}.m-warn{background:var(--warn-line)}.m-fail{background:var(--fail)}
.rows{display:flex;flex-direction:column;gap:8px}

/* Problem cards */
.card{background:var(--card);border:1px solid var(--line);border-left:6px solid var(--fail);border-radius:14px;padding:16px 18px}
.card.warn{border-left-color:var(--warn-line)}
.check-head{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.card h3{margin:0;font-size:17px;font-weight:750;flex:1 1 280px}
.pill{display:inline-flex;align-items:center;gap:4px;font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:.05em;padding:4px 10px 4px 6px;border-radius:7px}
.pill svg{width:16px;height:16px}
.pill.fail{background:var(--fail);color:#fff}.pill.warn{background:var(--warn-bg);color:var(--warn)}
.meta{display:inline-flex;gap:8px;align-items:center;margin-left:auto}
.lvl{font-size:11px;font-weight:800;letter-spacing:.06em;padding:2px 7px;border-radius:5px;border:1.5px solid}
.lvl.must{color:var(--fail);border-color:var(--fail)}.lvl.should{color:var(--warn);border-color:var(--warn-line)}.lvl.info{color:var(--skip);border-color:var(--skip)}
code.id{background:#efede6;color:var(--ink2);font-weight:600}
.detail{margin:10px 0 0;font-size:15px;overflow-wrap:anywhere}
.fix{margin:12px 0 0;background:var(--info-bg);border-radius:10px;padding:10px 14px}
.fix-label{display:block;font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:.06em;color:var(--info)}
.fix p{margin:2px 0 0;font-size:15px}
.ref{margin:10px 0 0;font-size:13.5px}.ref a{font-weight:650;text-decoration:none}.ref a:hover{text-decoration:underline}

/* Compact rows */
.row{background:var(--card);border:1px solid var(--line);border-radius:12px}
.row>summary{display:flex;gap:12px;align-items:center;padding:10px 14px;cursor:pointer;list-style:none}
.row>summary::-webkit-details-marker{display:none}
.row>summary:hover{background:#faf9f6;border-radius:12px}
.row[open]>summary{border-bottom:1px solid var(--line);border-radius:12px 12px 0 0}
.row-title{flex:1;font-weight:600;font-size:15px}
.row.skip .row-title{color:var(--muted);font-weight:500}
.row-body{padding:2px 16px 14px}
.dot{flex:none;width:24px;height:24px;border-radius:50%;display:grid;place-items:center}
.dot svg{width:15px;height:15px}
.dot.pass{background:var(--pass-bg);color:var(--pass)}.dot.skip{background:var(--skip-bg);color:var(--skip)}.dot.info{background:var(--info-bg);color:var(--info)}

/* Evidence */
details.evidence{margin-top:12px;font-size:13.5px}
details.evidence>summary{cursor:pointer;font-weight:700;color:var(--ink2);width:max-content}
.ex{margin-top:12px}
.ex-head{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:6px}
.ex-label{font-weight:700;color:var(--ink2)}
.copy{font:inherit;font-size:12.5px;font-weight:700;color:var(--ink);background:#fff;border:1.5px solid var(--line);border-radius:8px;padding:4px 10px;cursor:pointer}
.copy:hover{border-color:var(--ink2)}.copy.done{color:var(--pass);border-color:var(--pass)}
pre{font-family:var(--mono);font-size:12px;line-height:1.55;white-space:pre-wrap;word-break:break-all;margin:0;padding:10px 12px;max-height:280px;overflow:auto}
pre.req{background:#1d2127;color:#e8ecf1;border-radius:9px 9px 0 0}
pre.solo{border-radius:9px;white-space:pre;word-break:normal;max-height:420px}
pre.res{background:#2a2f37;color:#d6dbe2;border-radius:0 0 9px 9px}

/* Filters */
body[data-filter="problems"] .check:not([data-status="fail"]):not([data-status="warn"]){display:none}
body[data-filter="passed"] .check:not([data-status="pass"]):not([data-status="info"]){display:none}
body[data-filter="skipped"] .check:not([data-status="skip"]){display:none}
.group.empty{display:none}

/* Scan details */
.facts{margin-top:40px;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:6px 20px}
.facts h2{font-size:16px;margin:14px 0 4px}
.facts dl{margin:0}
.facts div{display:grid;grid-template-columns:170px 1fr;gap:12px;padding:10px 0;border-top:1px solid var(--line)}
dt{font-weight:700;font-size:14px;color:var(--ink2)}dd{margin:0;font-size:14px;overflow-wrap:anywhere}
footer{margin-top:28px;font-size:14px;color:var(--ink2);display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px}
footer a{color:var(--ink);font-weight:700}

@media(max-width:720px){
 .wrap{padding:16px 14px 48px}
 .hero h1{font-size:18px}
 .hero{padding:20px 18px;gap:0 14px;border-radius:16px}
 .hero-text{grid-column:1/-1}
 .grade{grid-row:1;grid-column:2;width:68px;height:68px;font-size:32px;border-radius:14px;border-width:3px;gap:2px}
 .grade small{font-size:10.5px}
 .gn{font-size:20px}
 .verdicts{gap:10px}
 .vcard{padding:12px 14px}.v{font-size:22px}.why{font-size:13.5px}
 .ff{grid-template-columns:1fr;gap:6px}
 .fixfirst{padding:16px 16px 6px}
 .toolbar{margin:14px -14px 0;padding:8px 14px}
 .filters{width:100%}.filters button{flex:1;padding:6px 4px;font-size:13px}
 .card{padding:14px}
 .meta{margin-left:0}
 .group-head{grid-template-columns:1fr}.group-sum{text-align:left}
 .row>summary .lvl{display:none}
 .facts div{grid-template-columns:1fr;gap:2px}
 .jump{display:none}
}
@media(max-width:340px){.verdicts{grid-template-columns:1fr}}
@media print{
 body{background:#fff}.toolbar,.copy{display:none}
 .check{display:block!important}.group.empty{display:block}
 .hero{-webkit-print-color-adjust:exact;print-color-adjust:exact}
}
</style>
</head>
<body data-filter="${problems ? 'problems' : 'all'}">
<div class="wrap">
<header class="hero">
  <div class="hero-id">
    <div class="brand">Doorman · MCP auth check</div>
    <h1>${esc(report.target)}</h1>
  </div>
  <div class="hero-text">
    <p class="headline">${esc(headline(report))}</p>
    <div class="sub">MCP spec ${esc(report.specVersion)} · ${esc(when.toUTCString().replace(' GMT', ' UTC'))}</div>
  </div>
  <div class="grade ${{ A: 'ga', B: 'gb', C: 'gc', D: 'gd', F: 'gf', 'N/A': 'gn' }[score.grade]}" role="img" aria-label="Grade ${esc(score.grade)}${score.grade === 'N/A' ? '' : `, ${score.points} out of 100`}"><span>${esc(score.grade)}</span><small>${score.grade === 'N/A' ? 'no grade' : `${score.points}/100`}</small></div>
  <div class="bar"><div class="segs">${seg}</div><div class="legend">${legend}</div></div>
</header>

<div class="verdicts">
  ${vcard('Can MCP clients connect?', connectCard)}
  ${vcard('Is the door locked?', lockedCard)}
</div>

${fixPanel}

<nav class="toolbar" aria-label="Filter checks">
  <div class="filters" role="group" aria-label="Show">
    ${filterBtn('problems', 'Problems', problems)}${filterBtn('all', 'All', total)}${filterBtn('passed', 'Passed', n.pass + n.info)}${filterBtn('skipped', 'Skipped', n.skip)}
  </div>
  <div class="jump">${groupNav}</div>
</nav>

${groups}

<section class="facts" aria-labelledby="sd-title">
  <h2 id="sd-title">Scan details</h2>
  <dl>${facts.map(([k, val]) => `<div><dt>${k}</dt><dd>${val}</dd></div>`).join('')}</dl>
</section>

<footer>
  <span>Generated by <a href="https://github.com/davidbolton1/doorman">Doorman</a> ${esc(report.toolVersion)}. Black-box checks can miss what a code review would catch.</span>
  <span>Built by <a href="https://davidbolton.dev">David Bolton</a></span>
</footer>
</div>
<script>
(() => {
  const body = document.body;
  const buttons = [...document.querySelectorAll('[data-filter]')];
  const apply = (f) => {
    body.dataset.filter = f;
    buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.filter === f)));
    document.querySelectorAll('.group').forEach((g) => {
      const visible = [...g.querySelectorAll('.check')].some((c) => getComputedStyle(c).display !== 'none');
      g.classList.toggle('empty', !visible);
    });
  };
  buttons.forEach((b) => b.addEventListener('click', () => apply(b.dataset.filter)));
  apply(body.dataset.filter);

  // Jumping to a check that the current filter hides switches to All and opens it.
  const reveal = (id) => {
    const el = document.getElementById(id);
    if (!el || !el.classList.contains('check')) return;
    if (getComputedStyle(el).display === 'none') apply('all');
    if (el.tagName === 'DETAILS') el.open = true;
  };
  document.querySelectorAll('a[href^="#"]').forEach((a) => a.addEventListener('click', () => reveal(a.getAttribute('href').slice(1))));
  if (location.hash) reveal(location.hash.slice(1));

  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-copy]');
    if (!btn) return;
    const text = btn.closest('.ex').querySelector('pre.req').textContent;
    try { await navigator.clipboard.writeText(text); } catch {
      const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select();
      try { document.execCommand('copy'); } catch {} t.remove();
    }
    btn.textContent = 'Copied'; btn.classList.add('done');
    setTimeout(() => { btn.textContent = 'Copy as curl'; btn.classList.remove('done'); }, 1600);
  });
})();
</script>
</body>
</html>`;
}
