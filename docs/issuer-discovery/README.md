# Does the last slash matter?

I ran into this working on [OAuth discovery in the Ruby SDK](https://github.com/modelcontextprotocol/ruby-sdk/pull/864) for the Model Context Protocol (MCP). Say my issuer is `https://login.example/acme/`. If I drop the last slash, do I look for the metadata somewhere else?

I get the same three paths either way. Here’s the [order MCP specifies](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/authorization-server-discovery).

1. `/.well-known/oauth-authorization-server/acme`
2. `/.well-known/openid-configuration/acme`
3. `/acme/.well-known/openid-configuration`

The catch is what I do with the answer. If I started with `https://login.example/acme/` and the document comes back with `https://login.example/acme` as its issuer, that’s a mismatch. I need the original string for that comparison.

## Try it in your client

Start with `tenant` and `tenant-slash` in [cases.json](cases.json). Compare the URLs your client builds with `candidates` in order and check that the issuer you expect still matches `expectedMetadataIssuer`. If your client builds one URL at a time you can use a local stub to record the sequence. A client that succeeds on the first request can stop there.

I included seven cases so you can also try a bare host, a nested path and a mixed-case tenant on a different port. The bare host gives you two distinct URLs because the two OpenID Connect locations coincide. You can copy the file into your tests without installing Doorman.

To see how I got the expected URLs, run either example from the repo root with Node 20+ or Python 3.9+.

```sh
node docs/issuer-discovery/check.mjs
python3 docs/issuer-discovery/check.py
```

Both examples run offline and compare their own URL builders against the same file. A passing run tells you those builders agree with the examples. You’ll still need to test how your client handles the returned metadata.

## Test your client with Node

Say my client finds the right issuer on the third try. I’d still like to know what it tried the first two times.

Each time I run discovery I pick one URL to return the metadata. The others return a 404. That gives me 20 runs across seven issuers. You can try the [example client](replay.test.mjs) from the repo root with Node 20 or later. It also runs six tests of the helper itself.

```sh
node --test docs/issuer-discovery/replay.test.mjs
```

Copy [replay.mjs](replay.mjs) and [cases.json](cases.json) into the same folder. Save this as `discovery.test.mjs` next to them and change the import and function call to match your client.

```js
import test from 'node:test';
import { discoveryTests } from './replay.mjs';
import { discover } from './my-client.mjs';

for (const { name, run } of discoveryTests()) {
  test(name, () => run((issuer, fetchFn) => discover(issuer, { fetchFn })));
}
```

Run `node --test discovery.test.mjs` from that folder. Start each run with an empty cache and return the metadata document from your adapter. Make sure the client sends every request through `fetchFn`. The stub stays offline but it can’t intercept calls your client makes on its own.

If you see `returnedExpectedIssuer: true` with `requests: [1, 'other URL', 2]`, your client returned the issuer I expected but tried an extra URL between the first and second entries in `candidates`. I compare the full sequence through the first success so an extra request will fail that test.

The stub always puts the original issuer in the document. You’ll need a separate test to see if your client rejects a different one.

## Try two released clients

[How did Ruby find a document that returned a 404?](ruby-hono/) I ran the Ruby client and the TypeScript metadata helper against two versions of Hono. The example uses these same seven issuers and prints the requests for one of them.

## Where the cases came from

| Public thread | Cases | What prompted the example |
| --- | --- | --- |
| [MCP Ruby SDK 864](https://github.com/modelcontextprotocol/ruby-sdk/pull/864) | nested-slash | I fixed how the client builds discovery URLs when the issuer path ends in a slash. |
| [Vercel AI 26674](https://github.com/vercel/ai/issues/26674) | nested and nested-slash | I reported the issuer comparison issue and AdityaZulkarnaen opened [26837](https://github.com/vercel/ai/pull/26837). |
| [Dify 49736](https://github.com/langgenius/dify/issues/49736) | named-server | I reported the discovery order issue for an issuer with a path and lhy-dcf opened [49768](https://github.com/langgenius/dify/pull/49768). |

I used those reports to pick the inputs. The specs below are where I got the expected results.

## References

- [MCP authorization server discovery](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/authorization-server-discovery) defines candidate order, including both OpenID Connect locations for a path issuer.
- [RFC 8414 §3.1](https://www.rfc-editor.org/rfc/rfc8414.html#section-3.1) describes path insertion. [§3.3](https://www.rfc-editor.org/rfc/rfc8414.html#section-3.3) covers issuer identity.
- [OpenID Connect Discovery §4.1](https://openid.net/specs/openid-connect-discovery-1_0.html#ProviderConfigurationRequest) describes path appending.

I left repeated slashes, path encoding, redirects and malformed input out of these examples. They don’t cover network failures, fallback after an issuer mismatch or protected resource discovery.
