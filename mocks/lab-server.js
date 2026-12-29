// A small MCP server that trusts whatever issuer it's given, with one optional flaw.
// Used to prove lab mode catches each flaw and nothing else.
//   PORT=4000 FLAW=no-exp node mocks/lab-server.js   (Doorman sets the DOORMAN_ variables)
import http from 'node:http';
import { createPublicKey } from 'node:crypto';
import { verifyData } from '../src/jwt.js';

const { PORT, FLAW = 'none', ALG = 'RS256', DOORMAN_ISSUER: ISSUER, DOORMAN_JWKS_URI: JWKS, DOORMAN_INTROSPECTION_URL: INTROSPECT, DOORMAN_AUDIENCE: AUD } = process.env;
if (FLAW === 'dies') { console.error('Error: DATABASE_URL is not set'); process.exit(3); }

const origin = `http://127.0.0.1:${PORT}`;
const prmUrl = `${origin}/.well-known/oauth-protected-resource/mcp`;
const getKeys = async (url) => (await (await fetch(url)).json()).keys;
const decode = (x) => JSON.parse(Buffer.from(x, 'base64url').toString());
const verifies = (key, data, sig) => verifyData(ALG, data, createPublicKey({ key, format: 'jwk' }), sig);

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
    if (header.alg !== ALG) return 401;
    let keys = await getKeys(JWKS);
    if (header.jku && FLAW === 'fetches-jku') await getKeys(header.jku);
    if (header.jku && FLAW === 'trusts-jku') keys = [...keys, ...await getKeys(header.jku)];
    const key = keys.find((k) => k.kid === header.kid);
    if (!key) return 401;
    if (FLAW !== 'trusts-kid' && !verifies(key, `${h}.${p}`, s)) return 401;
    const now = Date.now() / 1000;
    if (!['no-exp', 'public-list-no-exp'].includes(FLAW) && !(claims.exp > now)) return 401;
    if (FLAW !== 'no-nbf' && claims.nbf > now) return 401;
    if (FLAW !== 'no-iss' && claims.iss !== ISSUER) return 401;
    if (FLAW !== 'ignores-aud' && (claims.aud ? claims.aud !== AUD : FLAW !== 'optional-aud')) return 401;
    const hasScope = (claims.scope || '').split(' ').includes('tools:read');
    if (['checks-scope', 'vague-403'].includes(FLAW) && !hasScope) return 403;
    if (FLAW === 'scope-gets-401' && !hasScope) return 401;
    if (['needs-scope', 'asks-for-scope'].includes(FLAW) && !(claims.scope || '').split(' ').includes('admin')) return 403;
    if (FLAW === 'scope-only-in-challenge' && !(claims.scope || '').split(' ').includes('mcp:use')) return 403;
    if (FLAW === 'errors') return 500;
    return 200;
  } catch { return 401; }
}

http.createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  const { pathname } = new URL(req.url, origin);
  const json = (status, body, headers = {}) => res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));
  if (FLAW === 'link-only-in-challenge' ? pathname === '/metadata' : req.url.startsWith('/.well-known/oauth-protected-resource')) return json(200, { resource: AUD, authorization_servers: [FLAW === 'slash-issuer' ? `${ISSUER}/` : ISSUER], scopes_supported: ['tools:read'] });
  if (pathname !== '/mcp') return json(404, {});
  if (req.method === 'GET') {
    if (FLAW !== 'open-get') return json(405, {});
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    return res.write('data: {"jsonrpc":"2.0","method":"notifications/tools/list_changed"}\n\n');
  }
  const isCall = body.includes('"tools/call"');
  if ((FLAW === 'open-call' && isCall) || (FLAW.startsWith('public-list') && !isCall)) return json(200, { jsonrpc: '2.0', id: 1, result: { tools: [] } });
  const token = /^Bearer (.+)$/i.exec(req.headers.authorization || '')?.[1];
  const status = token ? await check(token) : 401;
  if (FLAW === 'hangs-up' && token && status !== 200) return req.socket.destroy();
  if (status === 200) return json(200, { jsonrpc: '2.0', id: 1, result: { tools: [] } });
  const error = status === 403 ? 'insufficient_scope' : 'invalid_token';
  return json(status, { error }, status === 500 || (status === 403 && ['vague-403', 'scope-only-in-challenge'].includes(FLAW)) ? {} : { 'www-authenticate': `Bearer ${token && status === 401 && ['no-link-on-reject', 'link-only-in-challenge'].includes(FLAW) ? '' : `resource_metadata="${FLAW === 'link-only-in-challenge' ? `${origin}/metadata` : prmUrl}", `}scope="${FLAW === 'scope-only-in-challenge' ? 'mcp:use' : token && FLAW === 'asks-for-scope' ? 'admin' : 'tools:read'}"${token ? `, error="${error}"` : ''}` });
}).listen(Number(PORT), '127.0.0.1');
