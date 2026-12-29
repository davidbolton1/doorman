// Copy-paste fixes. The same code runs in integration/ against the real SDKs in CI, so if an SDK
// changes under us the build breaks before a reader does.
const VERIFY = ['TOK-01', 'TOK-02', 'TOK-03', 'TOK-04', 'TOK-06', 'LAB-01', 'LAB-02', 'LAB-03', 'LAB-04', 'LAB-05', 'LAB-06', 'LAB-07', 'AUTH-03'];
const CHALLENGE = ['RS-01', 'RS-02', 'RS-03', 'RS-04', 'TOK-05', 'TOK-07', 'LAB-08', 'AUTH-02'];
const METADATA = ['PRM-01', 'PRM-02', 'PRM-03', 'PRM-04', 'PRM-05', 'PRM-06'];

export const RECIPES = {
  verify: {
    checks: VERIFY,
    title: 'Verify the token properly',
    why: 'One strict verify call covers every token check: it pins the algorithm, takes keys only from your issuer and requires iss, aud and exp.',
    code: {
      'TypeScript SDK v2': `import { createRemoteJWKSet, jwtVerify } from 'jose';
import { OAuthError, OAuthErrorCode } from '@modelcontextprotocol/server';

// exactly as it appears in iss, trailing slash and all (Auth0 issuers end in /)
const ISSUER = 'https://your-issuer.example.com';
const RESOURCE = new URL('https://mcp.example.com/mcp');
// use the jwks_uri from your issuer's metadata
const jwks = createRemoteJWKSet(new URL(\`\${ISSUER}/.well-known/jwks.json\`));

export const verifier = {
  async verifyAccessToken(token) {
    try {
      const { payload } = await jwtVerify(token, jwks, {
        issuer: ISSUER,
        audience: RESOURCE.href,
        algorithms: ['RS256'],
        requiredClaims: ['exp'],
      });
      return {
        token,
        clientId: payload.client_id ?? payload.azp,
        scopes: Array.isArray(payload.scp) ? payload.scp : (payload.scope ?? '').split(' ').filter(Boolean),
        expiresAt: payload.exp,
        resource: RESOURCE,
      };
    } catch (e) {
      throw new OAuthError(OAuthErrorCode.InvalidToken, e.message);
    }
  },
};`,
      'Python SDK v2': `import anyio.to_thread
import jwt  # pip install "pyjwt[crypto]"
from mcp.server.auth.provider import AccessToken, TokenVerifier

# exactly as it appears in iss, trailing slash and all (Auth0 issuers end in /)
ISSUER = "https://your-issuer.example.com"
RESOURCE = "https://mcp.example.com/mcp"
# use the jwks_uri from your issuer's metadata
jwks = jwt.PyJWKClient(f"{ISSUER}/.well-known/jwks.json")


class JWTVerifier(TokenVerifier):
    async def verify_token(self, token: str) -> AccessToken | None:
        return await anyio.to_thread.run_sync(self._verify, token)

    def _verify(self, token: str) -> AccessToken | None:
        try:
            claims = jwt.decode(
                token,
                jwks.get_signing_key_from_jwt(token).key,
                algorithms=["RS256"],
                issuer=ISSUER,
                audience=RESOURCE,
                options={"require": ["exp", "iss", "aud"]},
            )
        except (jwt.PyJWTError, ValueError):
            return None
        return AccessToken(
            token=token,
            client_id=claims.get("client_id") or claims.get("azp") or claims["sub"],
            scopes=claims["scp"] if isinstance(claims.get("scp"), list) else claims.get("scope", "").split(),
            expires_at=claims["exp"],
            resource=RESOURCE,
            subject=claims["sub"],
            claims=claims,
        )

# Also set validate_token_resource=True in AuthSettings.
# In v2 it is off by default, so the SDK won't check the audience for you.`,
      FastMCP: `from fastmcp.server.auth.providers.jwt import JWTVerifier

verifier = JWTVerifier(
    jwks_uri="https://your-issuer.example.com/.well-known/jwks.json",
    issuer="https://your-issuer.example.com",
    audience="https://mcp.example.com/mcp",  # optional in FastMCP, so easy to forget
    algorithm="RS256",
)
# Leave required_scopes off here and set the scopes on RemoteAuthProvider.
# On the verifier a missing scope counts as a bad token, so users get a 401 and a login screen.`,
    },
  },
  challenge: {
    checks: CHALLENGE,
    title: 'Send the right 401',
    why: 'Let the SDK middleware read the Authorization header and build the challenge. It gets the status, the metadata link and the scope right.',
    code: {
      'TypeScript SDK v2': `import { getOAuthProtectedResourceMetadataUrl, requireBearerAuth } from '@modelcontextprotocol/express';

app.post('/mcp', requireBearerAuth({
  verifier,
  requiredScopes: ['tools:read'],
  resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(new URL('https://mcp.example.com/mcp')),
}), handler);`,
      'Python SDK v2': `from mcp.server.auth.settings import AuthSettings
from mcp.server.mcpserver import MCPServer

settings = AuthSettings(
    issuer_url="https://your-issuer.example.com",
    resource_server_url="https://mcp.example.com/mcp",
    required_scopes=["tools:read"],
    scopes_supported=["tools:read"],
    validate_token_resource=True,
)
mcp = MCPServer("my-server", token_verifier=JWTVerifier(), auth=settings)`,
      FastMCP: `from fastmcp import FastMCP
from fastmcp.server.auth import RemoteAuthProvider

auth = RemoteAuthProvider(
    token_verifier=verifier,
    authorization_servers=["https://your-issuer.example.com"],
    base_url="https://mcp.example.com",
    required_scopes=["tools:read"],   # what every request needs
    scopes_supported=["tools:read"],  # published in your metadata
    challenge_scopes=["tools:read"],  # sent with the 401 and 403
)
mcp = FastMCP("my-server", auth=auth)`,
    },
  },
  metadata: {
    checks: METADATA,
    title: 'Publish Protected Resource Metadata',
    why: 'The SDK can serve this document for you. The one value to get exactly right is the URL clients use to reach your server, path included.',
    code: {
      'TypeScript SDK v2': `import { mcpAuthMetadataRouter } from '@modelcontextprotocol/express';

const oauthMetadata = await (await fetch(
  'https://your-issuer.example.com/.well-known/oauth-authorization-server',
)).json();

app.use(mcpAuthMetadataRouter({
  oauthMetadata,
  resourceServerUrl: new URL('https://mcp.example.com/mcp'),
  scopesSupported: ['tools:read'],
}));`,
    },
  },
};
// Python builds its challenge and its metadata from the same settings.
for (const k of ['Python SDK v2', 'FastMCP']) RECIPES.metadata.code[k] = RECIPES.challenge.code[k];

export function recipeFor(id) {
  return Object.values(RECIPES).find((r) => r.checks.includes(id)) || null;
}
