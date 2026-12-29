# What Doorman checks

Doorman gives two verdicts before the letter grade because they answer different questions.

**Can clients connect?** fails when a spec-compliant client would stop before login.

**Is the door locked?** has a few possible answers:

| Answer | Meaning |
|---|---|
| yes | A good token got in and every bad one was turned away |
| no | A bad token got in or some requests work with no token at all |
| probably | Every bad token was turned away but no good token got in either. A server that rejects everyone looks exactly the same, so use lab mode or a working `--token` to settle it |
| unclear | A bad token got a confusing answer or no answer at all. The report says which one and how to check by hand |
| not tested | No tokens were sent |

A server can be a yes on the first question and a hard no on the second and that combination is the scary one.

## Front door

| ID | Level | Check |
|---|---|---|
| RS-01 | MUST | A request with no token gets 401 (not a 302 to a login page and not a 403) |
| RS-02 | MUST | The 401 carries a `WWW-Authenticate: Bearer` challenge, with no error code since there was no token |
| RS-03 | MUST | Protected Resource Metadata is discoverable from the header or a well-known URI |
| RS-04 | SHOULD | The challenge includes `scope` |
| RS-05 | MUST | The endpoint is HTTPS (localhost gets a pass with a note) |
| RS-06 | MUST | Every kind of request needs a token. Doorman calls a made-up tool and tries to open a GET stream, both with no token |

RS-06 catches auth that only guards one door. Passive mode skips it. It's an easy mistake when the check is attached to `POST /mcp` or to one message type and the older GET stream or tool calls never go through it. The made-up tool can't exist so nothing runs even if your server lets it in.

Some servers let anyone list tools and only ask for a token when a tool gets called. Doorman notices that and runs the rest of the scan against `tools/call`.

## Protected Resource Metadata (RFC 9728)

| ID | Level | Check |
|---|---|---|
| PRM-01 | MUST | Valid JSON served as `application/json` |
| PRM-02 | MUST | `resource` matches the endpoint URL, with the exact rule depending on how the document was found |
| PRM-03 | MUST | `authorization_servers` lists at least one issuer (optional in RFC 9728, required by MCP) |
| PRM-04 | SHOULD | `scopes_supported` is published |
| PRM-05 | SHOULD | The server doesn't ask for `offline_access` |
| PRM-06 | MUST | `query` isn't advertised in `bearer_methods_supported` |

PRM-02 is pickier than it looks. When the metadata URL came from the WWW-Authenticate header, RFC 9728 says `resource` has to be identical to the URL the client called. A trailing slash or an origin-only value gets a warning because lenient SDKs connect anyway and strict ones refuse.

## Authorization server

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

## Forged and broken tokens

| ID | Level | Probe |
|---|---|---|
| TOK-01 | MUST | Random garbage string |
| TOK-02 | MUST | JWT with `alg: none` |
| TOK-03 | MUST | JWT signed by a throwaway key that's embedded in its own `jwk` header |
| TOK-04 | MUST | HS256 JWT using your own public key from the JWKS as the HMAC secret (the classic algorithm confusion bug) |
| TOK-05 | SHOULD | Rejections carry `error="invalid_token"` |
| TOK-06 | SHOULD | A malformed token doesn't cause a 5xx |
| TOK-07 | SHOULD | Rejections carry the same `resource_metadata` link as the 401 with no token. A warning if clients can still find the document at a well-known URI |

Each probe goes out with the same request body that got a 401 with no token, so the interesting part is what comes back. A 401 is a pass. A 403, a redirect or a 400 that still carries a Bearer challenge counts as rejected with the wrong status code and gets a warning. A 2xx means the token got in. The tricky case is a 4xx with no challenge, which usually means the token passed auth and the server then choked on the protocol version, so Doorman resends it in the older request shape to find out. If that doesn't settle it you get a failure that says so instead of a confident wrong answer. No answer at all isn't a rejection either, since the token may have crashed something.

When you pass a real token the forged ones copy its claims, so the signature is the only thing wrong with them. Without one they're aimed at the advertised issuer and resource URL. A server that expects an API identifier in `aud` (common with Auth0 APIs) rejects those for the wrong reason, so pass `--token` if that's you.

## Well signed but still wrong (lab mode)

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
| LAB-08 | SHOULD | Has no scopes. The right answer is a 403 that names the scope to ask for. A 401 tells the client its token is bad, so the user will likely end up back at the login screen for no reason |

If your server asks for scopes but still answers LAB-08 with a 200 you get a note instead of a failure, since checking scopes inside each tool is a perfectly good design.

## Checks with a valid token

| ID | Level | Check |
|---|---|---|
| AUTH-01 | INFO | A valid token gets in, either yours or the lab's good one (sanity check for the rest) |
| AUTH-02 | MUST | The same token sent as `?access_token=` with no header is ignored, per OAuth 2.1 Section 5.1 |
| AUTH-03 | MUST | A token for a **different** API is rejected |
| AUTH-04 | INFO | Your token's `aud` names this server |

AUTH-03 is the one worth the setup. The spec forbids accepting tokens that weren't issued for your server, and the easiest way to get that wrong is checking the signature and issuer but never looking at `aud`. Then any token from the same tenant works on your MCP server, including one a user handed to a totally unrelated app. Lab mode does this for you. On a running server get a token from the same authorization server for a different API (a client credentials token for another audience works fine) and pass it as `--foreign-token`. Doorman tells you if the two tokens share an audience since that would make the test meaningless.

## Grading

You start at 100. A failed MUST costs 15, a failed SHOULD costs 5 and a warning costs 2. Two rules override the math:

- Any accepted forged or misdirected token is an **F** and so is any request that works with no token when others need one.
- Any blocking discovery failure caps the grade at **D**, because a nice score doesn't help when clients can't connect.

A server that answers without asking for a token gets **N/A**. Authorization is optional in MCP so that might be on purpose. A lab run where your server turns away the good token also gets **N/A**, since passing the forged token checks wouldn't mean anything.
