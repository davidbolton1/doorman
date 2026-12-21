// GitHub Action entry point. No dependencies, so there's nothing to bundle or install.
import { appendFileSync, writeFileSync } from 'node:fs';
import { scan } from '../src/scan.js';
import { lab } from '../src/lab.js';
import { CHECKS, titleOf } from '../src/catalog.js';
import { failures } from '../src/verdict.js';
import { renderHtml } from '../src/report/html.js';
import { renderMarkdown } from '../src/report/markdown.js';
import { renderTerminal } from '../src/report/terminal.js';

const input = (name) => (process.env[`INPUT_${name.toUpperCase()}`] || '').trim();
const esc = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const escProp = (s) => esc(s).replace(/:/g, '%3A').replace(/,/g, '%2C');
const append = (file, text) => { if (file) appendFileSync(file, text); };

async function main() {
  const url = input('url');
  const command = input('command');
  const failOn = input('fail-on') || 'must';
  if (!url) throw new Error('The url input is required.');
  if (!['must', 'should', 'never'].includes(failOn)) throw new Error(`fail-on must be must, should or never, got "${failOn}".`);
  const ignore = input('ignore').split(/[\s,]+/).filter(Boolean).map((x) => x.toUpperCase());
  for (const id of ignore) if (!CHECKS[id]) throw new Error(`ignore has an unknown check "${id}".`);
  const secrets = [input('token'), input('foreign-token')].filter(Boolean);
  for (const s of secrets) console.log(`::add-mask::${s}`);

  let report;
  if (command) {
    if (secrets.length || input('passive') === 'true') throw new Error("token, foreign-token and passive are for scanning a running server. They don't apply when command is set.");
    const env = {};
    for (const line of input('env').split('\n').map((x) => x.trim()).filter(Boolean)) {
      const i = line.indexOf('=');
      if (i < 1) throw new Error(`env lines must look like NAME=value, got "${line}".`);
      env[line.slice(0, i)] = line.slice(i + 1);
    }
    report = await lab(url, {
      command, env, audience: input('audience') || undefined, scope: input('scope') || undefined, alg: input('alg') || undefined, waitMs: (Number(input('wait')) || 60) * 1000,
    });
  } else {
    report = await scan(url, { token: secrets[0], foreignToken: input('foreign-token') || undefined, passive: input('passive') === 'true' });
  }

  const file = input('report') || 'doorman.html';
  writeFileSync(file, renderHtml(report));
  console.log(renderTerminal(report, { color: false, htmlPath: file }));
  append(process.env.GITHUB_STEP_SUMMARY, renderMarkdown(report));
  const failed = report.results.filter((r) => r.status === 'fail').map((r) => r.id);
  const { grade, verdicts } = report.score;
  append(process.env.GITHUB_OUTPUT, `grade=${grade}\nlocked=${verdicts.locked}\nconnect=${verdicts.connect}\nfailed=${failed.join(',')}\nreport=${file}\n`);

  if (report.setupProblem) throw new Error(report.setupProblem);
  const breaking = new Set(failures(report, { failOn, ignore }).map((r) => r.id));
  for (const r of report.results) {
    if (r.status !== 'fail' && r.status !== 'warn') continue;
    const kind = breaking.has(r.id) ? 'error' : r.status === 'warn' || ignore.includes(r.id) ? 'notice' : 'warning';
    console.log(`::${kind} title=${escProp(`${r.id} ${titleOf(r)}`)}::${esc(`${r.detail} Fix: ${CHECKS[r.id].fix}`)}`);
  }
  if (breaking.size) process.exitCode = 1;
}

main().catch((e) => { console.log(`::error title=Doorman::${esc(e.message)}`); process.exitCode = 2; });
