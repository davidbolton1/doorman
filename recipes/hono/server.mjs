import { serve } from '@hono/node-server'
import { StreamableHTTPTransport, bearerAuth, simpleMcpAuthRouter } from '@hono/mcp'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Hono } from 'hono'
import { createRemoteJWKSet, jwtVerify } from 'jose'

const issuer = process.env.DOORMAN_ISSUER
const audience = process.env.DOORMAN_AUDIENCE
const jwks = createRemoteJWKSet(new URL(process.env.DOORMAN_JWKS_URI))

const mcp = new McpServer({ name: 'doorman-check', version: '1.0.0' })
mcp.registerTool('ping', { description: 'Say pong' }, async () => ({
  content: [{ type: 'text', text: 'pong' }],
}))
const transport = new StreamableHTTPTransport()
await mcp.connect(transport)

const app = new Hono()
app.route('/', simpleMcpAuthRouter({ issuer, resourceServerUrl: new URL(audience) }))
app.use(
  '/mcp',
  bearerAuth({
    verifyToken: async (token) => {
      try {
        await jwtVerify(token, jwks, { issuer, audience })
        return true
      } catch {
        return false
      }
    },
  })
)
app.all('/mcp', (c) => transport.handleRequest(c))

serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 3000 })
