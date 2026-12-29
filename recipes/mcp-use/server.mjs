import { MCPServer } from 'mcp-use'
import { createJwtVerifier, oauthCustomProvider } from 'mcp-use/oauth'

const issuer = process.env.DOORMAN_ISSUER

const server = new MCPServer({
  name: 'doorman-check',
  version: '1.0.0',
  oauth: oauthCustomProvider({
    oauthMetadata: {
      issuer,
      authorization_endpoint: `${issuer}/authorize`,
      token_endpoint: `${issuer}/token`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code'],
      code_challenge_methods_supported: ['S256'],
    },
    createTokenVerifier(resource) {
      return createJwtVerifier({
        issuer,
        jwksUrl: new URL(process.env.DOORMAN_JWKS_URI),
        resource,
      })
    },
    mapAuthInfo(authInfo) {
      const payload = authInfo.extra?.payload ?? {}
      return { user: { id: String(payload.sub) }, payload, permissions: [] }
    },
  }),
})

server.tool({ name: 'ping', description: 'Say pong' }, () => ({
  content: [{ type: 'text', text: 'pong' }],
}))

await server.listen(3000)
