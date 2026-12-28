#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { scan, TOOL_VERSION } from '../src/scan.js';
import { renderTerminal, progress } from '../src/report/terminal.js';
import { renderHtml } from '../src/report/html.js';
import { renderMarkdown } from '../src/report/markdown.js';
import { CHECKS } from '../src/catalog.js';
import { lab, freePort } from '../src/lab.js';
import { recipeFor } from '../src/recipes.js';
import { failures } from '../src/verdict.js';

const HELP = `
Doorman checks whether your MCP server actually checks IDs at the door.

Usage
  doorman lab <mcp-url> -- <command>   Start your server against a throwaway login server
                                       and test it. No real tokens needed.
  doorman <mcp-url>                    Scan a server that's already running.
  doorman explain <check-id>           What a check means, with code to fix it.
  doorman demo                         See it catch a real bug in a built-in server.
  Not installed? Type npx mcp-doorcheck wherever it says doorman.

Lab options
  --audience <aud>       The aud your server expects. Default: the resource it publishes.
  --scope <scopes>       Scopes to put in test tokens. Default: whatever your server asks for.
  --alg <alg>            Signing algorithm for test tokens: RS256 (default), ES256 or EdDSA.
  --env NAME=value       Set a variable for your server. {issuer}, {jwks}, {introspection},
                         {audience} and {url} get filled in. Repeatable.
  --wait <seconds>       How long to wait for your server to answer. Default 30.
  --server-logs          Show your server's output.
  --issuer-port <port>   Fixed port for the login server. Default: any free one.
  --issuer-host <host>   Address to listen on. Default 127.0.0.1.
  --issuer-url <url>     How your server reaches it, when that's different (Docker).
                         Needs --issuer-port.
  Leave out "-- <command>" to start the server yourself with the variables Doorman prints.

Scan options
  --token <jwt>          A real access token for this server. Unlocks the AUTH checks.
  --foreign-token <jwt>  A token from the same authorization server, issued for a
                         different API. Tests audience validation (AUTH-03).
  --passive              Discovery and metadata only. No forged tokens are sent.

Options for both
  -H, --header <h>       Extra header on every request, like "X-Api-Key: abc" for a
                         gateway in front of the server. Repeatable. Values are
                         hidden in reports.
  --html <file>          Write the HTML scorecard to <file>.
  --json <file>          Write the full machine-readable report to <file>.
  --markdown <file>      Write a short markdown summary (good for $GITHUB_STEP_SUMMARY).
  --fail-on <level>      Exit 1 when a check at this level fails: must (default), should, never.
  --ignore <ids>         Known issues that shouldn't fail the run, like "RS-04,PRM-04".
                         They still show up in the report.
  --timeout <ms>         Per-request timeout. Default 10000.
  --verbose              Show detail for passing checks too.
  --no-color             Plain terminal output.
  -v, --version          Print the version.
  -h, --help             Show this help.

Exit codes: 0 clean, 1 a check failed, 2 the scan couldn't run or proves nothing.

Tokens can also come from DOORMAN_TOKEN and DOORMAN_FOREIGN_TOKEN so they stay
out of your shell history. Only scan servers you own or have permission to test.
`;

const die = (msg) => { console.error(`doorman: ${msg}`); process.exit(2); };

// Everything after -- is the server command and not ours to parse.
const argv = process.argv.slice(2);
const dash = argv.indexOf('--');
const command = dash === -1 ? null : argv.slice(dash + 1);

