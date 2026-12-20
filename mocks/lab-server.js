// A small MCP server that trusts whatever issuer it's given, with one optional flaw.
// Used to prove lab mode catches each flaw and nothing else.
//   PORT=4000 FLAW=no-exp node mocks/lab-server.js   (Doorman sets the DOORMAN_ variables)
import http from 'node:http';
import { createPublicKey, createVerify } from 'node:crypto';

const { PORT, FLAW = 'none', DOORMAN_ISSUER: ISSUER, DOORMAN_JWKS_URI: JWKS, DOORMAN_INTROSPECTION_URL: INTROSPECT, DOORMAN_AUDIENCE: AUD } = process.env;
if (FLAW === 'dies') { console.error('Error: DATABASE_URL is not set'); process.exit(3); }

const origin = `http://127.0.0.1:${PORT}`;
const prmUrl = `${origin}/.well-known/oauth-protected-resource/mcp`;
const getKeys = async (url) => (await (await fetch(url)).json()).keys;
const decode = (x) => JSON.parse(Buffer.from(x, 'base64url').toString());
const verifies = (key, data, sig) => createVerify('RSA-SHA256').update(data).verify(createPublicKey({ key, format: 'jwk' }), Buffer.from(sig, 'base64url'));

async function check(token) {
  if (FLAW === 'rejects-everything') { await getKeys(JWKS); return 401; }
  if (FLAW === 'wrong-config') return 401;
  if (FLAW === 'introspection' || FLAW === 'introspection-no-aud') {
    const r = await (await fetch(INTROSPECT, { method: 'POST', body: new URLSearchParams({ token }) })).json();
    return r.active && (FLAW === 'introspection-no-aud' || r.aud === AUD) ? 200 : 401;
  }
  try {
    const [h, p, s] = token.split('.');
    const header = decode(h);
    const claims = decode(p);
    if (header.alg !== 'RS256') return 401;
    let keys = await getKeys(JWKS);
    if (header.jku && FLAW === 'fetches-jku') await getKeys(header.jku);
    if (header.jku && FLAW === 'trusts-jku') keys = [...keys, ...await getKeys(header.jku)];
    const key = keys.find((k) => k.kid === header.kid);
    if (!key) return 401;
    if (FLAW !== 'trusts-kid' && !verifies(key, `${h}.${p}`, s)) return 401;
    const now = Date.now() / 1000;
    if (FLAW !== 'no-exp' && !(claims.exp > now)) return 401;
    if (FLAW !== 'no-nbf' && claims.nbf > now) return 401;
    if (FLAW !== 'no-iss' && claims.iss !== ISSUER) return 401;
    if (claims.aud ? claims.aud !== AUD : FLAW !== 'optional-aud') return 401;
    if (FLAW === 'needs-scope' && !(claims.scope || '').split(' ').includes('admin')) return 403;
    if (FLAW === 'errors') return 500;
    return 200;
  } catch { return 401; }
}

http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, origin);
  const json = (status, body, headers = {}) => res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));
  if (req.url.startsWith('/.well-known/oauth-protected-resource')) return json(200, { resource: AUD, authorization_servers: [FLAW === 'slash-issuer' ? `${ISSUER}/` : ISSUER], scopes_supported: ['tools:read'] });
  if (pathname !== '/mcp') return json(404, {});
  const token = /^Bearer (.+)$/i.exec(req.headers.authorization || '')?.[1];
  const status = token ? await check(token) : 401;
  if (status === 200) return json(200, { jsonrpc: '2.0', id: 1, result: { tools: [] } });
  const error = status === 403 ? 'insufficient_scope' : 'invalid_token';
  return json(status, { error }, status === 500 ? {} : { 'www-authenticate': `Bearer resource_metadata="${prmUrl}", scope="tools:read"${token ? `, error="${error}"` : ''}` });
}).listen(Number(PORT), '127.0.0.1');
