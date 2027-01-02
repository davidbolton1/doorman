# Doorman

[![test](https://github.com/davidbolton1/doorman/actions/workflows/test.yml/badge.svg)](https://github.com/davidbolton1/doorman/actions/workflows/test.yml)
[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/19165/badge)](https://www.bestpractices.dev/projects/19165)

**Checks whether your MCP server actually checks IDs at the door.**

Your MCP server can connect to Claude, show a nice login screen and list its tools while still letting in a JWT with no signature at all. Nothing in the happy path will tell you since every real client sends a real token. Doorman is the bouncer's bouncer. It walks up without a token, then with a garbage one, then with a few forged ones, and tells you who got in.

Try it on the included demo server. The example leaves out one check.

```bash
npx mcp-doorcheck demo
```

![Doorman's HTML report for a server that forgot to check the audience. Clients can connect: yes. Is the door locked: no. Grade F.](docs/report.png)

That server checks the signature, the expiry and the issuer. It just never asks who the token was for, so a token for any other API at the same company opens it too.

If you're on Python this is worth five minutes today. The official MCP SDK (v2) prints a warning at startup and then leaves its own audience check off. Unless you set `validate_token_resource=True` or check `aud` in your own verifier, nobody's looking. It says 3.0 will turn it on by default. FastMCP's `JWTVerifier` treats `audience` as optional and doesn't make a fuss if you forget it.

Doorman also checks the boring half: Protected Resource Metadata, authorization server discovery, PKCE advertising and client registration. That's the stuff that makes a server work in one client and fall over in the next. Every check is pinned to the [MCP 2026-07-28 authorization spec](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) or the RFC behind it and [they're all listed here](docs/checks.md).

No dependencies and it runs on Node 20 or newer.

## Caught in the wild

Doorman has flagged real problems in projects people use. Here's where each one stands:

- **FastMCP (TypeScript).** The JWT example in the README only checked the signature. A server built from it took a token from a different issuer, one with no audience and one meant for a different API. The fix merged in [#791](https://github.com/punkpeye/fastmcp/pull/791) and shipped in 4.32.0.
- **Hono MCP middleware.** The 401 pointed clients at a metadata URL that returned a 404 so a client that follows the spec stopped before login. The fix merged in [#2373](https://github.com/honojs/middleware/pull/2373) and appears in the [0.4.5 changelog](https://github.com/honojs/middleware/blob/main/packages/mcp/CHANGELOG.md#045).
- **MCP Python SDK.** v2 leaves its own audience check off unless you set `validate_token_resource=True`. That's documented behavior so there's nothing to fix, just something to know.

Testing real MCP logins for this project keeps finding bugs in other people's code too. These fixes got merged:

- **Hono MCP middleware** ([#2374](https://github.com/honojs/middleware/pull/2374), [0.4.2](https://github.com/honojs/middleware/blob/main/packages/mcp/CHANGELOG.md#042)). OAuth sends POST requests as forms but the revoke and authorize handlers only read JSON so a standard request got a 500. For `/revoke` that meant signing out didn't actually cancel the token.
- **MCP Ruby SDK** ([#864](https://github.com/modelcontextprotocol/ruby-sdk/pull/864), [1.15.0](https://github.com/modelcontextprotocol/ruby-sdk/blob/main/CHANGELOG.md#1150---2026-12-25)). When a login server's issuer had a path and ended in a slash the client kept that slash in the addresses it tried. A server that only answers at the address the spec describes never got found.
- **mcp-proxy** ([#148](https://github.com/punkpeye/mcp-proxy/pull/148), 6.11.9). FastMCP for TypeScript runs on it. If your login check threw its own 401 the way FastMCP's README shows, the client got no link and had to guess where to log in. The same example server went from a D to a B in Doorman after both updates.

If you maintain an MCP client, [try seven issuers against your discovery code](docs/issuer-discovery/#test-your-client-with-node). You can see which URLs your client tries and whether it keeps the last slash on the issuer. The tests run with Node and you don’t need to install Doorman.

## Try it on your server

You don't need a real token or a real login provider. `doorman lab` starts a throwaway login server, starts your MCP server pointed at it and then hands your server one good token and a pile of bad ones.

```bash
npx mcp-doorcheck lab http://127.0.0.1:3000/mcp -- npm start
```

Your server has to trust the lab issuer for this to work, so Doorman sets these before it starts your command:

| Variable | What it is |
|---|---|
| `DOORMAN_ISSUER` | The issuer, with metadata at the usual well-known URLs |
| `DOORMAN_JWKS_URI` | Its public keys |
| `DOORMAN_INTROSPECTION_URL` | Token introspection if that's how you validate |
| `DOORMAN_AUDIENCE` | The `aud` in the good token. It's your MCP URL unless you pass `--audience` |

You probably already have your own names for those so map them instead of changing your code:

```bash
npx mcp-doorcheck lab http://127.0.0.1:3000/mcp \
  --env OAUTH_ISSUER={issuer} --env API_AUDIENCE={audience} -- npm start
```

The good token matters more than it looks. A server that rejects everything would ace every forged token check so if yours turns away the good one Doorman won't grade it. You get exit code 2 and a guess at what's misconfigured, based on whether your server ever asked the lab issuer for its keys.

A few things lab mode needs from your server:

- **It checks tokens with public keys or introspection.** A server that verifies with a shared HS256 secret can't be tested this way since Doorman would need your secret to sign a good token. Scan it running instead.
- **It takes the issuer from config.** The lab issuer is plain HTTP on localhost, so if your code builds `https://${DOMAIN}/` itself map the whole URL to one variable instead of just the domain.
- **It signs with RS256, ES256 or EdDSA.** RS256 is the default and `--alg` switches it.
- **It can reach the lab issuer.** That's automatic when your server runs on the same machine. For Docker give the login server a fixed port and an address the container can reach:

```bash
npx mcp-doorcheck lab http://127.0.0.1:3000/mcp \
  --issuer-host 0.0.0.0 --issuer-port 9999 --issuer-url http://host.docker.internal:9999 \
  -- docker compose up
```

Your compose file has to pass the variables through (`OAUTH_ISSUER: ${DOORMAN_ISSUER}` and so on) and on Linux the container also needs `extra_hosts: ["host.docker.internal:host-gateway"]`.

## Put it in CI

Copy [the workflow](examples/mcp-auth.yml) to `.github/workflows/mcp-auth.yml`. It assumes a Node app that starts with `npm start` and runs on port 3000. The [setup guide](docs/ci.md) covers configuration, the first run, troubleshooting and a status badge.

The action writes a summary on the run page and adds annotations for individual problems. The default gate fails on MUST failures and setup errors. A server that rejects the valid control gets no grade.

On other CI systems the CLI exits 0 when the run passes, 1 for a blocking check and 2 for a setup error or inconclusive run. For a known issue the action's `ignore` input takes a comma-separated list of check IDs. Ignored findings still appear in the report.

## Get the fix

`npx mcp-doorcheck explain TOK-02` prints what a check means and working code for the TypeScript SDK, the Python SDK and FastMCP. The HTML report has the same code under most token and metadata problems and it handles the claim names Auth0 and Okta use (`azp` and `scp`). Those snippets aren't decoration either: CI builds real servers out of them every week, scans them and then deletes the audience check to make sure Doorman still notices.

In FastMCP 4.2.12 it matters where you put `required_scopes`. Put it on `JWTVerifier` and a valid token that's missing a scope gets [a 401](https://github.com/PrefectHQ/fastmcp/issues/8072). In the [Python example](recipes/fastmcp-python/server.py) I set it on `RemoteAuthProvider` and set `challenge_scopes` there too so the client knows what to ask for.

## Scan a server that's already running

```bash
# Discovery and metadata only, no tokens and no tool calls
npx mcp-doorcheck https://your-server/mcp --passive

# Full scan with an HTML scorecard
npx mcp-doorcheck https://your-server/mcp --html report.html

# Best results: add a real token and one issued for a different API
DOORMAN_TOKEN=eyJ... DOORMAN_FOREIGN_TOKEN=eyJ... \
  npx mcp-doorcheck https://your-server/mcp --html report.html

# Server behind an API gateway or WAF that wants its own header
npx mcp-doorcheck https://your-server/mcp -H "X-Api-Key: abc123"
```

This is also how you check your real authorization server since lab mode swaps it out. Without a token the best answer you can get is "Door locked: probably" because a server that rejects everyone looks the same from outside. Passing tokens through environment variables keeps them out of your shell history. Doorman scrubs real tokens and custom header values from every report it writes, including anywhere the server echoes them back.

## The report

Add `--html report.html` to get the scorecard in the screenshot. It opens with one plain sentence on where you stand and a numbered "Fix these first" list with security holes at the top and spec nitpicks at the bottom.

Findings come with the HTTP exchange behind them and a **Copy as curl** button. When you scan a running server the forged tokens are included in full, which means you can paste the command and watch your server accept a token with no signature. Real tokens show up as `$DOORMAN_TOKEN` in those commands and never appear in full. The report does keep the start of each response, which can include your tool list, so give it a quick look before it goes in a public ticket.

`--json` and `--markdown` write the same results for scripts and pull requests.

## Try it against broken servers

The repo ships with a reference server that does everything right and 26 more that are broken or just unusual, from `accepts-alg-none` and `ignores-audience` to one that streams forever when it accepts a token and one that only speaks the older protocol version. The test suite pins down exactly which checks each one should trip, so a false positive fails the build the same way a miss does. Lab mode has its own set in `mocks/lab-server.js`.

```bash
git clone https://github.com/davidbolton1/doorman && cd doorman
npm test                                    # no install needed
npm run test:sdks                           # real MCP SDKs, needs npm install in integration/ and pip
npm run demo                                # scans every mock and writes scorecards to examples/
npm run demo -- --serve ignores-audience    # keeps one running so you can point the CLI at it
```

## Frameworks it's been run on

| Framework | Version | Bad tokens turned away | Notes |
|---|---|---|---|
| [FastMCP](https://github.com/PrefectHQ/fastmcp) (Python) | 4.2.12 | Yes | With both scope settings on the provider. Leave out `challenge_scopes` and the [challenge leaves out the scope](https://github.com/PrefectHQ/fastmcp/issues/8078) |
| [Ruby SDK](recipes/ruby-sdk/server.rb) (official) | 1.15.0 | Yes | All 31 checks passed on the example server |
| [Go SDK](recipes/go-sdk/main.go) (official) | 1.9.1 | Yes | All 31 checks passed with the token checks in the example server |
| [Arcade MCP](https://github.com/ArcadeAI/arcade-mcp) | arcade-mcp-server 1.35.1 | Yes | |
| [mcp-use](https://github.com/mcp-use/mcp-use) | 2.14.0 | Yes | |
| [Hono MCP middleware](https://github.com/honojs/middleware) | @hono/mcp 0.4.5 | Yes | You write the token check. The [metadata URL works](https://github.com/honojs/middleware/pull/2373) when the client sends no token. [#2465](https://github.com/honojs/middleware/pull/2465) covers what happens when the client sends an expired one. |
| [FastMCP](https://github.com/punkpeye/fastmcp) (TypeScript) | 4.32.0 | Yes | With `JWKSVerifier` and an audience set |
| [Better Auth](https://github.com/better-auth/better-auth) | @better-auth/mcp 1.7.32 | Yes | All 31 checks passed. The audience is required so you can't forget it. |
| [MCP Auth](https://github.com/mcp-auth/js) | mcp-auth 1.0.0-beta.1 | Yes | The [401 says `invalid_token`](https://github.com/modelcontextprotocol/typescript-sdk/issues/3124) when no token was sent. That comes from the TypeScript SDK. |
| [Vercel's mcp-handler](https://github.com/vercel/mcp-handler) | 2.6.0 | Yes | You write the token check. Set `required: true` or it lets in requests with no token. Same `invalid_token` note as MCP Auth. |

These results are for the [example servers](recipes) I ran on Dec 29, 2026. I used the GitHub release tags for [Ruby](https://github.com/modelcontextprotocol/ruby-sdk) and [Go](https://github.com/modelcontextprotocol/go-sdk) so I haven't verified the install commands against the package registries.

If you're adding a recipe, include the server settings you used. With FastMCP one line changes what the client gets back.

## Where it fits

The official [MCP conformance suite](https://github.com/modelcontextprotocol/conformance) tests whether your server speaks the protocol correctly and you should run it. As of 0.2.0 it has no server scenarios for rejecting bad tokens, which is the part Doorman covers. They're better together.

## What it can't see

Doorman is black box so it only knows what the server and authorization server say over HTTP. It doesn't test whether your authorization server enforces exact redirect URI matching, rotates refresh tokens for public clients, or actually puts the `resource` parameter into `aud`. It also can't see which tools check which scopes. Those need a full OAuth flow or a code review. A clean report means the door is locked against the obvious tricks and not that the building is secure.

## Be nice

Only scan servers you own or have permission to test. Active mode sends up to eight deliberately invalid tokens one at a time with a short pause between them (a couple more if a response needs a second look). It also calls a tool that doesn't exist and tries to open an event stream, both with no token. The whole scan is usually under 25 requests but it's still someone else's door. `--passive` cuts it down to reading public metadata plus one request with no token. Lab mode only talks to your server and its own login server.

## Contributing

See the [roadmap](ROADMAP.md) for small projects, including documentation and accessibility work. Already using Doorman? [Share a public workflow](docs/adoption.md) if your team wants to be listed.

Found a server Doorman gets wrong? That's the most useful thing you can send me. [CONTRIBUTING.md](CONTRIBUTING.md) has the short version of how checks work.

## Security

See [SECURITY.md](SECURITY.md) for how to report a problem in Doorman itself or one you found with it.

## License

MIT. Built by [David Bolton](https://davidbolton.dev), who spends his days helping teams put identity in front of their AI agents.
