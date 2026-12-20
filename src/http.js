// Thin fetch wrapper: timeouts, capped body reads (so streaming responses can't hang a probe),
// optional redirect following and a transcript of every exchange so each finding has evidence.

export const USER_AGENT = 'doorman-mcp-auth-check/1.0 (+https://github.com/davidbolton1/doorman)';

export class Transcript {
  constructor() { this.entries = []; }
  add(e) { this.entries.push(e); return this.entries.length - 1; }
}

const KEEP_HEADERS = ['content-type', 'www-authenticate', 'location', 'cache-control'];
const MAX_BODY_BYTES = 64 * 1024;
const MAX_BODY_MS = 3000;

function secretsFrom(url, headers) {
  const out = [];
  const auth = Object.entries(headers).find(([k]) => k.toLowerCase() === 'authorization')?.[1];
  const m = auth && String(auth).match(/^Bearer\s+(.+)$/i);
  if (m) out.push(m[1].trim());
  try { const q = new URL(url).searchParams.get('access_token'); if (q) out.push(q); } catch { /* ignore */ }
  return out.filter((s) => s.length >= 8);
}

function scrub(text, secrets) {
  let s = String(text);
  for (const secret of secrets) s = s.split(secret).join('[REDACTED]');
  return s;
}

function redactAuthHeader(value) {
  return String(value).replace(/^(Bearer\s+)(\S{12})\S+/i, '$1$2…');
}

function redactUrl(url) {
  try {
    const u = new URL(url);
    if (u.searchParams.has('access_token')) u.searchParams.set('access_token', 'REDACTED');
    return u.toString();
  } catch { return url; }
}

async function readCapped(res) {
  if (!res.body) return { text: '', truncated: false };
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const deadline = Date.now() + MAX_BODY_MS;
  const streaming = /text\/event-stream/i.test(res.headers.get('content-type') || '');
  let text = '';
  let bytes = 0;
  let truncated = false;
  try {
    for (;;) {
      const left = deadline - Date.now();
      if (left <= 0) { truncated = true; break; }
      let timer;
      const chunk = await Promise.race([
        reader.read(),
        new Promise((r) => { timer = setTimeout(() => r(null), left); }),
      ]);
      clearTimeout(timer);
      if (!chunk) { truncated = true; break; }
      if (chunk.done) break;
      bytes += chunk.value.length;
      text += decoder.decode(chunk.value, { stream: true });
      if (bytes >= MAX_BODY_BYTES) { truncated = true; break; }
      // A streaming response that has started talking has told us what we need.
      if (streaming && text.includes('\n\n')) { truncated = true; break; }
    }
  } catch {
    truncated = true;
  } finally {
    reader.cancel().catch(() => {});
  }
  return { text, truncated };
}

// reveal: the Authorization value is a Doorman-made forged token, safe to show in full so the
// request can be replayed. authVar: shell variable to stand in for a real token in replay commands.
export async function request(transcript, url, {
  method = 'GET', headers = {}, body, timeoutMs = 10000, label, follow = false, extraHeaders = {}, reveal = false, authVar = null,
} = {}) {
  const started = Date.now();
  const reqHeaders = { 'user-agent': USER_AGENT, ...extraHeaders, ...headers };
  const secrets = [...(reveal ? [] : secretsFrom(url, reqHeaders)), ...Object.values(extraHeaders).map(String).filter((v) => v.length >= 6)];
  const entry = {
    label,
    request: {
      method,
      url: redactUrl(url),
      headers: Object.fromEntries(Object.entries(reqHeaders).map(([k, v]) => {
        const lk = k.toLowerCase();
        if (lk === 'authorization') return [k, reveal ? v : redactAuthHeader(v)];
        if (extraHeaders[k] !== undefined) return [k, '[custom header, value hidden]'];
        return [k, v];
      })),
      ...(typeof body === 'string' && body.length <= 4096 ? { body } : {}),
      ...(authVar ? { authVar } : {}),
      ...(reveal ? { forged: true } : {}),
    },
  };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method, headers: reqHeaders, body, redirect: follow ? 'follow' : 'manual', signal: ctrl.signal });
    clearTimeout(timer);
    const { text, truncated } = await readCapped(res);
    let json = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    const keep = {};
    for (const h of KEEP_HEADERS) { const v = res.headers.get(h); if (v) keep[h] = scrub(v, secrets); }
    entry.response = {
      status: res.status,
      headers: keep,
      bodyPreview: scrub(text.slice(0, 600), secrets),
      truncated,
      ms: Date.now() - started,
    };
    if (res.redirected) entry.response.finalUrl = res.url;
    const idx = transcript.add(entry);
    return { ok: true, status: res.status, headers: res.headers, text, json, idx, finalUrl: res.url, redirected: res.redirected };
  } catch (err) {
    clearTimeout(timer);
    entry.error = ctrl.signal.aborted ? `timed out after ${timeoutMs}ms` : (err.cause?.code || err.message);
    const idx = transcript.add(entry);
    return { ok: false, error: entry.error, idx };
  }
}

export function isLocalhost(url) {
  try {
    const h = new URL(url).hostname;
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1' || h.endsWith('.localhost');
  } catch { return false; }
}

export function isHttpsOrLocal(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || (u.protocol === 'http:' && isLocalhost(url));
  } catch { return false; }
}

// Rebuilds a transcript entry as a curl command someone can paste to reproduce a finding.
// Real tokens become $DOORMAN_TOKEN style variables and hidden header values become placeholders.
export function toCurl(entry) {
  const q = (v) => `'${String(v).replace(/'/g, "'\\''")}'`;
  const r = entry.request;
  let url = r.url;
  const urlHasVar = url.includes('access_token=REDACTED');
  if (urlHasVar) url = url.replace('access_token=REDACTED', `access_token=\${${(r.authVar || '$DOORMAN_TOKEN').slice(1)}}`);
  const parts = [`curl -i${r.method !== 'GET' ? ` -X ${r.method}` : ''} ${urlHasVar ? `"${url}"` : q(url)}`];
  for (const [k, v] of Object.entries(r.headers)) {
    if (k === 'user-agent') continue;
    if (k.toLowerCase() === 'authorization' && !r.forged) {
      parts.push(`-H "Authorization: Bearer ${r.authVar || '$DOORMAN_TOKEN'}"`);
    } else if (v === '[custom header, value hidden]') {
      parts.push(q(`${k}: <your value>`).replace(/^/, '-H '));
    } else parts.push(`-H ${q(`${k}: ${v}`)}`);
  }
  if (r.body) parts.push(`--data-raw ${q(r.body)}`);
  return parts.join(' \\\n  ');
}
