// A tiny MCP resource server plus authorization server metadata, configurable to be
// correct or broken in one specific way. Used by the test suite and `npm run demo`.
import http from 'node:http';
import { generateKeyPairSync, createSign, createVerify, createPublicKey, createHmac } from 'node:crypto';

const b64 = (x) => Buffer.from(x).toString('base64url');

export const DEFAULTS = {
  open: false,
  redirect: false,
  forbidden: false,
  challenge: 'full', // full | bare | none
  prmLocation: 'path', // path | root | none
  headerPrm: true,
  brokenHeaderPrm: false,
  resource: 'exact', // exact | wrong | slash | origin | missing
  scopes: true,
  offline: false,
  queryMethod: false,
  prmContentType: 'application/json',
  asKind: 'oauth', // oauth | oidc-tenant
  issuerMismatch: false,
  pkce: true,
  httpEndpoints: false,
  cimd: true,
  dcr: true,
  iss: true,
  implicit: false,
  validation: 'strict', // strict | accept-none | decode-only | trust-jwk | alg-confusion | no-aud | no-exp
  acceptQuery: false,
  invalidTokenError: true,
  crashOnMalformed: false,
  rejectWith: 401,
  rejectError: 'invalid_token',
  errorOnNoToken: false,
  audience: null, // token audience the server expects; defaults to the endpoint URL
  protocol: 'current', // current | legacy (objects to the 2026-07-28 shape after auth)
  sse: false, // accepted requests get a never-ending event stream
  gatewayKey: null, // require x-gateway-key on every request, like an API gateway would
};

export function startMock(overrides = {}) {
  const cfg = { ...DEFAULTS, ...overrides };
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'mock-1', use: 'sig', alg: 'RS256' };

  let origin = '';
  const mcpPath = '/mcp';
  const issuer = () => (cfg.asKind === 'oidc-tenant' ? `${origin}/tenant1` : origin);
  const resource = () => `${origin}${mcpPath}`;
  const prmPath = cfg.prmLocation === 'root' ? '/.well-known/oauth-protected-resource' : `/.well-known/oauth-protected-resource${mcpPath}`;

  const mint = ({ aud = cfg.audience || resource(), exp = 900, iss = issuer() } = {}) => {
    const now = Math.floor(Date.now() / 1000);
    const data = `${b64(JSON.stringify({ alg: 'RS256', typ: 'at+jwt', kid: 'mock-1' }))}.${b64(JSON.stringify({ iss, sub: 'user-1', aud, iat: now, exp: now + exp, scope: 'tools:read' }))}`;
    return `${data}.${createSign('RSA-SHA256').update(data).sign(privateKey).toString('base64url')}`;
  };

  const challenge = (extra = '') => {
    if (cfg.challenge === 'none') return null;
    if (cfg.challenge === 'bare') return `Bearer${extra ? ` ${extra.replace(/^, /, '')}` : ''}`;
    const parts = [];
    if (cfg.headerPrm) parts.push(`resource_metadata="${cfg.brokenHeaderPrm ? `${origin}/nope` : origin + prmPath}"`);
    parts.push(`scope="tools:read${cfg.offline ? ' offline_access' : ''}"`);
    return `Bearer ${parts.join(', ')}${extra}`;
  };

  const deny = (res, invalid) => {
    const status = invalid ? cfg.rejectWith : 401;
    const h = { 'content-type': 'application/json' };
    const extra = (invalid && cfg.invalidTokenError) ? `, error="${cfg.rejectError}"` : (!invalid && cfg.errorOnNoToken ? ', error="invalid_token"' : '');
    const c = challenge(extra);
    if (c) h['www-authenticate'] = c;
    res.writeHead(status, h).end(JSON.stringify({ error: 'unauthorized' }));
  };

  function validate(token) {
    const parts = token.split('.');
    if (parts.length !== 3) return false;
    let header; let payload;
    try {
      header = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
      payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
    } catch (e) {
      if (cfg.crashOnMalformed) throw e;
      return false;
    }
    const data = `${parts[0]}.${parts[1]}`;
    const sig = Buffer.from(parts[2], 'base64url');
    let sigOk = false;
    if (cfg.validation === 'decode-only') sigOk = true;
    else if (header.alg === 'none') sigOk = cfg.validation === 'accept-none';
    else if (header.alg === 'HS256' && cfg.validation === 'alg-confusion') {
      const pem = publicKey.export({ type: 'spki', format: 'pem' });
      sigOk = createHmac('sha256', pem).update(data).digest().equals(sig);
    } else if (header.alg === 'RS256') {
      const key = cfg.validation === 'trust-jwk' && header.jwk ? createPublicKey({ key: header.jwk, format: 'jwk' }) : publicKey;
      sigOk = createVerify('RSA-SHA256').update(data).verify(key, sig);
    }
    if (!sigOk) return false;
    const now = Math.floor(Date.now() / 1000);
    if (cfg.validation !== 'no-exp' && !(payload.exp > now)) return false;
    if (cfg.validation !== 'decode-only' && payload.iss !== issuer()) return false;
    if (!['no-aud', 'decode-only'].includes(cfg.validation) && ![].concat(payload.aud).includes(cfg.audience || resource())) return false;
    return true;
  }

  function asMetadata() {
    const base = cfg.httpEndpoints ? 'http://auth.example.com' : issuer();
    const md = {
      issuer: cfg.issuerMismatch ? `${issuer()}/` : issuer(),
      authorization_endpoint: `${base}/authorize`,
      token_endpoint: `${base}/oauth/token`,
      jwks_uri: `${issuer()}/jwks`,
      response_types_supported: cfg.implicit ? ['code', 'token'] : ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
    };
    if (cfg.pkce) md.code_challenge_methods_supported = ['S256'];
    if (cfg.cimd) md.client_id_metadata_document_supported = true;
    if (cfg.dcr) md.registration_endpoint = `${base}/register`;
    if (cfg.iss) md.authorization_response_iss_parameter_supported = true;
    if (cfg.asKind === 'oidc-tenant') {
      md.subject_types_supported = ['public'];
      md.id_token_signing_alg_values_supported = ['RS256'];
    }
    return md;
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, origin);
    const json = (status, body, ct = 'application/json') => res.writeHead(status, { 'content-type': ct }).end(JSON.stringify(body));
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      try {
        if (cfg.gatewayKey && req.headers['x-gateway-key'] !== cfg.gatewayKey) return json(403, { message: 'Missing gateway key' });
        if (url.pathname === mcpPath && req.method === 'POST') {
          if (cfg.open) return json(200, { jsonrpc: '2.0', id: 1, result: { tools: [] } });
          if (cfg.redirect) return res.writeHead(302, { location: `${origin}/login` }).end();
          let token = null;
          const auth = req.headers.authorization || '';
          if (/^Bearer /i.test(auth)) token = auth.slice(7).trim();
          if (!token && cfg.acceptQuery) token = url.searchParams.get('access_token');
          if (!token) {
            if (cfg.forbidden) return json(403, { error: 'forbidden' });
            return deny(res, false);
          }
          if (!validate(token)) return deny(res, true);
          if (cfg.protocol === 'legacy') {
            let method = null;
            try { method = JSON.parse(body).method; } catch { /* ignore */ }
            if (method !== 'initialize') return json(400, { jsonrpc: '2.0', id: 1, error: { code: -32600, message: 'Bad Request: Server not initialized' } });
          }
          if (cfg.sse) {
            res.writeHead(200, { 'content-type': 'text/event-stream' });
            res.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: 1, result: { tools: [] } })}\n\n`);
            return undefined; // never end the stream
          }
          return json(200, { jsonrpc: '2.0', id: 1, result: { tools: [] } });
        }
        if (url.pathname === prmPath && cfg.prmLocation !== 'none') {
          const prm = {
            authorization_servers: [issuer()],
            bearer_methods_supported: cfg.queryMethod ? ['header', 'query'] : ['header'],
          };
          const r = { exact: resource(), wrong: 'https://some-other-api.example.com', slash: `${resource()}/`, origin }[cfg.resource];
          if (r) prm.resource = r;
          if (cfg.scopes) prm.scopes_supported = cfg.offline ? ['tools:read', 'offline_access'] : ['tools:read'];
          return json(200, prm, cfg.prmContentType);
        }
        const oauthPath = cfg.asKind === 'oidc-tenant' ? null : '/.well-known/oauth-authorization-server';
        const oidcPath = cfg.asKind === 'oidc-tenant' ? '/tenant1/.well-known/openid-configuration' : null;
        if (url.pathname === oauthPath || url.pathname === oidcPath) return json(200, asMetadata());
        if (url.pathname.endsWith('/jwks')) return json(200, { keys: [jwk] });
        return json(404, { error: 'not_found' });
      } catch {
        res.writeHead(500).end('internal error');
      }
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      origin = `http://127.0.0.1:${server.address().port}`;
      resolve({
        url: resource(),
        origin,
        mint,
        foreign: () => mint({ aud: 'https://billing-api.example.com' }),
        close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }),
        cfg,
      });
    });
  });
}

