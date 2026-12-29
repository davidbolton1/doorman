import { createServer } from 'node:http'
import { createMcpProtectedRequestHandler } from '@better-auth/mcp'
import { toNodeHandler } from '@modelcontextprotocol/node'
import { McpServer, createMcpHandler } from '@modelcontextprotocol/server'

const issuer = process.env.DOORMAN_ISSUER
const audience = process.env.DOORMAN_AUDIENCE
const scopes = ['mcp:read']

const mcp = createMcpHandler(() => {
  const server = new McpServer({ name: 'doorman-check', version: '1.0.0' })
  server.registerTool('ping', { description: 'Say pong' }, async () => ({
    content: [{ type: 'text', text: 'pong' }],
  }))
  return server
})

// audience is required here and it won't start without one
const protectedMcp = createMcpProtectedRequestHandler(
  { issuer, audience, jwksUrl: process.env.DOORMAN_JWKS_URI, requiredScopes: scopes },
  (request) => mcp.fetch(request)
)

// Better Auth serves this for you when it's also your login server
const metadata = { resource: audience, authorization_servers: [issuer], scopes_supported: scopes, bearer_methods_supported: ['header'] }

const fetch = (request) =>
  new URL(request.url).pathname.startsWith('/.well-known/oauth-protected-resource')
    ? Response.json(metadata)
    : protectedMcp(request)

createServer(toNodeHandler({ fetch })).listen(3000, '127.0.0.1')
