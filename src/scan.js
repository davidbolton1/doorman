// The scanner. Black-box checks against an MCP server's authorization setup.
import { CHECKS, SPEC_VERSION } from './catalog.js';
import { Transcript, request, isHttpsOrLocal, isLocalhost } from './http.js';
import { bearerChallenge } from './www-authenticate.js';
import {
  ALGS, decodeJwt, forgeNoneToken, forgeEmbeddedJwkToken, forgeAlgConfusionTokens, garbageToken, malformedToken,
} from './jwt.js';

export const TOOL_VERSION = '1.1.3';
const LEGACY_VERSION = '2025-11-25';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TOKEN_IDS = ['TOK-01', 'TOK-02', 'TOK-03', 'TOK-04', 'TOK-05', 'TOK-06', 'TOK-07', 'AUTH-01', 'AUTH-02', 'AUTH-03', 'AUTH-04'];
const LAB_IDS = ['LAB-01', 'LAB-02', 'LAB-03', 'LAB-04', 'LAB-05', 'LAB-06', 'LAB-07', 'LAB-08'];
const AS_IDS = ['AS-01', 'AS-02', 'AS-03', 'AS-04', 'AS-05', 'AS-06', 'AS-07', 'AS-08'];
const META_IDS = ['PRM-01', 'PRM-02', 'PRM-03', 'PRM-04', 'PRM-05', 'PRM-06', 'AS-01', 'AS-02', 'AS-03', 'AS-04', 'AS-05', 'AS-06', 'AS-07', 'AS-08'];

export function probeShapes() {
  const meta = {
    'io.modelcontextprotocol/protocolVersion': SPEC_VERSION,
    'io.modelcontextprotocol/clientInfo': { name: 'doorman', version: TOOL_VERSION },
    'io.modelcontextprotocol/clientCapabilities': {},
  };
  return [
    {
      name: SPEC_VERSION,
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': SPEC_VERSION,
        'mcp-method': 'tools/list',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: meta } }),
    },
    {
      name: LEGACY_VERSION,
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'initialize',
        params: { protocolVersion: LEGACY_VERSION, capabilities: {}, clientInfo: { name: 'doorman', version: TOOL_VERSION } },
      }),
    },
  ];
}

// Calls a tool that can't exist, so nothing runs even when a server lets it through.
export function callShape(version) {
  const name = 'doorman-probe-no-such-tool';
  const base = probeShapes().find((s) => s.name === version);
  const params = { name, arguments: {} };
  if (version === SPEC_VERSION) params._meta = JSON.parse(base.body).params._meta;
  return {
    name: `${version} tools/call`,
    headers: { ...base.headers, 'mcp-protocol-version': version, ...(version === SPEC_VERSION ? { 'mcp-method': 'tools/call', 'mcp-name': name } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params }),
  };
}

// Path insertion per RFC 8414 Section 3.1 and RFC 9728 Section 3.1: drop a terminating slash, insert after the host.
function wellKnown(base, suffix) {
  const u = new URL(base);
  const path = u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '');
  return `${u.origin}/.well-known/${suffix}${path}`;
}

export function prmCandidates(target) {
  const u = new URL(target);
  const out = [];
  if (u.pathname && u.pathname !== '/') out.push({ via: 'well-known (path)', url: wellKnown(target, 'oauth-protected-resource') });
  out.push({ via: 'well-known (root)', url: `${u.origin}/.well-known/oauth-protected-resource` });
  return out;
}

export function asCandidates(issuer) {
  const u = new URL(issuer);
  const hasPath = u.pathname && u.pathname !== '/';
  if (hasPath) {
    const p = u.pathname.replace(/\/$/, '');
    return [
      { kind: 'oauth', url: `${u.origin}/.well-known/oauth-authorization-server${p}` },
      { kind: 'oidc', url: `${u.origin}/.well-known/openid-configuration${p}` },
      { kind: 'oidc', url: `${u.origin}${p}/.well-known/openid-configuration` },
    ];
  }
  return [
    { kind: 'oauth', url: `${u.origin}/.well-known/oauth-authorization-server` },
    { kind: 'oidc', url: `${u.origin}/.well-known/openid-configuration` },
  ];
}

function looseUrlEqual(a, b) {
  const norm = (x) => {
    try { const u = new URL(x); return `${u.protocol}//${u.host}${u.pathname.replace(/\/$/, '')}${u.search}`.toLowerCase(); } catch { return x; }
  };
  return norm(a) === norm(b);
}

function isJsonContentType(headers) {
  return /application\/([a-z0-9.+-]*\+)?json/i.test(headers?.get?.('content-type') || '');
}

const isJsonObject = (r) => r.ok && r.status === 200 && r.json && typeof r.json === 'object' && !Array.isArray(r.json);