// Named broken servers, each with one specific flaw.
export const PROFILES = {
  'reference': {},
  'open-door': { open: true },
  'login-redirect': { redirect: true },
  'no-metadata': { challenge: 'bare', prmLocation: 'none' },
  'wellknown-only': { headerPrm: false, prmLocation: 'root' },
  'broken-header-url': { brokenHeaderPrm: true },
  'wrong-resource': { resource: 'wrong' },
  'no-pkce': { pkce: false },
  'issuer-mismatch': { issuerMismatch: true },
  'dcr-only': { cimd: false },
  'accepts-alg-none': { validation: 'accept-none' },
  'decode-only': { validation: 'decode-only' },
  'trusts-header-jwk': { validation: 'trust-jwk' },
  'ignores-audience': { validation: 'no-aud' },
  'alg-confusion': { validation: 'alg-confusion' },
  'query-tokens': { acceptQuery: true, queryMethod: true },
  'oidc-tenant': { asKind: 'oidc-tenant' },
  'crashy': { crashOnMalformed: true },
  'legacy-oauth': { implicit: true, iss: false, httpEndpoints: true, offline: true },
  // Edge cases that tripped up earlier versions of Doorman
  'rejects-with-400': { rejectWith: 400, rejectError: 'invalid_request' },
  'decode-only-sse': { validation: 'decode-only', sse: true },
  'old-protocol-none': { protocol: 'legacy', validation: 'accept-none' },
  'api-identifier-aud': { audience: 'https://api.example.com', validation: 'accept-none' },
  'needs-gateway-key': { gatewayKey: 'letmein' },
  'origin-resource-root': { headerPrm: false, prmLocation: 'root', resource: 'origin' },
  'prefix-resource-header': { resource: 'origin' },
  'error-on-no-token': { errorOnNoToken: true },
};

// Scan options a profile needs to be scanned the way a real user would, like a gateway header.
export const SCAN_OPTIONS = {
  'needs-gateway-key': { headers: { 'x-gateway-key': 'letmein' } },
};
