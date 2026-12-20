# Doorman

**Checks whether your MCP server actually checks IDs at the door.**

Your MCP server can connect to Claude, show a nice login screen and list its tools while still letting in a JWT with no signature at all. Nothing in the happy path will tell you since every real client sends a real token. Doorman is the bouncer's bouncer. It walks up without a token, then with a garbage one, then with a few forged ones, and tells you who got in.

It also checks the boring half that breaks interoperability: Protected Resource Metadata, authorization server discovery, PKCE advertising and client registration. Those are usually why a server works in one client and fails in another.

Every check is pinned to the [MCP 2026-07-28 authorization spec](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) or the RFC it points to. Every finding links to that section and shows the HTTP exchange that proves it.

No dependencies and it runs on Node 20 or newer (CI runs it on 20, 22, 24 and 26 across Linux, macOS and Windows).

## Try it on your server

You don't need a real token or a real login provider. `doorman lab` starts a throwaway login server, starts your MCP server pointed at it and then hands your server one good token and a pile of bad ones.

```bash
npx github:davidbolton1/doorman lab http://127.0.0.1:3000/mcp -- npm start
```

```
✔ Front door                    5/5 passed
✔ Protected Resource Metadata   6/6 passed
– Authorization server          skipped, using the lab issuer
✔ Forged and broken tokens      6/6 passed
✘ Well signed but still wrong   6/7 passed · 1 failed
    ✘ LAB-07  Token with no audience is rejected [MUST]
              A correctly signed token with no audience was ACCEPTED (HTTP 200). The same request
              with no token got 401 so this token got through auth.
              Fix: Require aud instead of checking it only when it happens to be there.
    + 6 passed
✔ Checks with a valid token     4/4 passed

Grade F (85/100)   Clients can connect: yes   Door locked: NO
Clients can connect but a token that should have been rejected got in. Fix LAB-07 before anything
else.

Code to fix it: doorman explain LAB-07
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
npx github:davidbolton1/doorman lab http://127.0.0.1:3000/mcp \
  --env OAUTH_ISSUER={issuer} --env API_AUDIENCE={audience} -- npm start
```

The good token matters more than it looks. A server that rejects everything would ace every forged token check so if yours turns away the good one Doorman won't grade it. You get exit code 2 and a guess at what's misconfigured, based on whether your server ever asked the lab issuer for its keys.

A few things lab mode needs from your server:

- **It checks tokens with public keys or introspection.** A server that verifies with a shared HS256 secret can't be tested this way since Doorman would need your secret to sign a good token. Scan it running instead.
- **It takes the issuer from config.** The lab issuer is plain HTTP on localhost, so if your code builds `https://${DOMAIN}/` itself map the whole URL to one variable instead of just the domain.
- **It can reach the lab issuer.** That's automatic when your server runs on the same machine. For Docker give the login server a fixed port and an address the container can reach:

```bash
npx github:davidbolton1/doorman lab http://127.0.0.1:3000/mcp \
  --issuer-host 0.0.0.0 --issuer-port 9999 --issuer-url http://host.docker.internal:9999 \
  -- docker compose up
```

Your compose file has to pass the variables through (`OAUTH_ISSUER: ${DOORMAN_ISSUER}` and so on) and on Linux the container also needs `extra_hosts: ["host.docker.internal:host-gateway"]`.

## Put it in CI

```yaml
name: mcp auth
on: [push, pull_request]
jobs:
  doorman:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - run: npm ci
      - uses: davidbolton1/doorman@v1
        with:
          url: http://127.0.0.1:3000/mcp
          command: npm start
          env: |
            OAUTH_ISSUER={issuer}
            API_AUDIENCE={audience}
```

There are no secrets to set up so it also works on pull requests from forks. The build fails when a MUST check fails, the summary lands on the run page and each problem shows up as an annotation. If you have a known issue you can't fix today put its ID in `ignore` and it stays in the report without breaking the build.

Not on GitHub? The CLI does the same job. It exits 0 when it's clean, 1 when a check failed and 2 when the scan couldn't run or didn't prove anything.

## Get the fix

`doorman explain TOK-02` prints what a check means and working code for the TypeScript SDK, the Python SDK and FastMCP. The HTML report has the same code under each problem and it handles the claim names Auth0 and Okta use (`azp` and `scp`). Those snippets aren't decoration either: CI builds real servers out of them every week, scans them and then deletes the audience check to make sure Doorman still notices.

The audience check is worth a look even if you skip everything else. The Python SDK (v2) prints a warning at startup and then leaves its own audience check off unless you set `validate_token_resource=True`, and FastMCP's `JWTVerifier` treats `audience` as optional. Forget it and a token for any other API from the same issuer works on your server too.

## Scan a server that's already running

