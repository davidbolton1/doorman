import { createServer } from 'node:http'
import { toNodeHandler } from '@modelcontextprotocol/node'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import { createMcpHandler, withMcpAuth } from 'mcp-handler'

const issuer = process.env.DOORMAN_ISSUER
const audience = process.env.DOORMAN_AUDIENCE
const jwks = createRemoteJWKSet(new URL(process.env.DOORMAN_JWKS_URI))
const scopes = ['mcp:read']

const mcp = createMcpHandler((server) => {
  server.registerTool('ping', { description: 'Say pong' }, async () => ({
    content: [{ type: 'text', text: 'pong' }],
  }))
})

// You write the token check so the issuer and audience are on you
async function verifyToken(_request, token) {
  if (!token) return
  const { payload } = await jwtVerify(token, jwks, { issuer, audience })
  return { token, clientId: payload.client_id ?? '', scopes: (payload.scope ?? '').split(' '), expiresAt: payload.exp }
}

const protectedMcp = withMcpAuth(mcp, verifyToken, {
  required: true, // off by default, which lets requests in with no token
  requiredScopes: scopes,
  resourceMetadataPath: '/.well-known/oauth-protected-resource/mcp',
})

const metadata = { resource: audience, authorization_servers: [issuer], scopes_supported: scopes, bearer_methods_supported: ['header'] }

const fetch = (request) =>
  new URL(request.url).pathname.startsWith('/.well-known/oauth-protected-resource')
    ? Response.json(metadata)
    : protectedMcp(request)

createServer(toNodeHandler({ fetch })).listen(3000, '127.0.0.1')
