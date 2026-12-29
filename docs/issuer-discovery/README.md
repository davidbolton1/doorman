# Same discovery locations, different issuer strings

A small set of offline examples for clients implementing the [MCP 2026-07-28 discovery rules](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/authorization-server-discovery). The question came from [the merged Ruby SDK discovery fix](https://github.com/modelcontextprotocol/ruby-sdk/pull/864). These examples are independent of Doorman’s server checks. You can copy the JSON into a client test suite without installing Doorman.

## One example

Given the issuer `https://login.example/acme/`, the candidate paths in priority order are

1. `/.well-known/oauth-authorization-server/acme`
2. `/.well-known/openid-configuration/acme`
3. `/acme/.well-known/openid-configuration`

The same paths apply to the issuer ending in `/acme`. The two original issuer strings remain distinct. Use the original issuer when checking the issuer returned in a metadata document. The examples cover candidate construction only. A client that succeeds early need not fetch the remaining candidates.

## What to use

[The JSON file](cases.json) contains seven literal inputs and their ordered expected URLs. The host-only example has two distinct candidates. The path cases have three each. Two matched pairs isolate the final slash. The mixed-case example keeps a nondefault port and the case of the tenant path. The final row represents a named authorization server below a host. The `expectedMetadataIssuer` field preserves the input string verbatim.

Run `node docs/issuer-discovery/check.mjs` and `python3 docs/issuer-discovery/check.py` from the repository root with Node 20+ and Python 3.9+. No package installation, network calls, keys or tokens are involved. Both programs compare their own example logic against the same fixed answers.

For a client project with a pure URL builder, the useful comparison is between the project's own ordered output and the JSON expectations. For a lazy implementation, record the candidate sequence using an in-memory stub. Adopt only relevant rows under the project's normal review process. The two local checks do not test a released SDK, a login flow, metadata validation or server behavior.

## Which case came from where

| Public record | Example | Distinction |
| --- | --- | --- |
| [MCP Ruby SDK 864](https://github.com/modelcontextprotocol/ruby-sdk/pull/864) | nested-slash | Construct the URLs correctly when a path ends in a slash. David authored the merged fix. |
| [Vercel AI 26674](https://github.com/vercel/ai/issues/26674) | nested and nested-slash | Retain the original issuer string for comparison. David reported the issue. AdityaZulkarnaen authored [26837](https://github.com/vercel/ai/pull/26837). |
| [Dify 49736](https://github.com/langgenius/dify/issues/49736) | named-server | A tenant-specific issuer has its own metadata locations. The order matters. David reported the issue. lhy-dcf authored [49768](https://github.com/langgenius/dify/pull/49768). |

The expected values follow the specifications. The public threads motivate the examples. No results are claimed for current versions of these projects.

## Why these expectations

- [MCP authorization server discovery](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/authorization-server-discovery) defines candidate order, including both OpenID Connect locations for a path issuer.
- [RFC 8414 §3.1](https://www.rfc-editor.org/rfc/rfc8414.html#section-3.1) describes path insertion. [§3.3](https://www.rfc-editor.org/rfc/rfc8414.html#section-3.3) covers issuer identity.
- [OpenID Connect Discovery §4.1](https://openid.net/specs/openid-connect-discovery-1_0.html#ProviderConfigurationRequest) describes path appending.

No rule is inferred here for repeated slashes, path encoding, redirects, malformed input, transport failure or fallback after mismatched metadata. Protected resource metadata describes a different discovery step.
