import { createServer } from 'node:http'
import { toNodeHandler } from '@modelcontextprotocol/node'
import { McpServer, createMcpHandler, oauthMetadataResponse, requireBearerAuth } from '@modelcontextprotocol/server'
import { MCPAuth } from 'mcp-auth'

const scopes = ['mcp:read']
const mcpAuth = new MCPAuth({
  protectedResourceMetadata: {
    resource: process.env.DOORMAN_AUDIENCE, // also the audience it checks for
    authorizationServer: { issuer: process.env.DOORMAN_ISSUER, type: 'oauth' },
    scopesSupported: scopes,
  },
})
const gate = requireBearerAuth(mcpAuth.getBearerAuthOptions({ requiredScopes: scopes }))

const mcp = createMcpHandler(() => {
  const server = new McpServer({ name: 'doorman-check', version: '1.0.0' })
  server.registerTool('ping', { description: 'Say pong' }, async () => ({
    content: [{ type: 'text', text: 'pong' }],
  }))
  return server
})

async function fetch(request) {
  if (new URL(request.url).pathname.startsWith('/.well-known/')) {
    const metadata = oauthMetadataResponse(request, await mcpAuth.getAuthMetadataOptions())
    if (metadata) return metadata
  }
  const auth = await gate(request)
  return auth instanceof Response ? auth : mcp.fetch(request, { authInfo: auth })
}

createServer(toNodeHandler({ fetch })).listen(3000, '127.0.0.1')
