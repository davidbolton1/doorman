// A throwaway authorization server for lab mode. It signs real tokens with a real key, so Doorman can
// hand your server tokens that are perfect except for one thing. Binds to localhost, keeps its key in
// memory and disappears when the scan ends.
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { ALGS, b64url, makeKeyPair, signData, verifyData } from './jwt.js';

const KID = 'doorman-lab-1';
export const FOREIGN_AUDIENCE = 'https://some-other-api.doorman.invalid';
const FOREIGN_ISSUER = 'https://some-other-issuer.doorman.invalid';
const now = () => Math.floor(Date.now() / 1000);

export async function startIssuer({ host = '127.0.0.1', port = 0, publicUrl = null, alg = 'RS256' } = {}) {
  if (!ALGS.includes(alg)) throw new Error(`--alg must be one of ${ALGS.join(', ')}, got "${alg}"`);
  const good = makeKeyPair(alg);
  const evil = makeKeyPair(alg);
  const jwkOf = (pair, kid) => ({ ...pair.publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg });
  const hits = { metadata: 0, jwks: 0, introspect: 0, attackerKeys: 0 };
  let issuer = '';

  const metadata = () => ({
    issuer,
    authorization_endpoint: `${issuer}/authorize`,
    token_endpoint: `${issuer}/token`,
    jwks_uri: `${issuer}/jwks`,
    introspection_endpoint: `${issuer}/introspect`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
    subject_types_supported: ['public'],
    id_token_signing_alg_values_supported: [alg],
  });

  function sign(payload, { key = good.privateKey, header = {} } = {}) {
    const data = `${b64url(JSON.stringify({ alg, typ: 'at+jwt', kid: KID, ...header }))}.${b64url(JSON.stringify(payload))}`;
    return `${data}.${signData(alg, data, key)}`;
  }

  const claims = ({ audience, scope }, over = {}) => {
    const out = {
      iss: issuer, sub: 'doorman-lab-user', client_id: 'doorman-lab', aud: audience,
      iat: now() - 30, exp: now() + 900, jti: b64url(randomBytes(12)), ...(scope ? { scope } : {}), ...over,
    };
    for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
    return out;
  };

  // Every token here is honest about everything except the flaw it's named for.
  const mint = {
    valid: (o) => sign(claims(o)),
    foreign: (o) => sign(claims({ ...o, audience: FOREIGN_AUDIENCE })),
    noScope: (o) => sign(claims({ ...o, scope: '' })),
    noAudience: (o) => sign(claims(o, { aud: undefined })),
    expired: (o) => sign(claims(o, { iat: now() - 7200, exp: now() - 3600 })),
    notYetValid: (o) => sign(claims(o, { nbf: now() + 3600, exp: now() + 7200 })),
    wrongIssuer: (o) => sign(claims(o, { iss: FOREIGN_ISSUER })),
    tampered: (o) => {
      const [h, , s] = sign(claims(o)).split('.');
      return `${h}.${b64url(JSON.stringify(claims(o, { sub: 'someone-else' })))}.${s}`;
    },
    unknownKey: (o) => sign(claims(o), { key: evil.privateKey }),
    attackerJku: (o) => sign(claims(o), { key: evil.privateKey, header: { kid: 'doorman-attacker', jku: `${issuer}/attacker/jwks` } }),
  };

  // What a correct authorization server would say about a token. Audience is reported, not judged,
  // because checking it is the resource server's job.
  function introspect(token) {
    try {
      const [h, p, s] = token.split('.');
      const header = JSON.parse(Buffer.from(h, 'base64url'));
      const body = JSON.parse(Buffer.from(p, 'base64url'));
      const ok = header.alg === alg && header.kid === KID
        && verifyData(alg, `${h}.${p}`, good.publicKey, s)
        && body.iss === issuer && body.exp > now() && !(body.nbf > now());
      return ok ? { active: true, token_type: 'Bearer', ...body } : { active: false };
    } catch { return { active: false }; }
  }

  const server = http.createServer((req, res) => {
    const path = req.url.split('?')[0].replace(/\/{2,}/g, '/').replace(/(.)\/$/, '$1');
    const json = (status, body) => res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body));
    let body = '';
    req.on('data', (c) => { if (body.length < 65536) body += c; });
    req.on('end', () => {
      if (path === '/.well-known/oauth-authorization-server' || path === '/.well-known/openid-configuration') { hits.metadata++; return json(200, metadata()); }
      if (path === '/jwks') { hits.jwks++; return json(200, { keys: [jwkOf(good, KID)] }); }
      if (path === '/attacker/jwks') { hits.attackerKeys++; return json(200, { keys: [jwkOf(evil, 'doorman-attacker')] }); }
      if (path === '/introspect' && req.method === 'POST') { hits.introspect++; return json(200, introspect(new URLSearchParams(body).get('token') || '')); }
      if (path === '/authorize' || path === '/token') return json(400, { error: 'unsupported_grant_type', error_description: "Doorman's lab issuer only hands tokens to Doorman." });
      return json(404, { error: 'not_found' });
    });
  });

  await new Promise((resolve, reject) => {
    server.once('error', (e) => reject(new Error(e.code === 'EADDRINUSE' ? `Port ${port} is already in use, pick another --issuer-port.` : e.message)));
    server.listen(port, host, resolve);
  });
  issuer = (publicUrl || `http://127.0.0.1:${server.address().port}`).replace(/\/$/, '');

  return {
    issuer, alg, hits, mint, port: server.address().port,
    publicJwk: jwkOf(good, KID),
    metadata: metadata(),
    close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }),
  };
}
