// Every check Doorman runs, with its requirement level and the spec text it comes from.
// Spec baseline: MCP 2026-07-28 authorization (https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)

export const SPEC_VERSION = '2026-07-28';
const MCP = 'https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization';
const MCP_DISC = `${MCP}/authorization-server-discovery`;
const MCP_REG = `${MCP}/client-registration`;
const MCP_SEC = `${MCP}/security-considerations`;

// level: MUST | SHOULD | INFO
// group: discovery | metadata | authserver | tokens | lab | authenticated
export const CHECKS = {
  'RS-01': {
    blocking: true, group: 'discovery', level: 'MUST',
    title: 'Unauthenticated request is rejected with 401',
    problem: "A request with no token doesn't get a 401",
    ref: { label: 'MCP Authorization, Error Handling', url: `${MCP}#error-handling` },
    fix: "Return HTTP 401 for requests with no Authorization header. Don't redirect to a login page and don't serve the request.",
  },
  'RS-02': {
    group: 'discovery', level: 'MUST',
    title: '401 includes a Bearer WWW-Authenticate challenge',
    problem: "The 401 has no usable Bearer challenge",
    ref: { label: 'RFC 6750 Section 3', url: 'https://datatracker.ietf.org/doc/html/rfc6750#section-3' },
    fix: 'Add a WWW-Authenticate: Bearer header to every 401 response. Leave the error code out when the request had no token at all.',
  },
  'RS-03': {
    blocking: true, group: 'discovery', level: 'MUST',
    title: 'Protected Resource Metadata is discoverable',
    problem: "Clients can't find your Protected Resource Metadata",
    ref: { label: 'MCP Authorization Server Discovery, PRM Discovery Requirements', url: `${MCP_DISC}#protected-resource-metadata-discovery-requirements` },
    fix: 'Include resource_metadata="https://your-server/.well-known/oauth-protected-resource/<path>" in the WWW-Authenticate header, or serve the document at a well-known URI.',
  },
  'RS-04': {
    group: 'discovery', level: 'SHOULD',
    title: 'Challenge includes a scope parameter',
    problem: "The challenge doesn't say which scope to ask for",
    ref: { label: 'MCP Authorization, Scope Selection Strategy', url: `${MCP}#scope-selection-strategy` },
    fix: 'Add scope="..." to the 401 challenge so clients request least privilege up front.',
  },
  'RS-05': {
    group: 'discovery', level: 'MUST',
    title: 'MCP endpoint is served over HTTPS',
    problem: "The endpoint is plain HTTP",
    ref: { label: 'OAuth 2.1 Section 1.5 Communication Security', url: 'https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1-13#section-1.5' },
    fix: 'Serve the MCP endpoint over TLS. Bearer tokens over plain HTTP can be stolen in transit.',
  },
  'RS-06': {
    critical: true, group: 'discovery', level: 'MUST',
    title: 'Every kind of request needs a token, not just the first one',
    problem: "Some requests get in with no token at all",
    ref: { label: 'MCP Authorization, Token Requirements', url: `${MCP}#token-requirements` },
    fix: 'Put the auth check in front of the whole MCP route instead of one HTTP method or one message type. If you no longer need the GET stream from older protocol versions answer it with 405.',
  },
  'PRM-01': {
    group: 'metadata', level: 'MUST',
    title: 'Protected Resource Metadata returns valid JSON',
    ref: { label: 'RFC 9728 Section 3.2', url: 'https://datatracker.ietf.org/doc/html/rfc9728#section-3.2' },
    fix: 'Serve the metadata document as application/json with a 200 status.',
  },
  'PRM-02': {
    blocking: true, group: 'metadata', level: 'MUST',
    title: 'resource matches the MCP server URL exactly',
    problem: "resource doesn't match your endpoint URL",
    ref: { label: 'RFC 9728 Section 3.3', url: 'https://datatracker.ietf.org/doc/html/rfc9728#section-3.3' },
    fix: 'Set "resource" to the exact canonical URL clients use to reach the MCP endpoint. Clients are required to reject a mismatch.',
  },
  'PRM-03': {
    blocking: true, group: 'metadata', level: 'MUST',
    title: 'authorization_servers lists at least one server',
    problem: "No usable authorization server is listed",
    ref: { label: 'MCP Authorization Server Discovery, AS Location', url: `${MCP_DISC}#authorization-server-location` },
    fix: 'Add "authorization_servers": ["https://your-issuer"] to the metadata document.',
  },
  'PRM-04': {
    group: 'metadata', level: 'SHOULD',
    title: 'scopes_supported is published',
    problem: "scopes_supported is missing",
    ref: { label: 'RFC 9728 Section 2 (RECOMMENDED)', url: 'https://datatracker.ietf.org/doc/html/rfc9728#section-2' },
    fix: 'Publish the minimal scopes needed for basic functionality in scopes_supported.',
  },
  'PRM-05': {
    group: 'metadata', level: 'SHOULD',
    title: 'offline_access is not requested by the resource',
    problem: "The server asks for offline_access",
    ref: { label: 'MCP Authorization, Refresh Tokens', url: `${MCP}#refresh-tokens` },
    fix: 'Remove offline_access from scopes_supported and from WWW-Authenticate scope. Refresh tokens are a client concern.',
  },
  'PRM-06': {
    group: 'metadata', level: 'MUST',
    title: 'Query string bearer method is not advertised',
    problem: "Advertises tokens in the query string",
    ref: { label: 'OAuth 2.1 Section 5.1 (resource servers MUST ignore query tokens)', url: 'https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1-13#section-5.1' },
    fix: 'Remove "query" from bearer_methods_supported. Tokens in URLs end up in logs and browser history.',
  },
  'AS-01': {
    blocking: true, group: 'authserver', level: 'MUST',
    title: 'Authorization server metadata is discoverable',
    problem: "Authorization server metadata can't be found",
    ref: { label: 'MCP Authorization Server Discovery, AS Metadata Discovery', url: `${MCP_DISC}#authorization-server-metadata-discovery` },
    fix: 'Serve RFC 8414 metadata at /.well-known/oauth-authorization-server or OIDC discovery at /.well-known/openid-configuration using the path rules in the spec.',
  },
  'AS-02': {
    blocking: true, group: 'authserver', level: 'MUST',
    title: 'issuer in metadata is identical to the advertised issuer',
    problem: "The issuer doesn't match",
    ref: { label: 'RFC 8414 Section 3.3', url: 'https://datatracker.ietf.org/doc/html/rfc8414#section-3.3' },
    fix: 'Make the issuer in the metadata byte-for-byte identical to the value in authorization_servers. Trailing slashes count.',
  },
  'AS-03': {
    group: 'authserver', level: 'MUST',
    title: 'Required endpoints and the code response type are present',
    problem: "Required OAuth metadata is missing",
    ref: { label: 'RFC 8414 Section 2', url: 'https://datatracker.ietf.org/doc/html/rfc8414#section-2' },
    fix: 'Publish authorization_endpoint, token_endpoint and response_types_supported containing "code".',
  },
  'AS-04': {
    blocking: true, group: 'authserver', level: 'MUST',
    title: 'PKCE S256 is advertised in code_challenge_methods_supported',
    problem: "PKCE with S256 isn't advertised",
    ref: { label: 'MCP Security Considerations, Authorization Code Protection', url: `${MCP_SEC}#authorization-code-protection` },
    fix: 'Add "code_challenge_methods_supported": ["S256"]. Spec-compliant clients refuse to proceed without it, even if PKCE actually works.',
  },
  'AS-05': {
    group: 'authserver', level: 'MUST',
    title: 'All authorization server endpoints use HTTPS',
    problem: "An OAuth endpoint isn't HTTPS",
    ref: { label: 'MCP Security Considerations, Communication Security', url: `${MCP_SEC}#communication-security` },
    fix: 'Serve every authorization server endpoint over HTTPS.',
  },
  'AS-06': {
    group: 'authserver', level: 'SHOULD',
    title: 'Client ID Metadata Documents are supported',
    problem: "No Client ID Metadata Document support",
    ref: { label: 'MCP Client Registration, CIMD', url: `${MCP_REG}#client-id-metadata-documents` },
    fix: 'Support CIMD and set "client_id_metadata_document_supported": true. DCR is deprecated as of 2026-07-28.',
  },
  'AS-07': {
    group: 'authserver', level: 'SHOULD',
    title: 'Issuer identification (iss) in authorization responses',
    problem: "Mix-up protection (iss) isn't advertised",
    ref: { label: 'MCP Authorization, Authorization Response Validation', url: `${MCP}#authorization-response-validation` },
    fix: 'Return iss in authorization responses and set "authorization_response_iss_parameter_supported": true. The spec expects this to become a MUST.',
  },
  'AS-08': {
    group: 'authserver', level: 'SHOULD',
    title: 'No grants removed by OAuth 2.1 are advertised',
    ref: { label: 'OAuth 2.1 Section 10', url: 'https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1-13#section-10' },
    fix: 'Stop advertising the implicit grant (response type "token") and the resource owner password grant.',
  },
  'TOK-01': {
    critical: true, group: 'tokens', level: 'MUST',
    title: 'Random garbage token is rejected with 401',
    problem: "Accepts a random garbage token",
    ref: { label: 'MCP Authorization, Token Handling', url: `${MCP}#token-handling` },
    fix: 'Validate every token before processing the request and return 401 when validation fails.',
  },
  'TOK-02': {
    critical: true, group: 'tokens', level: 'MUST',
    title: 'Unsigned JWT (alg "none") is rejected',
    problem: "Accepts a token with no signature",
    ref: { label: 'MCP Security Considerations, Access Token Privilege Restriction', url: `${MCP_SEC}#access-token-privilege-restriction` },
    fix: 'Pin the accepted signing algorithms (for example RS256 only). Never decode a JWT without verifying it.',
  },
  'TOK-03': {
    critical: true, group: 'tokens', level: 'MUST',
    title: 'JWT signed with an embedded attacker key is rejected',
    problem: "Accepts a token signed by a key it brought along",
    ref: { label: 'MCP Security Considerations, Access Token Privilege Restriction', url: `${MCP_SEC}#access-token-privilege-restriction` },
    fix: 'Only trust keys from the issuer JWKS. Ignore jwk, jku and x5u headers in incoming tokens.',
  },
  'TOK-04': {
    critical: true, group: 'tokens', level: 'MUST',
    title: 'HS256 token keyed with the public key is rejected (algorithm confusion)',
    problem: "Accepts a token signed with your public key",
    ref: { label: 'MCP Security Considerations, Access Token Privilege Restriction', url: `${MCP_SEC}#access-token-privilege-restriction` },
    fix: 'Pin the algorithm per key. A verifier that lets the token header pick HS256 will use your public key as an HMAC secret and anyone can sign with that.',
  },
  'TOK-05': {
    group: 'tokens', level: 'SHOULD',
    title: 'Invalid token response carries error="invalid_token"',
    problem: "Rejections don't say invalid_token",
    ref: { label: 'OAuth 2.1 Section 5.3.1', url: 'https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1-13#section-5.3.1' },
    fix: 'Return WWW-Authenticate: Bearer error="invalid_token" so clients know to refresh or re-authorize.',
  },
  'TOK-06': {
    group: 'tokens', level: 'SHOULD',
    title: 'Malformed tokens do not crash the server',
    problem: "A malformed token breaks the server",
    ref: { label: 'OAuth 2.1 Section 5.3', url: 'https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1-13#section-5.3' },
    fix: 'Catch token parsing errors and return 401 instead of a 5xx.',
  },
  'TOK-07': {
    group: 'tokens', level: 'SHOULD',
    title: 'Invalid token response links to the metadata',
    problem: "Rejections don't link to your metadata",
    ref: { label: 'MCP Authorization Server Discovery, PRM Discovery Requirements', url: `${MCP_DISC}#protected-resource-metadata-discovery-requirements` },
    fix: 'Send the same resource_metadata="..." you send when there is no token. An expired token is when a client needs it most.',
  },
  'LAB-01': {
    critical: true, group: 'lab', level: 'MUST',
    title: 'Expired token is rejected',
    problem: "Accepts an expired token",
    ref: { label: 'RFC 9068 Section 4 (current time MUST be before exp)', url: 'https://datatracker.ietf.org/doc/html/rfc9068#section-4' },
    fix: 'Check exp on every request and reject tokens that have no exp at all.',
  },
  'LAB-02': {
    critical: true, group: 'lab', level: 'MUST',
    title: 'Token that is not valid yet is rejected',
    problem: "Accepts a token that isn't valid yet",
    ref: { label: 'RFC 7519 Section 4.1.5', url: 'https://datatracker.ietf.org/doc/html/rfc7519#section-4.1.5' },
    fix: 'Check nbf when it is present. A small clock skew allowance is fine and an hour is not.',
  },
  'LAB-03': {
    critical: true, group: 'lab', level: 'MUST',
    title: 'Token from a different issuer is rejected',
    problem: "Accepts a token from a different issuer",
    ref: { label: 'RFC 9068 Section 4 (iss MUST exactly match)', url: 'https://datatracker.ietf.org/doc/html/rfc9068#section-4' },
    fix: "Compare iss to your issuer exactly. Some identity providers sign for many tenants with shared keys so a good signature alone doesn't prove the token came from yours.",
  },
  'LAB-04': {
    critical: true, group: 'lab', level: 'MUST',
    title: 'Token with edited claims is rejected',
    problem: "Accepts a token that was edited after signing",
    ref: { label: 'RFC 9068 Section 4 (signature MUST be validated)', url: 'https://datatracker.ietf.org/doc/html/rfc9068#section-4' },
    fix: 'Verify the signature over the token you received before you read anything out of it.',
  },
  'LAB-05': {
    critical: true, group: 'lab', level: 'MUST',
    title: 'Token signed by an unknown key is rejected, even with a trusted kid',
    problem: "Accepts a token signed by an unknown key",
    ref: { label: 'RFC 9068 Section 4 (signature MUST be validated)', url: 'https://datatracker.ietf.org/doc/html/rfc9068#section-4' },
    fix: 'Use kid only to pick a key from the issuer JWKS and then verify against that key. A familiar kid proves nothing on its own.',
  },
  'LAB-06': {
    critical: true, group: 'lab', level: 'MUST',
    title: 'Key URL inside the token (jku) is ignored',
    problem: "Accepts a token that points at its own keys",
    ref: { label: 'RFC 8725 Section 3.10', url: 'https://datatracker.ietf.org/doc/html/rfc8725#section-3.10' },
    fix: 'Load keys from the issuer you configured and nowhere else. Following jku or x5u lets the caller pick the key and lets them make your server fetch any URL they like.',
  },
  'LAB-07': {
    critical: true, group: 'lab', level: 'MUST',
    title: 'Token with no audience is rejected',
    problem: "Accepts a token with no audience",
    ref: { label: 'MCP Security Considerations, Token Audience Binding', url: `${MCP_SEC}#token-audience-binding-and-validation` },
    fix: 'Require aud instead of checking it only when it happens to be there.',
  },
  'LAB-08': {
    group: 'lab', level: 'SHOULD',
    title: 'Token without the right scope gets a 403 that says which scope to ask for',
    problem: "A missing scope gets the wrong answer",
    ref: { label: 'MCP Authorization, Runtime Insufficient Scope Errors', url: `${MCP}#runtime-insufficient-scope-errors` },
    fix: 'Answer with 403 and WWW-Authenticate: Bearer error="insufficient_scope", scope="...", resource_metadata="...". Clients read that to ask for more access without starting over.',
  },
  'AUTH-01': {
    group: 'authenticated', level: 'INFO',
    title: 'A valid token is accepted',
    problem: "A valid token was turned away",
    ref: { label: 'MCP Authorization, Access Token Usage', url: `${MCP}#access-token-usage` },
    fix: "Nothing else in this group means much until a valid token gets through. Check the issuer, audience and scopes your server expects.",
  },
  'AUTH-02': {
    critical: true, group: 'authenticated', level: 'MUST',
    title: 'Valid token in the query string is not accepted',
    problem: "Accepts a token in the query string",
    ref: { label: 'OAuth 2.1 Section 5.1 (resource servers MUST ignore query tokens)', url: 'https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1-13#section-5.1' },
    fix: 'Only read tokens from the Authorization header.',
  },
  'AUTH-03': {
    critical: true, group: 'authenticated', level: 'MUST',
    title: 'Token issued for a different audience is rejected',
    problem: "Accepts a token meant for a different API",
    ref: { label: 'MCP Security Considerations, Token Audience Binding', url: `${MCP_SEC}#token-audience-binding-and-validation` },
    fix: 'Check the aud claim (or introspection result) contains this server. Accepting tokens minted for other APIs is the confused deputy the spec forbids.',
  },
  'AUTH-04': {
    group: 'authenticated', level: 'INFO',
    title: 'Valid token is audience-bound to this server',
    ref: { label: 'RFC 8707 Section 2', url: 'https://www.rfc-editor.org/rfc/rfc8707.html#section-2' },
    fix: 'Have clients send resource= on authorization and token requests and have the AS put it in aud.',
  },
};

export const GROUPS = {
  discovery: 'Front door',
  metadata: 'Protected Resource Metadata',
  authserver: 'Authorization server',
  tokens: 'Forged and broken tokens',
  lab: 'Well signed but still wrong',
  authenticated: 'Checks with a valid token',
};

// What to call a result. A failure names what's wrong, because "expired token is rejected" next to a red
// cross reads backwards. An unconfirmed failure keeps the neutral title since it might not be true.
export function titleOf(result) {
  const c = CHECKS[result.id];
  return result.status === 'fail' && result.critical !== false && c.problem ? c.problem : c.title;
}
