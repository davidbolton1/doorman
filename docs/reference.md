# Command and report reference

Everything you can pass to Doorman and everything it gives back. For what the checks mean see [checks.md](checks.md) and for a first CI run see [ci.md](ci.md).

The commands below say `doorman`. If you haven't installed it, type `npx mcp-doorcheck` there instead.

## Commands

| Command | What it does |
|---|---|
| `doorman lab <mcp-url> -- <command>` | Starts your server against a throwaway login server and tests it. Leave out `-- <command>` and Doorman prints the variables and waits for you to start the server yourself |
| `doorman <mcp-url>` | Scans a server that's already running |
| `doorman explain <check-id>` | Prints what a check means, the spec section behind it and code to fix it when there is some |
| `doorman demo` | Runs lab mode on a built-in server that forgot to check the audience |

## Options for lab mode

| Option | Default | What it does |
|---|---|---|
| `--audience <aud>` | The resource your server publishes | The `aud` your server expects |
| `--scope <scopes>` | What your server asks for | Scopes to put in the test tokens |
| `--alg <alg>` | `RS256` | Signing algorithm for the test tokens: `RS256`, `ES256` or `EdDSA` |
| `--env NAME=value` | | Sets a variable for your server. `{issuer}`, `{jwks}`, `{introspection}`, `{audience}` and `{url}` get filled in. Repeatable |
| `--wait <seconds>` | `30` | How long to wait for your server to answer |
| `--server-logs` | off | Shows your server's output |
| `--issuer-port <port>` | Any free port | Fixed port for the login server |
| `--issuer-host <host>` | `127.0.0.1` | Address the login server listens on |
| `--issuer-url <url>` | | How your server reaches the login server when that's different, like in Docker. Needs `--issuer-port` |

## Options for a running server

| Option | What it does |
|---|---|
| `--token <jwt>` | A real access token for this server. `DOORMAN_TOKEN` does the same and stays out of your shell history |
| `--foreign-token <jwt>` | A token from the same authorization server for a different API. `DOORMAN_FOREIGN_TOKEN` works too |
| `--passive` | Only reads metadata and sends one request with no token. No forged tokens and no tool calls |

Lab mode makes its own tokens so these three are refused there.

## Options for both

| Option | Default | What it does |
|---|---|---|
| `-H`, `--header <h>` | | Extra header on every request, like `"X-Api-Key: abc"`. Repeatable |
| `--html <file>` | | Writes the HTML scorecard |
| `--json <file>` | | Writes the full report as JSON |
| `--markdown <file>` | | Writes a short summary. It appends when the file is `$GITHUB_STEP_SUMMARY` and overwrites anything else |
| `--fail-on <level>` | `must` | Which failed checks exit 1: `must`, `should` (both levels) or `never` |
| `--ignore <ids>` | | Comma separated check IDs that shouldn't fail the run. They still show up in the report |
| `--timeout <ms>` | `10000` | Timeout for each request |
| `--verbose` | off | Shows detail for passing checks too |
| `--no-color` | off | Plain terminal output. Setting `NO_COLOR` does the same |
| `-v`, `--version` | | Prints the version |
| `-h`, `--help` | | Prints the help |

## Exit codes

| Code | Meaning |
|---|---|
| 0 | Nothing failed at the level you picked with `--fail-on` |
| 1 | At least one check failed at that level |
| 2 | The scan couldn't run or it proves nothing, like when your server turns away the good token |

## The JSON report

`--json` writes one object. It's the same one `scan()` and `lab()` return.

| Field | What's in it |
|---|---|
| `tool`, `toolVersion`, `specVersion` | `doorman`, its version and the MCP spec version it checks against |
| `target`, `scannedAt`, `durationMs` | The URL, an ISO 8601 start time and how long it took |
| `mode` | `passive`, `lab`, `authenticated` and `foreignToken` are true or false. `forgedFrom` says where the forged tokens got their claims, or null |
| `discovered` | What Doorman found on the way in: `open`, `probeShape`, `prmUrl`, `prmVia`, `prm` and `authorizationServers` |
| `results` | One entry per check, described below |
| `setupProblem` | A sentence when your server refused the good token, otherwise null |
| `score` | `points`, `grade`, `critical`, `blocking`, `counts` and the two `verdicts` |
| `transcript` | Every request and response, in order |

Each entry in `results` has an `id` from [checks.md](checks.md), a `status` of `pass`, `fail`, `warn`, `skip` or `info`, a `detail` sentence and an `evidence` list of positions in `transcript`. Some also have `critical` or `inconclusive`.

`score.verdicts.connect` is `yes`, `no` or `open`. `score.verdicts.locked` is `yes`, `no`, `probably`, `unclear` or `unknown`, where `unknown` means no tokens were sent. Grades run from `A` to `F` plus `N/A`.

A `transcript` entry has a `label`, the `request` and either a `response` or an `error`. Responses keep a few headers and the first 600 characters of the body. That can include your tool list, so look it over before you share it.

## The GitHub Action

Inputs and outputs are described in [action.yml](../action.yml). `url` is the only required input. With `command` set the action runs lab mode and without it the action scans a running server. Its `wait` default is 60 seconds because CI runners are slower than your laptop.

## From JavaScript

```js
import { lab } from 'mcp-doorcheck/lab';
import { scan } from 'mcp-doorcheck';
import { renderHtml } from 'mcp-doorcheck/html';

const report = await lab('http://127.0.0.1:3000/mcp', { command: ['npm', 'start'] });
console.log(report.score.verdicts.locked);
```

| Import | Function | What it takes |
|---|---|---|
| `mcp-doorcheck` | `scan(url, options)` | `token`, `foreignToken`, `passive`, `headers` (an object), `timeoutMs`, `delayMs` and `onProgress` |
| `mcp-doorcheck/lab` | `lab(url, options)` | `command` (a string or an array), `audience`, `scope`, `alg`, `env` (an object), `issuerPort`, `issuerHost`, `issuerUrl`, `waitMs`, `onReady`, `onServerLog` and the `headers`, `timeoutMs`, `delayMs` and `onProgress` options from `scan` |
| `mcp-doorcheck/html` | `renderHtml(report)` | A report. Returns the HTML as a string |
| `mcp-doorcheck/markdown` | `renderMarkdown(report)` | A report. Returns markdown |
| `mcp-doorcheck/terminal` | `renderTerminal(report, options)` | A report plus `color`, `verbose`, `width` and `htmlPath`. Returns text |

`scan` and `lab` return a promise for the report and throw when the scan can't run. A failed check doesn't throw, so look at `report.results` or the verdicts.
