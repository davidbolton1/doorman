#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { scan } from '../src/scan.js';
import { renderTerminal, progress } from '../src/report/terminal.js';
import { renderHtml } from '../src/report/html.js';
import { renderMarkdown } from '../src/report/markdown.js';
import { CHECKS } from '../src/catalog.js';

const HELP = `
Doorman checks whether your MCP server actually checks IDs at the door.

Usage
  doorman <mcp-url> [options]

Options
  --token <jwt>          A real access token for this server. Unlocks the AUTH checks.
  --foreign-token <jwt>  A token from the same authorization server, issued for a
                         different API. Tests audience validation (AUTH-03).
  --passive              Discovery and metadata only. No forged tokens are sent.
  -H, --header <h>       Extra header on every request, like "X-Api-Key: abc" for a
                         gateway in front of the server. Repeatable. Values are
                         hidden in reports.
  --html <file>          Write the HTML scorecard to <file>.
  --json <file>          Write the full machine-readable report to <file>.
  --markdown <file>      Write a short markdown summary (good for $GITHUB_STEP_SUMMARY).
  --fail-on <level>      Exit 1 when a check at this level fails: must (default), should, never.
  --timeout <ms>         Per-request timeout. Default 10000.
  --verbose              Show detail for passing checks too.
  --no-color             Plain terminal output.
  -h, --help             Show this help.

Tokens can also come from DOORMAN_TOKEN and DOORMAN_FOREIGN_TOKEN so they stay
out of your shell history. A real token also makes the forged-token checks
sharper, since forged tokens copy its claims and only the signature is wrong.

Only scan servers you own or have permission to test. Active mode sends a handful
of deliberately invalid tokens, one at a time.
`;

let args;
try {
  args = parseArgs({
    allowPositionals: true,
    options: {
      token: { type: 'string' },
      'foreign-token': { type: 'string' },
      passive: { type: 'boolean', default: false },
      header: { type: 'string', short: 'H', multiple: true, default: [] },
      html: { type: 'string' },
      json: { type: 'string' },
      markdown: { type: 'string' },
      'fail-on': { type: 'string', default: 'must' },
      timeout: { type: 'string', default: '10000' },
      verbose: { type: 'boolean', default: false },
      'no-color': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
} catch (e) {
  console.error(e.message);
  console.error(HELP);
  process.exit(2);
}

const { values, positionals } = args;
if (values.help || positionals.length !== 1) {
  console.log(HELP);
  process.exit(values.help ? 0 : 2);
}

const headers = {};
for (const h of values.header) {
  const i = h.indexOf(':');
  if (i < 1) { console.error(`doorman: --header must look like "Name: value", got "${h}"`); process.exit(2); }
  headers[h.slice(0, i).trim()] = h.slice(i + 1).trim();
}

const color = !values['no-color'] && process.stdout.isTTY && !process.env.NO_COLOR;
const token = values.token || process.env.DOORMAN_TOKEN;
const foreignToken = values['foreign-token'] || process.env.DOORMAN_FOREIGN_TOKEN;

const spinner = progress(process.stderr, { color });
try {
  const report = await scan(positionals[0], {
    token, foreignToken, headers, passive: values.passive, timeoutMs: Number(values.timeout) || 10000, onProgress: spinner.tick,
  });
  spinner.done();
  console.log(renderTerminal(report, { color, verbose: values.verbose, width: process.stdout.columns || 100, htmlPath: values.html }));
  if (values.json) { writeFileSync(values.json, JSON.stringify(report, null, 2)); console.log(`JSON report: ${values.json}`); }
  if (values.html) { writeFileSync(values.html, renderHtml(report)); console.log(`HTML scorecard: ${values.html}`); }
  if (values.markdown) { writeFileSync(values.markdown, renderMarkdown(report), { flag: values.markdown === process.env.GITHUB_STEP_SUMMARY ? 'a' : 'w' }); console.log(`Markdown summary: ${values.markdown}`); }

  const failOn = values['fail-on'];
  const failed = report.results.filter((r) => r.status === 'fail' && (
    failOn === 'should' ? ['MUST', 'SHOULD'].includes(CHECKS[r.id].level) : failOn === 'must' ? CHECKS[r.id].level === 'MUST' : false));
  process.exit(failed.length ? 1 : 0);
} catch (e) {
  spinner.done();
  console.error(`doorman: ${e.message}`);
  process.exit(2);
}