let args;
try {
  args = parseArgs({
    args: dash === -1 ? argv : argv.slice(0, dash),
    allowPositionals: true,
    options: {
      token: { type: 'string' },
      'foreign-token': { type: 'string' },
      passive: { type: 'boolean', default: false },
      audience: { type: 'string' },
      scope: { type: 'string' },
      alg: { type: 'string' },
      env: { type: 'string', multiple: true, default: [] },
      wait: { type: 'string', default: '30' },
      'server-logs': { type: 'boolean', default: false },
      'issuer-port': { type: 'string', default: '0' },
      'issuer-host': { type: 'string' },
      'issuer-url': { type: 'string' },
      header: { type: 'string', short: 'H', multiple: true, default: [] },
      html: { type: 'string' },
      json: { type: 'string' },
      markdown: { type: 'string' },
      'fail-on': { type: 'string', default: 'must' },
      ignore: { type: 'string', default: '' },
      timeout: { type: 'string', default: '10000' },
      verbose: { type: 'boolean', default: false },
      'no-color': { type: 'boolean', default: false },
      version: { type: 'boolean', short: 'v', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
} catch (e) {
  die(`${e.message}\nRun npx mcp-doorcheck --help to see every option.`);
}

const { values, positionals } = args;
if (values.version) { console.log(TOOL_VERSION); process.exit(0); }
if (values.help || !positionals.length) { console.log(HELP); process.exit(values.help ? 0 : 2); }

const color = Boolean(!values['no-color'] && process.stdout.isTTY && !process.env.NO_COLOR);

if (positionals[0] === 'explain') {
  const id = (positionals[1] || '').toUpperCase();
  const c = CHECKS[id];
  if (!c) die(`Unknown check "${positionals[1] || ''}". Pick one of: ${Object.keys(CHECKS).join(', ')}`);
  const b = (x) => (color ? `\x1b[1m${x}\x1b[0m` : x);
  console.log(`\n${b(`${id}  ${c.title}`)} [${c.level}]\n\n${c.fix}\n\n${c.ref.label}\n${c.ref.url}\n`);
  const r = recipeFor(id);
  if (r) {
    console.log(`${b(r.title)}\n${r.why}\n`);
    for (const [name, code] of Object.entries(r.code)) console.log(`${b(`--- ${name} ---`)}\n${code}\n`);
  }
  process.exit(0);
}

if (positionals[0] === 'demo') {
  const port = await freePort();
  console.log("\nStarting a small MCP server that checks signatures, expiry and issuer but forgot about the audience...");
  try {
    const report = await lab(`http://127.0.0.1:${port}/mcp`, {
      command: [process.execPath, fileURLToPath(new URL('../mocks/lab-server.js', import.meta.url))],
      env: { PORT: String(port), FLAW: 'ignores-aud' },
    });
    console.log(renderTerminal(report, { color, verbose: values.verbose, width: process.stdout.columns || 100, htmlPath: values.html }));
    if (values.html) { writeFileSync(values.html, renderHtml(report)); console.log(`HTML scorecard: ${values.html}`); }
    console.log('Now try yours: npx mcp-doorcheck lab http://127.0.0.1:3000/mcp -- npm start\n');
    process.exit(0);
  } catch (e) { die(e.message); }
}

const isLab = positionals[0] === 'lab';
const target = positionals[isLab ? 1 : 0];
if (!target || positionals.length > (isLab ? 2 : 1)) die(isLab ? 'Usage: npx mcp-doorcheck lab <mcp-url> -- <command to start your server>' : 'Give me one MCP URL. Run npx mcp-doorcheck --help for examples.');
if (command && !isLab) die('"-- <command>" only works with doorman lab.');
if (command && !command.length) die('There is nothing after "--". Put the command that starts your server there.');
if (isLab && (values.token || values['foreign-token'] || values.passive)) die("Lab mode makes its own tokens, so --token, --foreign-token and --passive don't apply.");
if (!['must', 'should', 'never'].includes(values['fail-on'])) die(`--fail-on must be must, should or never, got "${values['fail-on']}"`);

const ignore = values.ignore.split(/[\s,]+/).filter(Boolean).map((x) => x.toUpperCase());
for (const id of ignore) if (!CHECKS[id]) die(`--ignore has an unknown check "${id}"`);

const headers = {};
for (const h of values.header) {
  const i = h.indexOf(':');
  if (i < 1) die(`--header must look like "Name: value", got "${h}"`);
  headers[h.slice(0, i).trim()] = h.slice(i + 1).trim();
}
const env = {};
for (const e of values.env) {
  const i = e.indexOf('=');
  if (i < 1) die(`--env must look like NAME=value, got "${e}"`);
  env[e.slice(0, i)] = e.slice(i + 1);
}

const spinner = progress(process.stderr, { color });
const common = { headers, timeoutMs: Number(values.timeout) || 10000, onProgress: spinner.tick };
try {
  const report = isLab
    ? await lab(target, {
      ...common, command, env,
      audience: values.audience, scope: values.scope, alg: values.alg,
      waitMs: (Number(values.wait) || 30) * 1000,
      issuerPort: Number(values['issuer-port']) || 0, issuerHost: values['issuer-host'], issuerUrl: values['issuer-url'],
      onServerLog: values['server-logs'] ? (x) => process.stderr.write(x) : undefined,
      onReady: ({ env: vars }) => {
        if (command) return;
        console.error(`\nLogin server is up. Start your MCP server with these and Doorman will scan it when it answers:\n\n${Object.entries(vars).map(([k, v]) => `  ${k}=${v}`).join('\n')}\n`);
      },
    })
    : await scan(target, {
      ...common,
      token: values.token || process.env.DOORMAN_TOKEN,
      foreignToken: values['foreign-token'] || process.env.DOORMAN_FOREIGN_TOKEN,
      passive: values.passive,
    });
  spinner.done();
  console.log(renderTerminal(report, { color, verbose: values.verbose, width: process.stdout.columns || 100, htmlPath: values.html }));
  if (values.json) { writeFileSync(values.json, JSON.stringify(report, null, 2)); console.log(`JSON report: ${values.json}`); }
  if (values.html) { writeFileSync(values.html, renderHtml(report)); console.log(`HTML scorecard: ${values.html}`); }
  if (values.markdown) { writeFileSync(values.markdown, renderMarkdown(report), { flag: values.markdown === process.env.GITHUB_STEP_SUMMARY ? 'a' : 'w' }); console.log(`Markdown summary: ${values.markdown}`); }

  if (report.setupProblem) process.exit(2);
  process.exit(failures(report, { failOn: values['fail-on'], ignore }).length ? 1 : 0);
} catch (e) {
  spinner.done();
  die(e.message);
}