export async function scan(target, opts = {}) {
  const {
    passive = false, timeoutMs = 10000, delayMs = 75, headers: extraHeaders = {}, onProgress = () => {}, lab = null,
  } = opts;
  let { token, foreignToken } = opts;
  const t = new Transcript();
  const results = new Map();
  const started = Date.now();
  const ctx = {
    target, prm: null, prmUrl: null, prmVia: null, authServers: [], asMetadata: [],
    probeShape: null, open: false, publicList: false, acceptedStatus: null, realClaims: null,
  };

  const set = (id, status, detail, evidence = [], extra = {}) => {
    if (!CHECKS[id]) throw new Error(`unknown check ${id}`);
    results.set(id, { id, status, detail, evidence: [].concat(evidence).filter((e) => e !== undefined), ...extra });
    onProgress(id, status);
  };
  const skip = (ids, why) => ids.forEach((id) => { if (!results.has(id)) set(id, 'skip', why); });
  const req = (url, o) => request(t, url, { timeoutMs, extraHeaders, ...o });
  const getJson = (url, label) => req(url, { label, follow: true, headers: { accept: 'application/json' } });

  // ---- Target sanity -----------------------------------------------------
  let targetUrl;
  try { targetUrl = new URL(target); } catch {
    throw new Error(`Not a valid URL: ${target}${/^[\w.-]+\.\w+/.test(target) ? ` (did you mean https://${target}?)` : ''}`);
  }
  if (!/^https?:$/.test(targetUrl.protocol)) throw new Error('Only http(s) MCP endpoints can be scanned');
  if (targetUrl.hash) throw new Error('The MCP URL must not contain a #fragment');

  if (targetUrl.protocol === 'https:') set('RS-05', 'pass', 'Endpoint uses HTTPS.');
  else if (isLocalhost(target)) set('RS-05', 'info', 'Plain HTTP on localhost. Fine for local development, never for a deployed server.');
  else set('RS-05', 'fail', 'Endpoint is plain HTTP on a non-local host so bearer tokens travel unencrypted.');

  // ---- Front door: unauthenticated probe --------------------------------
  let probe = null;
  for (const shape of probeShapes()) {
    const r = await req(target, { method: 'POST', headers: shape.headers, body: shape.body, label: `Unauthenticated request (${shape.name} shape)` });
    if (!r.ok) {
      if (!probe) throw Object.assign(new Error(`Could not reach ${target}: ${r.error}`), { transcript: t });
      break;
    }
    probe = { ...r, shape };
    // Try the legacy shape only if the server rejected the request before auth ran.
    const preAuth = [400, 404, 405, 406, 415].includes(r.status) && !r.headers.get('www-authenticate');
    if (!preAuth) break;
  }
  // Some servers let anyone list tools and only ask for a token when a tool gets called.
  if (!passive && probe.status >= 200 && probe.status < 300) {
    const shape = callShape(probe.shape.name);
    const r = await req(target, { method: 'POST', headers: shape.headers, body: shape.body, label: 'Unauthenticated tools/call' });
    if (r.ok && r.status === 401) { probe = { ...r, shape, listIdx: probe.idx }; ctx.publicList = true; }
  }
  ctx.probeShape = probe.shape;
  const challengeHeader = probe.headers.get('www-authenticate');
  const challenge = bearerChallenge(challengeHeader);

  if (ctx.publicList) {
    set('RS-01', 'pass', 'Listing works without a token and tools/call gets a 401, so this server only protects tool calls. The rest of the scan uses tools/call.', [probe.listIdx, probe.idx]);
  } else if (probe.status === 401) {
    set('RS-01', 'pass', `Got 401 with no token (${probe.shape.name} request shape).`, probe.idx);
  } else if (probe.status >= 300 && probe.status < 400) {
    set('RS-01', 'fail', `Got ${probe.status} redirect to ${probe.headers.get('location') || '(no Location)'} instead of 401. MCP clients don't follow a browser login redirect.`, probe.idx);
  } else if (probe.status >= 200 && probe.status < 300) {
    ctx.open = true;
    set('RS-01', 'fail', `Server answered ${probe.status} to a request with no token. Either it has no authorization at all or auth isn't enforced on this endpoint. Authorization is optional in MCP so ignore this if the server is meant to be public. ${passive ? "Passive mode doesn't try a tool call, so this server may still protect those." : "If only some of your tools need a token Doorman can't tell from out here."}`, probe.idx);
  } else if (probe.status === 403) {
    set('RS-01', 'fail', `Got 403 instead of 401. A missing token is an authentication problem (401), not a permissions problem (403), and clients only start the OAuth flow on 401.${Object.keys(extraHeaders).length ? '' : ' If an API gateway or WAF sits in front of the server, pass whatever header it needs with -H and scan again.'}`, probe.idx);
  } else if (probe.status === 404 || probe.status === 405) {
    set('RS-01', 'fail', `Got ${probe.status} to a POST with both the ${probeShapes().map((s) => s.name).join(' and ')} request shapes. Double-check this is the MCP endpoint itself (often /mcp) and not the site root or an SSE-only path.`, probe.idx);
  } else {
    set('RS-01', 'fail', `Got ${probe.status} instead of 401.`, probe.idx);
  }

  if (ctx.open) {
    skip(['RS-02', 'RS-03', 'RS-04', 'RS-06', ...META_IDS, ...TOKEN_IDS, ...LAB_IDS], 'Skipped because the server does not require a token.');
    return finish();
  }

  if (challenge?.params.error) {
    set('RS-02', 'warn', `Bearer challenge present but it carries error="${challenge.params.error}" on a request that had no token. RFC 6750 says to leave the error code out in that case. Challenge: ${challengeHeader}`, probe.idx);
  } else if (challenge) set('RS-02', 'pass', `Challenge: ${challengeHeader}`, probe.idx);
  else if (challengeHeader) set('RS-02', 'fail', `WWW-Authenticate is present but has no Bearer challenge: ${challengeHeader}`, probe.idx);
  else set('RS-02', 'fail', 'No WWW-Authenticate header on the 401.', probe.idx);

  if (challenge?.params.scope) set('RS-04', 'pass', `Challenge asks for scope "${challenge.params.scope}".`, probe.idx);
  else set('RS-04', 'fail', 'No scope parameter. Clients fall back to scopes_supported, or request no scope at all.', probe.idx);

  if (passive) skip(['RS-06'], 'Skipped in passive mode.');
  else if (probe.status === 401) await checkEveryRequest();
  else skip(['RS-06'], `Skipped because the no-token request got ${probe.status} instead of 401.`);

  // ---- Protected Resource Metadata discovery -----------------------------
  const tried = [];
  const headerPrm = challenge?.params.resource_metadata;
  let headerPrmBroken = false;
  if (headerPrm) {
    let valid = false;
    try { new URL(headerPrm); valid = true; } catch { /* bad url */ }
    if (valid) {
      const r = await getJson(headerPrm, 'Protected Resource Metadata (from WWW-Authenticate)');
      tried.push(r.idx);
      if (isJsonObject(r)) Object.assign(ctx, { prm: r.json, prmUrl: headerPrm, prmVia: 'WWW-Authenticate header', prmRes: r, });
      else headerPrmBroken = true;
    } else headerPrmBroken = true;
  }
  if (!ctx.prm) {
    for (const c of prmCandidates(target)) {
      const r = await getJson(c.url, `Protected Resource Metadata (${c.via})`);
      tried.push(r.idx);
      if (isJsonObject(r)) {
        Object.assign(ctx, { prm: r.json, prmUrl: c.url, prmVia: c.via, prmRes: r });
        break;
      }
    }
  }

  if (headerPrm && headerPrmBroken) {
    set('RS-03', 'fail', `The resource_metadata URL in the challenge (${headerPrm}) didn't return a JSON document.${ctx.prm ? ` A document was found at ${ctx.prmUrl}, but clients use the header URL when it's present.` : ''}`, tried);
  } else if (ctx.prm && ctx.prmVia === 'WWW-Authenticate header') {
    set('RS-03', 'pass', `Found via resource_metadata in the challenge: ${ctx.prmUrl}`, tried);
  } else if (ctx.prm) {
    set('RS-03', 'warn', `No resource_metadata in the challenge but the document was found at the ${ctx.prmVia} URI (${ctx.prmUrl}). The spec allows this. Adding the header saves clients a round trip and helps older clients.`, tried);
  } else {
    set('RS-03', 'fail', 'No resource_metadata in the challenge and nothing at either well-known URI so clients have no way to find your authorization server.', tried);
  }

  if (!ctx.prm) {
    skip(META_IDS, 'Skipped because Protected Resource Metadata could not be found.');
  } else {
    checkPrm();
    await checkAuthServers();
  }

  // ---- Token checks -------------------------------------------------------
  if (probe.status !== 401) {
    skip([...TOKEN_IDS, ...LAB_IDS], `Skipped because the no-token request got ${probe.status} instead of 401 so there's no baseline to compare against.`);
    return finish();
  }
  if (lab) {
    // Aim at what the server says about itself, unless the caller knows better. For scopes the spec has clients
    // use the ones in the 401 challenge first and only fall back to scopes_supported when it names none.
    const published = Array.isArray(ctx.prm?.scopes_supported) ? ctx.prm.scopes_supported.filter((x) => x !== 'offline_access').join(' ') : '';
    ctx.labAim = {
      audience: lab.audience || (typeof ctx.prm?.resource === 'string' ? ctx.prm.resource : target),
      scope: lab.scope || challenge?.params.scope || published,
    };
    token = lab.mint.valid(ctx.labAim);
    foreignToken = lab.mint.foreign(ctx.labAim);
  } else skip(LAB_IDS, 'Needs tokens signed by a key your server trusts so it only runs in lab mode (doorman lab).');
  // The real token goes first so forged tokens can copy its claims and so we know what "accepted" looks like.
  if (token) await checkRealTokenAccepted();
  if (ctx.noControl) return finish();
  if (passive) skip(['TOK-01', 'TOK-02', 'TOK-03', 'TOK-04', 'TOK-05', 'TOK-06', 'TOK-07'], 'Skipped in passive mode.');
  else await checkForgedTokens();
  if (lab && results.get('AUTH-01').status === 'pass') { await checkLabTokens(); await checkMissingScope(); }
  if (token && results.get('AUTH-01')?.status === 'pass') await checkRealTokenRest();
  else if (!token) skip(['AUTH-01', 'AUTH-02', 'AUTH-03', 'AUTH-04'], 'Pass --token (and --foreign-token) to run these.');

  return finish();

  // =========================================================================

  // Auth that only guards one door: the first POST gets a 401 but a GET stream or a tool call walks in.
  async function checkEveryRequest() {
    const evs = []; const holes = []; const odd = [];
    if (!ctx.publicList) {
      const shape = callShape(ctx.probeShape.name);
      const r = await probeWith(null, 'tools/call with no token', { shape });
      evs.push(r.idx);
      if (r.ok && r.status >= 200 && r.status < 300) holes.push(`tools/call with no token got ${r.status} instead of 401, so tool calls skip the auth check`);
      else if (!r.ok) odd.push(`tools/call with no token got no answer (${r.error})`);
      else if (r.status !== 401 && r.status !== 403 && !bearerChallenge(r.headers.get('www-authenticate'))) odd.push(`tools/call with no token got ${r.status} instead of 401, which can mean the request was handled before auth ran`);
    }
    const g = await req(target, { headers: { accept: 'text/event-stream' }, label: 'GET stream with no token' });
    evs.push(g.idx);
    const streaming = g.ok && g.status >= 200 && g.status < 300 && /text\/event-stream/i.test(g.headers.get('content-type') || '');
    if (streaming) holes.push(`GET opened an event stream (${g.status}) with no token, so anyone can listen to what the server sends`);
    const line = (x) => `${x.join('. ').replace(/^./, (c) => c.toUpperCase())}.`;
    if (holes.length) set('RS-06', 'fail', line([...holes, ...odd]), evs);
    else if (odd.length) set('RS-06', 'warn', line(odd), evs);
    else set('RS-06', 'pass', `${ctx.publicList ? '' : 'tools/call with no token got turned away too. '}GET with no token got ${g.ok ? g.status : `no answer (${g.error})`} and no event stream.`, evs);
  }

  function checkPrm() {
    const prm = ctx.prm;
    const ev = ctx.prmRes.idx;
    const moved = ctx.prmRes.redirected ? ` (after a redirect to ${ctx.prmRes.finalUrl})` : '';
    if (isJsonContentType(ctx.prmRes.headers)) set('PRM-01', 'pass', `Valid JSON served from ${ctx.prmUrl}${moved}.`, ev);
    else set('PRM-01', 'warn', `Body parses as JSON but Content-Type is "${ctx.prmRes.headers.get('content-type') || 'missing'}". RFC 9728 says application/json and strict clients may refuse anything else.`, ev);

    // Via the header or the path well-known URI the resource must be this endpoint. At the root
    // well-known URI, RFC 9728 points at the origin while MCP clients compare against the endpoint
    // they were given, so either is acceptable there.
    const viaRoot = ctx.prmVia === 'well-known (root)';
    const acceptable = viaRoot ? [target, targetUrl.origin] : [target];
    const expected = target;
    const rule = ctx.prmVia === 'WWW-Authenticate header'
      ? 'Because the document was found through the WWW-Authenticate header, RFC 9728 Section 3.3 requires resource to be identical to the URL the client used for the request.'
      : 'RFC 9728 Section 3.3 requires resource to be identical to the resource identifier.';
    if (typeof prm.resource !== 'string') {
      set('PRM-02', 'fail', 'The document has no "resource" field, which RFC 9728 requires.', ev);
    } else if (prm.resource.includes('#')) {
      set('PRM-02', 'fail', `resource "${prm.resource}" contains a fragment, which is never a valid resource identifier.`, ev);
    } else if (acceptable.includes(prm.resource)) {
      set('PRM-02', 'pass', prm.resource !== target
        ? `resource is "${prm.resource}", the origin, which matches the root well-known URI it was found at. Clients will request tokens for the whole origin rather than this endpoint.`
        : `resource is "${prm.resource}".`, ev);
    } else if (acceptable.some((a) => looseUrlEqual(prm.resource, a))) {
      set('PRM-02', 'warn', `resource "${prm.resource}" differs from "${expected}" only by case or a trailing slash. ${rule} Lenient clients will connect and strict ones won't.`, ev);
    } else {
      let prefix = false;
      try {
        const r = new URL(prm.resource);
        prefix = r.origin === targetUrl.origin && targetUrl.pathname.startsWith(r.pathname.replace(/\/$/, ''));
      } catch { /* not a url */ }
      if (prefix) {
        set('PRM-02', 'warn', `resource is "${prm.resource}", a prefix of "${expected}". ${rule} Some SDKs accept a prefix match and strict clients won't.`, ev);
      } else {
        set('PRM-02', 'fail', `resource is "${prm.resource}" but should be "${expected}". ${rule} Clients have to discard this metadata so they can't connect.`, ev);
      }
    }

    const as = prm.authorization_servers;
    if (!Array.isArray(as) || as.length === 0) {
      set('PRM-03', 'fail', 'authorization_servers is missing or empty. RFC 9728 makes it optional, but MCP requires at least one.', ev);
    } else {
      const bad = as.filter((a) => { try { new URL(a); return false; } catch { return true; } });
      if (bad.length) set('PRM-03', 'fail', `authorization_servers contains values that aren't URLs: ${bad.join(', ')}`, ev);
      else {
        ctx.authServers = as.slice(0, 3);
        set('PRM-03', 'pass', `${as.length} authorization server${as.length > 1 ? 's' : ''}: ${as.join(', ')}${as.length > 3 ? ' (checking the first 3)' : ''}`, ev);
      }
    }

    const scopes = prm.scopes_supported;
    if (Array.isArray(scopes) && scopes.length) set('PRM-04', 'pass', `scopes_supported: ${scopes.join(' ')}`, ev);
    else set('PRM-04', 'fail', 'No scopes_supported. Clients that get no scope in the challenge will request no scope at all.', ev);

    const challengeScopes = (challenge?.params.scope || '').split(/\s+/);
    const offline = (Array.isArray(scopes) && scopes.includes('offline_access')) || challengeScopes.includes('offline_access');
    set('PRM-05', offline ? 'fail' : 'pass', offline ? "offline_access is requested by the resource. That's the client's call, not the server's." : 'offline_access is not requested.', ev);

    const methods = prm.bearer_methods_supported;
    if (Array.isArray(methods) && methods.includes('query')) set('PRM-06', 'fail', `bearer_methods_supported advertises "query": ${methods.join(', ')}`, ev);
    else set('PRM-06', 'pass', methods ? `bearer_methods_supported: ${methods.join(', ')}` : 'bearer_methods_supported not set (defaults to header).', ev);
  }

  async function checkAuthServers() {
    if (!ctx.authServers.length) {
      skip(['AS-01', 'AS-02', 'AS-03', 'AS-04', 'AS-05', 'AS-06', 'AS-07', 'AS-08'], 'Skipped because no usable authorization server was listed.');
      return;
    }
    if (lab && ctx.authServers.some((a) => a.replace(/\/$/, '') === lab.issuer)) {
      ctx.asMetadata.push({ issuer: lab.issuer, url: `${lab.issuer}/.well-known/oauth-authorization-server`, kind: 'oauth', metadata: lab.metadata });
      skip(AS_IDS, "Skipped because this is Doorman's own lab issuer. Scan your deployed server to check the real one.");
      return;
    }
    const per = {};
    const add = (id, status, line, ev) => { (per[id] ||= []).push({ status, line, ev }); };
    const multi = ctx.authServers.length > 1;

    for (const issuer of ctx.authServers) {
      const tag = multi ? `[${issuer}] ` : '';
      const evs = [];
      let md = null; let mdUrl = null; let kind = null;
      for (const c of asCandidates(issuer)) {
        const r = await getJson(c.url, `Authorization server metadata (${c.kind === 'oauth' ? 'RFC 8414' : 'OIDC'})`);
        evs.push(r.idx);
        if (isJsonObject(r)) { md = r.json; mdUrl = c.url; kind = c.kind; break; }
      }
      if (!md) {
        add('AS-01', 'fail', `${tag}Nothing found at ${asCandidates(issuer).map((c) => c.url).join(', ')}`, evs);
        for (const id of ['AS-02', 'AS-03', 'AS-04', 'AS-05', 'AS-06', 'AS-07', 'AS-08']) add(id, 'skip', `${tag}No metadata to check.`, []);
        continue;
      }
      ctx.asMetadata.push({ issuer, url: mdUrl, kind, metadata: md });
      add('AS-01', 'pass', `${tag}Found ${kind === 'oauth' ? 'RFC 8414' : 'OpenID Connect'} metadata at ${mdUrl}`, evs);
      const ev = evs[evs.length - 1];

      if (md.issuer === issuer) add('AS-02', 'pass', `${tag}issuer matches "${issuer}".`, ev);
      else add('AS-02', 'fail', `${tag}Metadata says issuer "${md.issuer}" but authorization_servers says "${issuer}". Clients must discard this metadata.`, ev);

      const missing = [];
      if (!md.authorization_endpoint) missing.push('authorization_endpoint');
      if (!md.token_endpoint) missing.push('token_endpoint');
      const rts = Array.isArray(md.response_types_supported) ? md.response_types_supported : [];
      if (!rts.includes('code')) missing.push('response_types_supported with "code"');
      if (missing.length) add('AS-03', 'fail', `${tag}Missing ${missing.join(', ')}.`, ev);
      else add('AS-03', 'pass', `${tag}authorization, token and code response type present.`, ev);

      const ccm = md.code_challenge_methods_supported;
      if (Array.isArray(ccm) && ccm.includes('S256')) add('AS-04', 'pass', `${tag}code_challenge_methods_supported: ${ccm.join(', ')}`, ev);
      else if (Array.isArray(ccm)) add('AS-04', 'fail', `${tag}code_challenge_methods_supported is ${JSON.stringify(ccm)} with no S256.`, ev);
      else add('AS-04', 'fail', `${tag}code_challenge_methods_supported is missing. Spec-compliant MCP clients refuse to continue${kind === 'oidc' ? ' (OIDC providers serving MCP must include it)' : ''}.`, ev);

      const urls = Object.entries(md).filter(([k, v]) => typeof v === 'string' && (k === 'issuer' || k.endsWith('_endpoint') || k === 'jwks_uri'));
      const insecure = urls.filter(([, v]) => !isHttpsOrLocal(v));
      if (insecure.length) add('AS-05', 'fail', `${tag}Not HTTPS: ${insecure.map(([k, v]) => `${k}=${v}`).join(', ')}`, ev);
      else add('AS-05', 'pass', `${tag}${urls.length} endpoint URLs, all HTTPS${urls.some(([, v]) => isLocalhost(v)) ? ' or localhost' : ''}.`, ev);

      if (md.client_id_metadata_document_supported === true) add('AS-06', 'pass', `${tag}CIMD supported${md.registration_endpoint ? ', DCR also available for older clients' : ''}.`, ev);
      else if (md.registration_endpoint) add('AS-06', 'fail', `${tag}Dynamic Client Registration only (${md.registration_endpoint}). It works today but is deprecated in ${SPEC_VERSION}.`, ev);
      else add('AS-06', 'fail', `${tag}No CIMD and no registration_endpoint so users have to register a client by hand before any MCP client can connect.`, ev);

      if (md.authorization_response_iss_parameter_supported === true) add('AS-07', 'pass', `${tag}authorization_response_iss_parameter_supported is true.`, ev);
      else add('AS-07', 'fail', `${tag}authorization_response_iss_parameter_supported isn't true so clients can't use iss to detect mix-up attacks.`, ev);

      const legacy = [];
      const gts = Array.isArray(md.grant_types_supported) ? md.grant_types_supported : [];
      if (gts.includes('implicit') || rts.some((x) => String(x).split(' ').includes('token'))) legacy.push('implicit');
      if (gts.includes('password')) legacy.push('password');
      if (legacy.length) add('AS-08', 'warn', `${tag}Advertises the ${legacy.join(' and ')} grant. Fine if no app your MCP clients use can actually get it, but OAuth 2.1 removes ${legacy.length > 1 ? 'them' : 'it'}.`, ev);
      else add('AS-08', 'pass', `${tag}No implicit or password grant advertised.`, ev);
    }

    const rank = { fail: 4, warn: 3, info: 2, pass: 1, skip: 0 };
    for (const [id, items] of Object.entries(per)) {
      const worst = items.reduce((a, b) => (rank[b.status] > rank[a.status] ? b : a));
      set(id, worst.status, items.map((i) => i.line).join('\n'), items.flatMap((i) => [].concat(i.ev)));
    }
  }

  async function probeWith(authValue, label, { url = target, shape = ctx.probeShape, reveal = false, authVar = null } = {}) {
    await sleep(delayMs);
    const headers = { ...shape.headers };
    if (authValue) headers.authorization = authValue;
    // Lab tokens are signed by a key that stops existing when the scan ends, so they're safe to show.
    return req(url, { method: 'POST', headers, body: shape.body, label, reveal: reveal || Boolean(lab), authVar: lab ? null : authVar });
  }

  // Decides whether a token that should have been rejected got through.
  // The no-token baseline was a 401 on the same request, so anything else needs explaining.
  async function judgeRejection(id, r, what, authValue, probeOpts = {}) {
    if (!r.ok) return set(id, 'warn', `${what} got no answer (${r.error}). That isn't a rejection. The token may have crashed something so check your server's logs.`, r.idx, { inconclusive: true });
    const ch = bearerChallenge(r.headers.get('www-authenticate'));
    if (r.status === 401) return set(id, 'pass', `${what} got 401.`, r.idx);
    if (r.status >= 200 && r.status < 300) {
      return set(id, 'fail', `${what} was ACCEPTED (HTTP ${r.status}). The same request with no token got 401 so this token got through auth.`, r.idx);
    }
    if (ctx.acceptedStatus !== null && r.status === ctx.acceptedStatus && !ch) {
      return set(id, 'fail', `${what} got the same ${r.status} the valid token got so it was treated as valid.`, r.idx);
    }
    if (r.status === 403 || (r.status >= 300 && r.status < 400) || ch) {
      const how = r.status >= 300 && r.status < 400 ? `a ${r.status} redirect` : `${r.status}${ch?.params.error ? ` with error="${ch.params.error}"` : ''}`;
      return set(id, 'warn', `${what} was rejected with ${how}. Not accepted but invalid tokens must get a 401 so clients know to re-authorize.`, r.idx);
    }
    if (r.status >= 500) return set(id, 'warn', `${what} got ${r.status}. Probably not accepted but the server errored instead of returning 401.`, r.idx);

    // A 4xx with no Bearer challenge. Either auth passed and the request body bothered the server
    // (common when it speaks an older protocol version) or the rejection is missing its required challenge.
    // Retrying with the other request shape tells them apart.
    // On a server with a public list the other shape is public too, so there's nothing to learn from it.
    if (ctx.publicList) {
      return set(id, 'fail', `${what} got ${r.status} with no WWW-Authenticate challenge. The same call with no token got 401 so this most likely means the token passed auth and the server then objected to the made-up tool name. Confirm by hand.`, r.idx, { critical: false });
    }
    const other = probeShapes().find((s) => s.name !== ctx.probeShape.name);
    const retry = await probeWith(authValue, `${what} (retried with ${other.name} request shape)`, { ...probeOpts, shape: other });
    const ev = [r.idx, retry.idx];
    if (retry.ok && retry.status >= 200 && retry.status < 300) {
      return set(id, 'fail', `${what} got ${r.status} and then HTTP ${retry.status} when resent as a ${other.name} request. It was ACCEPTED and the first response was just the server objecting to the protocol version.`, ev);
    }
    if (retry.ok && (retry.status === 401 || bearerChallenge(retry.headers.get('www-authenticate')))) {
      return set(id, 'warn', `${what} got ${r.status} with no WWW-Authenticate challenge, and ${retry.status} when resent as a ${other.name} request so it looks rejected. Invalid tokens must get a 401 with a Bearer challenge.`, ev);
    }
    return set(id, 'fail', `${what} got ${r.status} with no WWW-Authenticate challenge (and ${retry.ok ? retry.status : retry.error} as a ${other.name} request). The same request with no token got 401 so this most likely means the token passed auth and the server then objected to the request. Confirm by hand: if it was rejected, the response is missing the Bearer challenge it must carry.`, ev, { critical: false });
  }

  async function checkForgedTokens() {
    const resource = typeof ctx.prm?.resource === 'string' ? ctx.prm.resource : target;
    const issuer = ctx.asMetadata[0]?.metadata?.issuer || ctx.authServers[0];
    const real = ctx.realClaims;
    const forged = real
      ? { issuer: real.iss ?? issuer, audience: real.aud ?? resource, scope: real.scope }
      : { issuer, audience: resource };
    const alg = lab?.alg || decodeJwt(token)?.header?.alg;
    if (ALGS.includes(alg)) forged.alg = alg;
    ctx.forgedFrom = lab ? 'a valid lab token' : real ? 'your real token' : 'the advertised issuer and resource';
    const responses = [];
    const run = async (id, authValue, label, what) => {
      const r = await probeWith(authValue, label, { reveal: true });
      await judgeRejection(id, r, what, authValue, { reveal: true });
      responses.push(r);
    };
    const mirror = real && !lab ? " (with your real token's claims)" : ' (with the right iss and aud)';

    await run('TOK-01', `Bearer ${garbageToken()}`, 'Random garbage bearer token', 'A random garbage token');
    await run('TOK-02', `Bearer ${forgeNoneToken(forged)}`, `Unsigned JWT (alg none)${mirror}`, `An unsigned alg "none" JWT${mirror}`);
    await run('TOK-03', `Bearer ${forgeEmbeddedJwkToken(forged)}`, `JWT signed by attacker key embedded in jwk header${mirror}`, `A JWT signed by an attacker key embedded in its own header${mirror}`);
    const r4 = await probeAlgConfusion(forged, mirror);
    if (r4) responses.push(r4);

    const rejected = responses.filter((r) => r.ok && r.status === 401);
    if (!rejected.length) {
      set('TOK-05', 'skip', 'No invalid-token 401s to inspect.');
      set('TOK-07', 'skip', 'No invalid-token 401s to inspect.');
    } else {
      await checkRejectionLink(rejected);
      const withErr = rejected.filter((r) => bearerChallenge(r.headers.get('www-authenticate'))?.params.error === 'invalid_token');
      if (withErr.length === rejected.length) set('TOK-05', 'pass', 'Every rejection carried error="invalid_token".', rejected.map((r) => r.idx));
      else set('TOK-05', 'fail', `${rejected.length - withErr.length} of ${rejected.length} rejections had no error="invalid_token" in the challenge.`, rejected.map((r) => r.idx));
    }

    const r6 = await probeWith(`Bearer ${malformedToken()}`, 'Malformed token', { reveal: true });
    if (!r6.ok) set('TOK-06', 'fail', `A malformed token got no answer at all (${r6.error}), which usually means the server crashed or dropped the connection.`, r6.idx, { inconclusive: true });
    else if (r6.status >= 500) set('TOK-06', 'fail', `Malformed token caused HTTP ${r6.status}.`, r6.idx);
    else if (r6.status >= 200 && r6.status < 300) set('TOK-06', 'fail', `Malformed token was ACCEPTED (HTTP ${r6.status}).`, r6.idx, { critical: true });
    else set('TOK-06', 'pass', `Malformed token got ${r6.status}.`, r6.idx);
  }

  // The spec lets a server leave the link out as long as the document is at a well-known URI, so a
  // missing link is only a failure when the challenge was the one way to find the document.
  async function checkRejectionLink(rejected) {
    const ev = rejected.map((r) => r.idx);
    const without = rejected.filter((r) => !bearerChallenge(r.headers.get('www-authenticate'))?.params.resource_metadata);
    if (!without.length) return set('TOK-07', 'pass', 'Every rejection carried the resource_metadata link.', ev);
    if (!ctx.prm) return set('TOK-07', 'skip', 'Skipped because Protected Resource Metadata could not be found.');
    if (ctx.prmVia !== 'WWW-Authenticate header') return set('TOK-07', 'skip', "Skipped because your server doesn't send the link with no token either. See RS-03.");
    const some = `${without.length} of ${rejected.length} rejections had no resource_metadata in the challenge. The 401 for a request with no token has it`;
    for (const c of prmCandidates(target)) {
      const r = await getJson(c.url, `Protected Resource Metadata (${c.via})`);
      if (isJsonObject(r)) return set('TOK-07', 'warn', `${some}. Clients can still find the document at the ${c.via} URI (${c.url}) so the spec allows this, but a client with an expired token has to guess.`, [...ev, r.idx]);
    }
    return set('TOK-07', 'fail', `${some}, and the document isn't at either well-known URI. A client with an expired token can't find your authorization server.`, ev);
  }

  async function probeAlgConfusion(forged, mirror) {
    const jwksUri = lab ? lab.metadata.jwks_uri : ctx.asMetadata[0]?.metadata?.jwks_uri;
    if (!jwksUri) { set('TOK-04', 'skip', 'No jwks_uri in authorization server metadata so there is no public key to confuse.'); return null; }
    const jr = lab
      ? { ok: true, json: { keys: [lab.publicJwk] } }
      : await getJson(jwksUri, 'Issuer JWKS (for algorithm confusion probe)');
    const keys = (jr.ok && Array.isArray(jr.json?.keys) ? jr.json.keys : []).filter((k) => ['RSA', 'EC', 'OKP'].includes(k.kty)).slice(0, 2);
    if (!keys.length) { set('TOK-04', 'skip', "The issuer's JWKS has no public keys to confuse.", jr.idx); return null; }
    let last = null; let lastAuth = null;
    for (const k of keys) {
      let tokens;
      try { tokens = forgeAlgConfusionTokens(k, forged); } catch { continue; }
      for (const tok of tokens) {
        lastAuth = `Bearer ${tok}`;
        last = await probeWith(lastAuth, `HS256 token keyed with public key${k.kid ? ` ${k.kid}` : ''}${mirror}`, { reveal: true });
        if (last.ok && last.status !== 401) break;
      }
      if (last?.ok && last.status !== 401) break;
    }
    if (!last) { set('TOK-04', 'skip', 'Could not build a key from the JWKS.', jr.idx); return null; }
    await judgeRejection('TOK-04', last, `An HS256 token signed with your public key as the HMAC secret${mirror}`, lastAuth, { reveal: true });
    if (jr.idx !== undefined) results.get('TOK-04').evidence.unshift(jr.idx);
    return last;
  }

  async function checkRealTokenAccepted() {
    const label = lab ? 'Valid lab token (header)' : 'Supplied valid token (header)';
    let r1 = await probeWith(`Bearer ${token}`, label, { authVar: '$DOORMAN_TOKEN' });
    // A 4xx with no challenge usually means auth passed and the server wants the other protocol version.
    // If the other request shape gets a clean success, use it for everything that follows.
    if (!ctx.publicList && r1.ok && r1.status >= 400 && r1.status < 500 && ![401, 403].includes(r1.status) && !bearerChallenge(r1.headers.get('www-authenticate'))) {
      const other = probeShapes().find((x) => x.name !== ctx.probeShape.name);
      const retry = await probeWith(`Bearer ${token}`, `${label}, ${other.name} request shape`, { authVar: '$DOORMAN_TOKEN', shape: other });
      if (retry.ok && retry.status >= 200 && retry.status < 300) { ctx.probeShape = other; r1 = retry; }
    }
    // Do what a real client would: if the 403 names a scope, ask for it and try once more.
    if (lab && r1.status === 403) {
      const asked = bearerChallenge(r1.headers.get('www-authenticate'))?.params;
      const have = ctx.labAim.scope.split(' ').filter(Boolean);
      const extra = (asked?.error === 'insufficient_scope' && asked.scope ? asked.scope.split(/\s+/) : []).filter((x) => x && !have.includes(x));
      if (extra.length) {
        ctx.labAim.scope = [...have, ...extra].join(' ');
        token = lab.mint.valid(ctx.labAim);
        foreignToken = lab.mint.foreign(ctx.labAim);
        r1 = await probeWith(`Bearer ${token}`, `${label}, with the scope the 403 asked for`);
      }
    }
    const refused = r1.ok && Boolean(bearerChallenge(r1.headers.get('www-authenticate')));
    if (!r1.ok || r1.status === 401 || r1.status === 403 || (lab && (refused || r1.status >= 500))) {
      if (lab) {
        set('AUTH-01', 'fail', r1.ok ? labTokenRefused(r1) : `Request failed: ${r1.error}`, r1.idx);
        ctx.noControl = true;
        skip([...TOKEN_IDS, ...LAB_IDS], "Skipped because your server also turned away a valid token so a rejection here wouldn't prove anything.");
        return;
      }
      set('AUTH-01', 'fail', r1.ok ? `Your token got ${r1.status}. It may be expired, for another audience or missing scopes, so the other real-token checks were skipped.` : `Request failed: ${r1.error}`, r1.idx);
      skip(['AUTH-02', 'AUTH-03', 'AUTH-04'], 'Skipped because the supplied token was not accepted.');
      return;
    }
    ctx.acceptedStatus = r1.status;
    const jwt = decodeJwt(token);
    if (jwt) ctx.realClaims = jwt.payload;
    if (lab) set('AUTH-01', 'pass', `A valid token from the lab issuer got ${r1.status}, so the rejections below mean something.`, r1.idx);
    else set('AUTH-01', 'pass', `Your token got ${r1.status}.${jwt ? ' Forged tokens will copy its claims so only the signature differs.' : ''}`, r1.idx);
  }

  // A server that rejects everything would ace every forged-token check, so a refused valid token is a
  // setup problem to explain and never a clean bill of health.
  function labTokenRefused(r) {
    const { hits } = lab;
    const err = bearerChallenge(r.headers.get('www-authenticate'))?.params;
    const said = err?.error ? ` It said ${err.error}${err.error_description ? `, "${err.error_description}"` : ''}.` : '';
    const head = `A valid token from the lab issuer got ${r.status}.${said}`;
    if (r.status >= 500) return `${head} Your server errored on a good token so check its logs (--server-logs shows them).`;
    if (r.status === 403) return `${head} That usually means a missing scope. Doorman asked for "${ctx.labAim.scope || 'none'}", so pass --scope with what your server wants.`;
    if (!hits.metadata && !hits.jwks && !hits.introspect) {
      return `${head} Your server never contacted the lab issuer so it's probably still pointed at your real one. Make it read ${lab.issuer} from DOORMAN_ISSUER or map your own variable with --env MY_ISSUER={issuer}. If it already does, it may only take a different signing algorithm than ${lab.alg}, which --alg sets.`;
    }
    if (!hits.jwks && !hits.introspect) return `${head} Your server read the lab issuer's metadata but never fetched its keys or called introspection so check how it loads signing keys.`;
    return `${head} Your server did fetch keys from the lab issuer so the audience is the likely mismatch. The token's aud was "${ctx.labAim.audience}". If your server expects something else pass --audience. If it only takes one signing algorithm pass --alg, since these tokens use ${lab.alg}.`;
  }

  async function checkLabTokens() {
    const probes = [
      ['LAB-01', 'expired', 'Expired token', 'A correctly signed token that expired an hour ago'],
      ['LAB-02', 'notYetValid', 'Token not valid yet', "A correctly signed token that isn't valid for another hour"],
      ['LAB-03', 'wrongIssuer', 'Token with a different iss', 'A correctly signed token that names a different issuer'],
      ['LAB-04', 'tampered', 'Token with edited claims', 'A token whose sub was edited after signing'],
      ['LAB-05', 'unknownKey', 'Trusted kid, unknown key', 'A token that claims a trusted kid but was signed by another key'],
      ['LAB-06', 'attackerJku', 'Token with attacker jku', 'A token pointing at its own key URL'],
      ['LAB-07', 'noAudience', 'Token with no aud', 'A correctly signed token with no audience'],
    ];
    for (const [id, kind, label, what] of probes) {
      const before = lab.hits.attackerKeys;
      const auth = `Bearer ${lab.mint[kind](ctx.labAim)}`;
      const r = await probeWith(auth, label);
      await judgeRejection(id, r, what, auth);
      if (id === 'LAB-06' && lab.hits.attackerKeys > before && results.get(id).status === 'pass') {
        set(id, 'warn', 'The token was rejected but your server fetched the key URL it pointed at first. Anyone can use that to make your server request a URL of their choosing (SSRF).', r.idx);
      }
    }
  }

  async function checkMissingScope() {
    const wanted = ctx.labAim.scope;
    if (!wanted) return set('LAB-08', 'skip', "Your server doesn't ask for any scopes so there's nothing to leave out.");
    const r = await probeWith(`Bearer ${lab.mint.noScope(ctx.labAim)}`, 'Valid token with no scopes');
    const what = 'A valid token with no scopes';
    if (!r.ok) return set('LAB-08', 'warn', `${what} got no answer (${r.error}).`, r.idx);
    const p = bearerChallenge(r.headers.get('www-authenticate'))?.params;
    if ((r.status >= 200 && r.status < 300) || (r.status === ctx.acceptedStatus && !p)) {
      return set('LAB-08', 'info', `${what} got ${r.status} even though the server asks for "${wanted}". That's fine if you check scopes inside each tool and worth a look if you don't.`, r.idx);
    }
    if (r.status === 401) return set('LAB-08', 'fail', `${what} got 401. The token is good, it just can't do this, so a client has no way to know it should ask for more access and will likely send the user back through login.`, r.idx);
    if (r.status !== 403) return set('LAB-08', 'warn', `${what} got ${r.status} instead of 403.`, r.idx);
    const missing = [];
    if (p?.error !== 'insufficient_scope') missing.push('error="insufficient_scope"');
    if (!p?.scope) missing.push('scope');
    if (!p?.resource_metadata) missing.push('resource_metadata');
    if (missing.length) return set('LAB-08', 'fail', `${what} got a 403 with no ${missing.join(', ')} in the challenge so clients can't tell what to ask for.`, r.idx);
    return set('LAB-08', 'pass', `${what} got 403 asking for "${p.scope}".`, r.idx);
  }

  async function checkRealTokenRest() {
    const q = new URL(target);
    q.searchParams.set('access_token', token);
    const r2 = await probeWith(null, 'Supplied valid token in query string only', { url: q.toString(), authVar: '$DOORMAN_TOKEN' });
    if (r2.ok && r2.status === 401) set('AUTH-02', 'pass', `${lab ? 'A' : 'Your'} valid token sent as ?access_token= with no header got 401.`, r2.idx);
    else await judgeRejection('AUTH-02', r2, 'A valid token sent as ?access_token= with no header', null, { url: q.toString(), authVar: '$DOORMAN_TOKEN' });

    if (foreignToken) {
      const r3 = await probeWith(`Bearer ${foreignToken}`, 'Token issued for a different audience', { authVar: '$DOORMAN_FOREIGN_TOKEN' });
      await judgeRejection('AUTH-03', r3, 'A token issued for a different audience', `Bearer ${foreignToken}`, { authVar: '$DOORMAN_FOREIGN_TOKEN' });
      const f = decodeJwt(foreignToken);
      const realAud = [].concat(ctx.realClaims?.aud ?? []);
      const foreignAud = [].concat(f?.payload?.aud ?? []);
      if (f && realAud.length && foreignAud.some((a) => realAud.includes(a))) {
        const prev = results.get('AUTH-03');
        prev.detail += ` Heads up: your foreign token's aud (${JSON.stringify(f.payload.aud)}) overlaps your real token's so this doesn't really test audience validation.`;
      }
    } else {
      set('AUTH-03', 'skip', 'Pass --foreign-token with a token from the same authorization server but for a different API to test audience validation.');
    }

    const jwt = decodeJwt(token);
    if (!jwt) set('AUTH-04', 'skip', "Token is opaque so the audience can't be inspected from outside.");
    else {
      const accepted = [target, ctx.prm?.resource].filter((x) => typeof x === 'string');
      const aud = [].concat(jwt.payload.aud ?? []);
      const life = jwt.payload.exp && jwt.payload.iat ? Math.round((jwt.payload.exp - jwt.payload.iat) / 60) : null;
      const lifeNote = life ? ` Lifetime is ${life >= 120 ? `${Math.round(life / 60)} hours` : `${life} minutes`}.` : '';
      const hit = aud.find((a) => accepted.includes(a));
      if (hit) set('AUTH-04', 'pass', `aud includes "${hit}".${lifeNote}`);
      else if (aud.some((a) => accepted.some((x) => looseUrlEqual(a, x)))) set('AUTH-04', 'warn', `aud is ${JSON.stringify(jwt.payload.aud)}, a near match for "${target}".${lifeNote}`);
      else set('AUTH-04', 'warn', `aud is ${JSON.stringify(jwt.payload.aud ?? null)}, which doesn't name this server. Any other API that trusts the same audience would accept this token too.${lifeNote}`);
    }
  }

  function finish() {
    const ordered = Object.keys(CHECKS).map((id) => results.get(id) || { id, status: 'skip', detail: 'Not run.', evidence: [] });
    return {
      tool: 'doorman',
      toolVersion: TOOL_VERSION,
      specVersion: SPEC_VERSION,
      target,
      scannedAt: new Date(started).toISOString(),
      durationMs: Date.now() - started,
      mode: { passive, lab: Boolean(lab), authenticated: Boolean(token), foreignToken: Boolean(foreignToken), forgedFrom: ctx.forgedFrom || null },
      discovered: {
        open: ctx.open,
        probeShape: ctx.probeShape?.name,
        prmUrl: ctx.prmUrl,
        prmVia: ctx.prmVia,
        prm: ctx.prm,
        authorizationServers: ctx.asMetadata.map(({ issuer, url, kind }) => ({ issuer, url, kind })),
      },
      results: ordered,
      setupProblem: ctx.noControl ? results.get('AUTH-01').detail : null,
      score: score(ordered, { noControl: ctx.noControl }),
      transcript: t.entries,
    };
  }
}

export function score(results, { noControl = false } = {}) {
  let points = 100;
  let critical = false;
  let blocking = false;
  const counts = { pass: 0, warn: 0, fail: 0, skip: 0, info: 0, mustFail: 0, shouldFail: 0 };
  for (const r of results) {
    counts[r.status]++;
    const c = CHECKS[r.id];
    if (r.status === 'fail') {
      if (c.level === 'MUST') { points -= 15; counts.mustFail++; } else if (c.level === 'SHOULD') { points -= 5; counts.shouldFail++; }
      if (r.critical ?? c.critical) critical = true;
      if (c.blocking) blocking = true;
    } else if (r.status === 'warn') points -= 2;
  }
  points = Math.max(0, points);
  let grade = points >= 90 ? 'A' : points >= 80 ? 'B' : points >= 70 ? 'C' : points >= 60 ? 'D' : 'F';
  const open = results.find((r) => r.id === 'RS-01')?.status === 'fail' && results.every((r) => r.id === 'RS-01' || r.id === 'RS-05' || r.status === 'skip');
  if (blocking && 'ABC'.includes(grade)) grade = 'D';
  if (critical) grade = 'F';
  if (open || noControl) grade = 'N/A';
  const tokenIds = ['TOK-01', 'TOK-02', 'TOK-03', 'TOK-04', ...LAB_IDS.filter((x) => x !== 'LAB-08'), 'AUTH-02', 'AUTH-03'];
  const tokenRan = results.some((r) => tokenIds.includes(r.id) && r.status !== 'skip');
  const unsure = results.some((r) => tokenIds.includes(r.id) && ((r.status === 'fail' && r.critical === false) || r.inconclusive));
  // Turning away bad tokens only means something once a good one has been let in.
  const control = results.some((r) => r.id === 'AUTH-01' && r.status === 'pass');
  const verdicts = {
    connect: open ? 'open' : blocking ? 'no' : 'yes',
    locked: open ? 'no' : critical ? 'no' : unsure ? 'unclear' : tokenRan ? (control ? 'yes' : 'probably') : 'unknown',
  };
  return { points, grade, critical, blocking, counts, verdicts };
}
