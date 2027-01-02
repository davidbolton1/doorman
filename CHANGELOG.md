# Changelog

## Unreleased

- On Windows a path with a space and a trailing backslash (`"C:\my app\"`) no longer swallows the next argument when lab mode starts your server.
- The markdown summary keeps backslashes from your server's responses.
- [docs/reference.md](docs/reference.md) lists every option, exit code and report field.
- CodeQL runs on every push.

## 1.1.4

- **TOK-07 (new):** the 401 for a rejected token should carry the same `resource_metadata` link as the 401 for no token. `@hono/mcp` 0.4.5 leaves it out, so a client with an expired token has to guess where to log in. It's a warning when the document is still at a well-known URI since the spec allows that.
- Recipes for the official Ruby and Go SDKs.

## 1.1.3

- The action's description fits the Marketplace's 125 character limit now. Nothing else changed in the code.
- The README lists the upstream fixes that got merged.

## 1.1.2

- Lab mode asks for the scopes in your server's 401 first and only falls back to `scopes_supported`, which is the order the spec gives clients. A server that asks for a scope it doesn't list in its metadata could come back with no grade.
- The commands Doorman tells you to run next work through `npx` now. They used to assume you had it installed.
- If your server can't start because its port is taken, lab mode says so. It used to grade whatever was already answering there.
- The lab's login server can't land on your server's port anymore.
- The README installs from npm.

## 1.1.1

- `--passive` is actually passive now. It was still trying a tool call and an event stream, which isn't what the docs promised.
- The docs no longer say a report is safe to share without looking. Tokens are hidden but it can show your tool list.
- The README example pins the action to exact code.

## 1.1.0

Doorman was too sure of itself in a few places so this one is mostly about earning the word "locked".

- **"Door locked: yes" now needs proof.** A server that rejects everyone used to get a yes. Without a good token to compare with you now get "probably".
- **No answer isn't a rejection.** If a bad token makes your server crash or hang up you get "unclear" and a pointer to your logs.
- **RS-06 (new):** finds servers that ask for a token on the first request but let a tool call or a GET stream through with none.
- **LAB-08 (new):** a token that's only missing a scope should get a 403 that names the scope and not a 401 that logs the user out.
- Servers that let anyone list tools but protect tool calls now get a full scan. They used to be written off as having no auth.
- `doorman demo` shows it working on a built-in server.
- `--alg` for servers that only take ES256 or EdDSA. The algorithm confusion test covers those keys now too.
- If the good token gets a 403 that names a scope, lab mode asks for that scope and tries again like a real client would.
- The FastMCP fix puts scopes on the auth provider. On the verifier a missing scope turns into a 401.
- Piped output and CI logs no longer have color codes in them.

## 1.0.0

- `doorman lab` starts your server against a throwaway login server and tests it with tokens that are signed correctly but wrong in one way each. No real credentials needed.
- Seven new checks (LAB-01 to LAB-07): expired, not valid yet, wrong issuer, edited claims, unknown key behind a trusted `kid`, attacker `jku` and no audience.
- A lab run where your server also refuses the good token gets no grade and exits 2, with a guess at what's misconfigured.
- GitHub Action with outputs, a job summary and annotations. No secrets needed.
- `doorman explain <check>` and a "Show me the code" panel in the HTML report, with fixes for the TypeScript SDK, Python SDK and FastMCP. CI builds real servers from those snippets every week.
- `--ignore` for known issues and a `test:sdks` script for the real SDK servers.

## 0.2.0

- Audit fixes: 400 responses with a Bearer challenge count as rejections, streaming responses can't hang a probe, older protocol versions get a second look and forged tokens copy your real token's claims.
- HTML report rebuilt around a plain verdict, a fix-first list and Copy as curl.
- `--header` and `--markdown`.

## 0.1.0

- First version: discovery, metadata, authorization server and forged token checks against MCP 2026-07-28.