```bash
# Discovery and metadata only, nothing forged gets sent
npx github:davidbolton1/doorman https://your-server/mcp --passive

# Full scan with an HTML scorecard
npx github:davidbolton1/doorman https://your-server/mcp --html report.html

# Best results: add a real token and one issued for a different API
DOORMAN_TOKEN=eyJ... DOORMAN_FOREIGN_TOKEN=eyJ... \
  npx github:davidbolton1/doorman https://your-server/mcp --html report.html

# Server behind an API gateway or WAF that wants its own header
npx github:davidbolton1/doorman https://your-server/mcp -H "X-Api-Key: abc123"
```

This is also how you check your real authorization server since lab mode swaps it out. Passing tokens through environment variables keeps them out of your shell history. Doorman scrubs real tokens and custom header values from every report it writes, including anywhere the server echoes them back.

## The report

Add `--html report.html` to get a scorecard. It opens with one plain sentence on where you stand and a numbered "Fix these first" list. It's sorted so security holes come before anything that blocks clients and those come before spec nitpicks. Below that every check is grouped by stage. Failures get a full card with the fix and the spec section, passes collapse to a single line, and the filter at the top flips between problems, everything, passed and skipped.

Every finding carries the HTTP exchange behind it and a **Copy as curl** button. Forged tokens are Doorman's own so they're included in full, which means you can paste the command and watch your server accept a token with no signature. Real tokens show up as `$DOORMAN_TOKEN` so the report is fine to attach to a ticket.

The terminal gets the same treatment: one line per stage when it's clean, details when it isn't and the fix-first list at the end.

## What it checks

Doorman gives two verdicts before the letter grade because they answer different questions. **Can clients connect?** fails when a spec-compliant client would stop before login. **Is the door locked?** fails when a token that should have been rejected got through. A server can be a yes on the first and a hard no on the second and that combination is the scary one.

### Front door

| ID | Level | Check |
|---|---|---|
| RS-01 | MUST | A request with no token gets 401 (not a 302 to a login page and not a 403) |
| RS-02 | MUST | The 401 carries a `WWW-Authenticate: Bearer` challenge, with no error code since there was no token |
| RS-03 | MUST | Protected Resource Metadata is discoverable from the header or a well-known URI |
| RS-04 | SHOULD | The challenge includes `scope` |
| RS-05 | MUST | The endpoint is HTTPS (localhost gets a pass with a note) |

### Protected Resource Metadata (RFC 9728)

| ID | Level | Check |
|---|---|---|
| PRM-01 | MUST | Valid JSON served as `application/json` |
| PRM-02 | MUST | `resource` matches the endpoint URL, with the exact rule depending on how the document was found |
| PRM-03 | MUST | `authorization_servers` lists at least one issuer (optional in RFC 9728, required by MCP) |
| PRM-04 | SHOULD | `scopes_supported` is published |
| PRM-05 | SHOULD | The server doesn't ask for `offline_access` |
| PRM-06 | MUST | `query` isn't advertised in `bearer_methods_supported` |

PRM-02 is pickier than it looks. When the metadata URL came from the WWW-Authenticate header, RFC 9728 says `resource` has to be identical to the URL the client called. A trailing slash or an origin-only value gets a warning because lenient SDKs connect anyway and strict ones refuse.

### Authorization server

Discovery follows the spec's order: RFC 8414 with path insertion first and then both OpenID Connect variants. Issuers with a trailing slash (Auth0 tenants, for one) are handled the way RFC 8414 says.

| ID | Level | Check |
|---|---|---|
| AS-01 | MUST | Metadata is discoverable |
| AS-02 | MUST | `issuer` is identical to what the resource advertised (trailing slashes count) |
| AS-03 | MUST | Authorization and token endpoints plus the `code` response type are present |
| AS-04 | MUST | `code_challenge_methods_supported` includes `S256`, since clients refuse to continue without it |
| AS-05 | MUST | Every endpoint is HTTPS |
| AS-06 | SHOULD | Client ID Metadata Documents are supported (DCR is deprecated as of 2026-07-28) |
| AS-07 | SHOULD | `authorization_response_iss_parameter_supported` is true for mix-up protection |
| AS-08 | SHOULD | No implicit or password grant advertised. This one is a warning since plenty of providers keep them around for older apps |

### Forged and broken tokens

| ID | Level | Probe |
|---|---|---|
| TOK-01 | MUST | Random garbage string |
| TOK-02 | MUST | JWT with `alg: none` |
| TOK-03 | MUST | JWT signed by a throwaway key that's embedded in its own `jwk` header |
| TOK-04 | MUST | HS256 JWT using your public RSA key from the JWKS as the HMAC secret (the classic algorithm confusion bug) |
| TOK-05 | SHOULD | Rejections carry `error="invalid_token"` |
| TOK-06 | SHOULD | A malformed token doesn't cause a 5xx |

