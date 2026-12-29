# How did Ruby find a document that returned a 404?

I fixed two discovery issues in the Model Context Protocol (MCP) and wanted to see what happened when I put the old client and server together.

Hono told the client where to find the document and then returned a 404 at that exact address. Ruby tried again with `/mcp` on the end and got it. The TypeScript SDK’s metadata helper stopped at the 404. Leave the address out and the same helper found the document on the first try.

If I’d only tested Ruby I could’ve missed the Hono bug entirely.

## Try it

From the repo root run this with Bash, Node, npm, Ruby and RubyGems. I used Node 24 and Ruby 3.4 on Linux.

```sh
bash docs/issuer-discovery/ruby-hono/run.sh
```

[The script](run.sh) downloads the packages into a temporary directory and removes it when it exits. Once the packages are there the tests run in memory. You don’t need a tenant or a running server.

## Which address did the client use?

I mounted the resource at `https://api.example/mcp`. When I asked for it without a token I got a 401 with a `WWW-Authenticate` header pointing to `/.well-known/oauth-protected-resource`.

I passed that address to `discoverOAuthProtectedResourceMetadata` in the [TypeScript SDK](https://www.npmjs.com/package/@modelcontextprotocol/sdk/v/1.32.2). Then I left it out. With no hint the helper tried `/.well-known/oauth-protected-resource/mcp` first. I ran both versions of the test for each of the [seven issuers](../cases.json).

| Hono middleware | Found the document using the advertised URL | Found it without the hint |
| --- | ---: | ---: |
| `@hono/mcp` 0.4.4 | 0/7 | 7/7 |
| `@hono/mcp` 0.4.5 | 7/7 | 7/7 |

[My Hono change](https://github.com/honojs/middleware/pull/2373) made the document available at both addresses. The numbers above are for that one helper. A client can still have its own fallback.

## What did Ruby do with the answer?

The document tells Ruby which login server to use. Say the issuer is `https://login.example/application/o/store/` and the only place I serve its metadata is `/application/o/store/.well-known/openid-configuration`. Version 1.14.0 of the Ruby SDK tried `/application/o/store//.well-known/openid-configuration` with two slashes after `store`. [My Ruby SDK change](https://github.com/modelcontextprotocol/ruby-sdk/pull/864) takes the last slash off the path when building the URL. The issuer in the document still ends in a slash.

I gave each possible metadata URL a turn being the only one that worked. That gave me 20 runs per pairing. I stopped when the SDK asked my app to approve the authorization request, before registration or sign-in.

| Hono middleware | Ruby MCP SDK | Reached the approval callback | Metadata requests across 20 runs |
| --- | --- | ---: | ---: |
| 0.4.4 | 1.14.0 | 11/20 | 88 |
| 0.4.5 | 1.14.0 | 11/20 | 68 |
| 0.4.4 | 1.15.0 | 20/20 | 79 |
| 0.4.5 | 1.15.0 | 20/20 | 59 |

Upgrading the Ruby SDK got the other nine cases through discovery. All nine had an issuer path ending in a slash. Upgrading Hono saved one request on every run, even the ones that didn’t make it to the callback.

[The Hono app](capture.mjs) handles the requests in process. [The Ruby test](replay.rb) gives the SDK those responses through an in-memory HTTP adapter and uses a simulated login server. [The comparison](review.mjs) checks the individual requests and prints the four traces for the store example. The totals exclude the first 401.
