# Changelog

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