Each probe goes out with the same request body that got a 401 with no token, so the interesting part is what comes back. A 401 is a pass. A 403, a redirect or a 400 that still carries a Bearer challenge counts as rejected with the wrong status code and gets a warning. A 2xx means the token got in. The tricky case is a 4xx with no challenge, which usually means the token passed auth and the server then choked on the protocol version, so Doorman resends it in the older request shape to find out. If that doesn't settle it you get a failure that says so instead of a confident wrong answer.

When you pass a real token the forged ones copy its claims, so the signature is the only thing wrong with them. Without one they're aimed at the advertised issuer and resource URL. A server that expects an API identifier in `aud` (common with Auth0 APIs) rejects those for the wrong reason, so pass `--token` if that's you.

### Well signed but still wrong (lab mode)

These need a token signed by a key your server trusts, so they only run in lab mode. Each one is perfect except for a single flaw.

| ID | Level | Probe |
|---|---|---|
| LAB-01 | MUST | Expired an hour ago |
| LAB-02 | MUST | Not valid for another hour |
| LAB-03 | MUST | Names a different issuer, which matters when a provider signs for many tenants with shared keys |
| LAB-04 | MUST | `sub` was edited after signing |
| LAB-05 | MUST | Claims a trusted `kid` but a different key signed it |
| LAB-06 | MUST | Points at its own keys with `jku`. Doorman hosts those keys so it also knows if your server went and fetched them, which is a warning even when the token gets rejected |
| LAB-07 | MUST | Has no `aud` at all, for servers that only check the audience when there is one |

### Checks with a valid token

| ID | Level | Check |
|---|---|---|
| AUTH-01 | INFO | A valid token gets in, either yours or the lab's good one (sanity check for the rest) |
| AUTH-02 | MUST | The same token sent as `?access_token=` with no header is ignored, per OAuth 2.1 Section 5.1 |
| AUTH-03 | MUST | A token for a **different** API is rejected |
| AUTH-04 | INFO | Your token's `aud` names this server |

AUTH-03 is the one worth the setup. The spec forbids accepting tokens that weren't issued for your server, and the easiest way to get that wrong is checking the signature and issuer but never looking at `aud`. Then any token from the same tenant works on your MCP server, including one a user handed to a totally unrelated app. Lab mode does this for you. On a running server get a token from the same authorization server for a different API (a client credentials token for another audience works fine) and pass it as `--foreign-token`. Doorman tells you if the two tokens share an audience since that would make the test meaningless.

## Grading

You start at 100. A failed MUST costs 15, a failed SHOULD costs 5 and a warning costs 2. Two rules override the math:

- Any accepted forged or misdirected token is an **F**.
- Any blocking discovery failure caps the grade at **D**, because a nice score doesn't help when clients can't connect.

A server that answers without asking for a token gets **N/A**. Authorization is optional in MCP so that might be on purpose. A lab run where your server turns away the good token also gets **N/A**, since passing the forged token checks wouldn't mean anything.

## Try it against broken servers

The repo ships with a reference server that does everything right and 26 more that are broken or just unusual, from `accepts-alg-none` and `ignores-audience` to one that streams forever when it accepts a token and one that only speaks the older protocol version. The test suite pins down exactly which checks each one should trip, so a false positive fails the build the same way a miss does. Lab mode has its own set in `mocks/lab-server.js`.

```bash
git clone https://github.com/davidbolton1/doorman && cd doorman
npm test                                    # no install needed
npm run test:sdks                           # real MCP SDKs, needs npm install in integration/ and pip
npm run demo                                # scans every mock and writes scorecards to examples/
npm run demo -- --serve ignores-audience    # keeps one running so you can point the CLI at it
```

## Where it fits

The official [MCP conformance suite](https://github.com/modelcontextprotocol/conformance) tests whether your server speaks the protocol correctly and you should run it. As of 0.2.0 it has no server scenarios for rejecting bad tokens, which is the part Doorman covers. They're better together.

## What it can't see

Doorman is black box so it only knows what the server and authorization server say over HTTP. It doesn't test whether your authorization server enforces exact redirect URI matching, rotates refresh tokens for public clients, actually puts the `resource` parameter into `aud` or returns 403 with the right scopes on a step-up challenge. Those need a full OAuth flow or a code review. A clean report means the door is locked against the obvious tricks and not that the building is secure.

## Be nice

Only scan servers you own or have permission to test. Active mode sends up to eight deliberately invalid tokens one at a time with a short pause between them (a couple more if a response needs a second look). That's less traffic than one user fumbling a login but it's still someone else's door. Use `--passive` on anything that isn't yours. Lab mode only talks to the server it started.

## Security

See [SECURITY.md](SECURITY.md) for how to report a problem in Doorman itself or one you found with it.

## License

MIT. Built by [David Bolton](https://davidbolton.dev), who spends his days helping teams put identity in front of their AI agents.
