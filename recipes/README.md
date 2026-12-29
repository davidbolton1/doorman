# Recipes

One small server per framework, set up the way that framework's docs say to check tokens. Each one reads the three variables lab mode sets (`DOORMAN_ISSUER`, `DOORMAN_JWKS_URI` and `DOORMAN_AUDIENCE`) so there's nothing to configure.

They're here for two reasons. You can copy the one for your framework as a starting point, and you can rerun any row in the README's table yourself instead of taking my word for it.

| Framework | Install | Run |
|---|---|---|
| FastMCP (Python) | `pip install fastmcp` | `npx mcp-doorcheck lab http://127.0.0.1:8000/mcp -- python recipes/fastmcp-python/server.py` |
| Ruby SDK (official) | `gem install mcp jwt rackup webrick` | `npx mcp-doorcheck lab http://127.0.0.1:9292/mcp -- ruby recipes/ruby-sdk/server.rb` |
| Go SDK (official) | `(cd recipes/go-sdk && go mod tidy)` | `npx mcp-doorcheck lab http://127.0.0.1:8090/mcp -- go run -C recipes/go-sdk .` |
| Arcade MCP | `pip install arcade-mcp-server` | `npx mcp-doorcheck lab http://127.0.0.1:8000/mcp -- python recipes/arcade/server.py` |
| mcp-use | `npm install --prefix recipes/mcp-use` | `npx mcp-doorcheck lab http://localhost:3000/mcp -- node recipes/mcp-use/server.mjs` |
| Hono MCP middleware | `npm install --prefix recipes/hono` | `npx mcp-doorcheck lab http://127.0.0.1:3000/mcp -- node recipes/hono/server.mjs` |
| FastMCP (TypeScript) | `npm install --prefix recipes/fastmcp-typescript` | `npx mcp-doorcheck lab http://127.0.0.1:8080/mcp -- node recipes/fastmcp-typescript/server.mjs` |
| Better Auth | `npm install --prefix recipes/better-auth` | `npx mcp-doorcheck lab http://127.0.0.1:3000/mcp -- node recipes/better-auth/server.mjs` |
| MCP Auth | `npm install --prefix recipes/mcp-auth` | `npx mcp-doorcheck lab http://127.0.0.1:3000/mcp -- node recipes/mcp-auth/server.mjs` |
| Vercel's mcp-handler | `npm install --prefix recipes/mcp-handler` | `npx mcp-doorcheck lab http://127.0.0.1:3000/mcp -- node recipes/mcp-handler/server.mjs` |

Run everything from the repo root. mcp-use uses `localhost` because that's the address its metadata publishes.

## Adding one

A recipe is the easiest pull request to send. Make a folder named after the framework, add one server file with a single `ping` tool, read the three variables above and add a row to this table and the one in the main README with the version you tested. Paste the last few lines of Doorman's output in the pull request so I can see what you saw.
