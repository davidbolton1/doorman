import { FastMCP } from 'fastmcp'
import { JWKSVerifier } from 'fastmcp/auth'

const issuer = process.env.DOORMAN_ISSUER
const resource = process.env.DOORMAN_AUDIENCE
const verifier = new JWKSVerifier({
  jwksUri: process.env.DOORMAN_JWKS_URI,
  issuer,
  audience: resource, // optional in JWKSVerifier, so easy to forget
})

const server = new FastMCP({
  name: 'doorman-check',
  version: '1.0.0',
  oauth: {
    enabled: true,
    authorizationServer: {
      issuer,
      authorizationEndpoint: `${issuer}/authorize`,
      tokenEndpoint: `${issuer}/token`,
      jwksUri: process.env.DOORMAN_JWKS_URI,
      responseTypesSupported: ['code'],
    },
    protectedResource: { resource, authorizationServers: [issuer] },
  },
  authenticate: async (request) => {
    const header = request.headers.authorization
    if (!header?.startsWith('Bearer ')) {
      throw new Response(null, { status: 401, statusText: 'Missing or invalid authorization header' })
    }
    const result = await verifier.verify(header.slice(7))
    if (!result.valid) {
      throw new Response(null, { status: 401, statusText: 'Invalid OAuth token' })
    }
    return { userId: result.claims.sub }
  },
})

server.addTool({ name: 'ping', description: 'Say pong', execute: async () => 'pong' })

server.start({ transportType: 'httpStream', httpStream: { port: 8080, host: '127.0.0.1' } })
