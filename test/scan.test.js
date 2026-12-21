import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFileSync, rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startMock, PROFILES } from '../mocks/servers.js';
import { scan, asCandidates } from '../src/scan.js';
import { Transcript, request } from '../src/http.js';
import { renderHtml } from '../src/report/html.js';
import { renderTerminal } from '../src/report/terminal.js';
import { renderMarkdown } from '../src/report/markdown.js';

const run = promisify(execFile);
const flaggedOf = (r) => r.results.filter((x) => x.status === 'fail' || x.status === 'warn').map((x) => x.id);
const statusOf = (r, id) => r.results.find((x) => x.id === id).status;

// Each server must be flagged for exactly these checks and nothing else, so a false positive
// fails the suite just like a miss does.
const EXPECT = {
  'reference': { grade: 'A', connect: 'yes', locked: 'yes', flagged: [] },
  'open-door': { grade: 'N/A', connect: 'open', locked: 'no', flagged: ['RS-01'] },
  'login-redirect': { grade: 'D', connect: 'no', locked: 'unknown', flagged: ['RS-01', 'RS-02', 'RS-03', 'RS-04'] },
  'no-metadata': { grade: 'D', connect: 'no', locked: 'yes', flagged: ['RS-03', 'RS-04'] },
  'wellknown-only': { grade: 'A', connect: 'yes', locked: 'yes', flagged: ['RS-03'] },
  'broken-header-url': { grade: 'D', connect: 'no', locked: 'yes', flagged: ['RS-03'] },
  'wrong-resource': { grade: 'D', connect: 'no', locked: 'yes', flagged: ['PRM-02'] },
  'no-pkce': { grade: 'D', connect: 'no', locked: 'yes', flagged: ['AS-04'] },
  'issuer-mismatch': { grade: 'D', connect: 'no', locked: 'yes', flagged: ['AS-02'] },
  'dcr-only': { grade: 'A', connect: 'yes', locked: 'yes', flagged: ['AS-06'] },
  'accepts-alg-none': { grade: 'F', connect: 'yes', locked: 'no', flagged: ['TOK-02'] },
  'decode-only': { grade: 'F', connect: 'yes', locked: 'no', flagged: ['TOK-02', 'TOK-03', 'TOK-04', 'AUTH-03'] },
  'trusts-header-jwk': { grade: 'F', connect: 'yes', locked: 'no', flagged: ['TOK-03'] },
  'ignores-audience': { grade: 'F', connect: 'yes', locked: 'no', flagged: ['AUTH-03'] },
  'alg-confusion': { grade: 'F', connect: 'yes', locked: 'no', flagged: ['TOK-04'] },
  'query-tokens': { grade: 'F', connect: 'yes', locked: 'no', flagged: ['PRM-06', 'AUTH-02'] },
  'oidc-tenant': { grade: 'A', connect: 'yes', locked: 'yes', flagged: [] },
  'crashy': { grade: 'A', connect: 'yes', locked: 'yes', flagged: ['TOK-06'] },
  'legacy-oauth': { grade: 'C', connect: 'yes', locked: 'yes', flagged: ['PRM-05', 'AS-05', 'AS-07', 'AS-08'] },
  'rejects-with-400': { grade: 'A', connect: 'yes', locked: 'yes', flagged: ['TOK-01', 'TOK-02', 'TOK-03', 'TOK-04', 'AUTH-03'] },
  'decode-only-sse': { grade: 'F', connect: 'yes', locked: 'no', flagged: ['TOK-02', 'TOK-03', 'TOK-04', 'AUTH-03'] },
  'old-protocol-none': { grade: 'F', connect: 'yes', locked: 'no', flagged: ['TOK-02'] },
  'api-identifier-aud': { grade: 'F', connect: 'yes', locked: 'no', flagged: ['TOK-02', 'AUTH-04'] },
  'needs-gateway-key': { grade: 'A', connect: 'yes', locked: 'yes', flagged: [], headers: { 'x-gateway-key': 'letmein' } },
  'origin-resource-root': { grade: 'A', connect: 'yes', locked: 'yes', flagged: ['RS-03'] },
  'prefix-resource-header': { grade: 'A', connect: 'yes', locked: 'yes', flagged: ['PRM-02'] },
  'error-on-no-token': { grade: 'A', connect: 'yes', locked: 'yes', flagged: ['RS-02'] },
};

test('every mock profile has an expectation', () => {
  assert.deepEqual(Object.keys(PROFILES).sort(), Object.keys(EXPECT).sort());
});

for (const [name, cfg] of Object.entries(PROFILES)) {
  test(`profile: ${name}`, async () => {
    const m = await startMock(cfg);
    const e = EXPECT[name];
    try {
      const token = m.mint();
      const r = await scan(m.url, { token, foreignToken: m.foreign(), delayMs: 0, headers: e.headers || {} });
      assert.deepEqual(flaggedOf(r), e.flagged, `flagged checks for ${name}`);
      assert.equal(r.score.grade, e.grade, `grade for ${name}`);
      assert.equal(r.score.verdicts.connect, e.connect, `connect verdict for ${name}`);
      assert.equal(r.score.verdicts.locked, e.locked, `locked verdict for ${name}`);
      // Reports render and never contain the real token.
      for (const out of [renderHtml(r), renderMarkdown(r), renderTerminal(r, { color: false }), JSON.stringify(r)]) {
        assert.ok(!out.includes(token.slice(20, 60)), 'real token leaked into a report');
      }
    } finally { await m.close(); }
  });
}

test('reference server passes every real-token check', async () => {
  const m = await startMock();
  try {
    const r = await scan(m.url, { token: m.mint(), foreignToken: m.foreign(), delayMs: 0 });
    for (const id of ['AUTH-01', 'AUTH-02', 'AUTH-03', 'AUTH-04']) assert.equal(statusOf(r, id), 'pass', id);
    assert.equal(r.mode.forgedFrom, 'your real token');
  } finally { await m.close(); }
});

test('old protocol server: accepted forged token is caught by retrying the other request shape', async () => {
  const m = await startMock(PROFILES['old-protocol-none']);
  try {
    const r = await scan(m.url, { delayMs: 0 });
    const tok = r.results.find((x) => x.id === 'TOK-02');
    assert.equal(tok.status, 'fail');
    assert.match(tok.detail, /ACCEPTED/);
    assert.equal(tok.evidence.length, 2);
    assert.equal(r.score.grade, 'F');
  } finally { await m.close(); }
});

test('known limit: without a real token, forged tokens use the resource URL as aud', async () => {
  // The server expects an API identifier as aud, so a forged token aimed at the URL bounces
  // for the wrong reason. Passing --token fixes this (covered by the api-identifier-aud profile).
  const m = await startMock(PROFILES['api-identifier-aud']);
  try {
    const r = await scan(m.url, { delayMs: 0 });
    assert.equal(statusOf(r, 'TOK-02'), 'pass');
  } finally { await m.close(); }
});

test('gateway-protected server without the header fails at the front door, not later', async () => {
  const m = await startMock(PROFILES['needs-gateway-key']);
  try {
    const r = await scan(m.url, { delayMs: 0 });
    assert.equal(statusOf(r, 'RS-01'), 'fail');
    assert.match(r.results.find((x) => x.id === 'RS-01').detail, /403/);
    assert.equal(r.score.verdicts.locked, 'unknown');
  } finally { await m.close(); }
});

test('passive mode sends no Authorization headers at all', async () => {
  const m = await startMock();
  try {
    const r = await scan(m.url, { passive: true, delayMs: 0 });
    assert.ok(r.transcript.every((e) => !e.request.headers.authorization));
    assert.ok(r.results.filter((x) => x.id.startsWith('TOK-')).every((x) => x.status === 'skip'));
    assert.equal(r.score.verdicts.locked, 'unknown');
  } finally { await m.close(); }
});

test('streaming responses cannot hang a probe', async () => {
  const m = await startMock(PROFILES['decode-only-sse']);
  try {
    const t0 = Date.now();
    await scan(m.url, { token: m.mint(), delayMs: 0, timeoutMs: 20000 });
    assert.ok(Date.now() - t0 < 8000, 'scan took too long, a stream is probably being read to the end');
  } finally { await m.close(); }
});

test('tokens echoed back by a server are scrubbed from evidence', async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(401, { 'www-authenticate': `Bearer error="invalid_token", error_description="bad token ${req.headers.authorization}"` });
    res.end(`you sent ${req.headers.authorization}`);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const secret = 'super-secret-token-value-1234567890';
    const t = new Transcript();
    await request(t, `http://127.0.0.1:${server.address().port}/`, { headers: { authorization: `Bearer ${secret}` } });
    await request(t, `http://127.0.0.1:${server.address().port}/`, { extraHeaders: { authorization: 'Bearer gateway-secret-xyz' } });
    const s = JSON.stringify(t.entries);
    assert.ok(!s.includes(secret));
    assert.ok(!s.includes('gateway-secret-xyz'));
    assert.ok(s.includes('[REDACTED]'));
  } finally { server.close(); }
});

test('custom headers are sent but their values are hidden in evidence', async () => {
  const m = await startMock(PROFILES['needs-gateway-key']);
  try {
    const r = await scan(m.url, { passive: true, delayMs: 0, headers: { 'x-gateway-key': 'letmein' } });
    assert.equal(statusOf(r, 'RS-01'), 'pass');
    assert.ok(!JSON.stringify(r.transcript).includes('letmein'));
  } finally { await m.close(); }
});

test('authorization server discovery follows the spec order', () => {
  assert.deepEqual(asCandidates('https://auth.example.com/tenant1').map((c) => c.url), [
    'https://auth.example.com/.well-known/oauth-authorization-server/tenant1',
    'https://auth.example.com/.well-known/openid-configuration/tenant1',
    'https://auth.example.com/tenant1/.well-known/openid-configuration',
  ]);
  assert.deepEqual(asCandidates('https://auth.example.com').map((c) => c.url), [
    'https://auth.example.com/.well-known/oauth-authorization-server',
    'https://auth.example.com/.well-known/openid-configuration',
  ]);
  // Auth0-style issuers end in a slash, which RFC 8414 says to drop before inserting.
  assert.equal(asCandidates('https://tenant.us.auth0.com/')[0].url, 'https://tenant.us.auth0.com/.well-known/oauth-authorization-server');
});

test('bad input fails cleanly with a hint', async () => {
  await assert.rejects(() => scan('mcp.example.com/mcp'), /did you mean https:\/\/mcp\.example\.com\/mcp/);
  await assert.rejects(() => scan('http://127.0.0.1:1/mcp', { timeoutMs: 2000 }), /Could not reach/);
});

test('CLI writes reports, takes headers and sets exit codes', async () => {
  const good = await startMock();
  const bad = await startMock(PROFILES['accepts-alg-none']);
  const gw = await startMock(PROFILES['needs-gateway-key']);
  const dir = mkdtempSync(join(tmpdir(), 'doorman-cli-'));
  const json = join(dir, 'report.json');
  const md = join(dir, 'summary.md');
  try {
    const ok = await run('node', ['bin/doorman.js', good.url, '--json', json, '--markdown', md, '--no-color']);
    assert.match(ok.stdout, /Grade A/);
    assert.equal(JSON.parse(readFileSync(json, 'utf8')).score.grade, 'A');
    assert.match(readFileSync(md, 'utf8'), /Grade A/);
    await assert.rejects(run('node', ['bin/doorman.js', bad.url, '--no-color']), (e) => e.code === 1 && /Grade F/.test(e.stdout));
    const lenient = await run('node', ['bin/doorman.js', bad.url, '--no-color', '--fail-on', 'never']);
    assert.match(lenient.stdout, /Door locked: NO/);
    const withHeader = await run('node', ['bin/doorman.js', gw.url, '--no-color', '-H', 'X-Gateway-Key: letmein']);
    assert.match(withHeader.stdout, /Grade A/);
    await assert.rejects(run('node', ['bin/doorman.js', gw.url, '-H', 'no-colon-here']), (e) => e.code === 2);
    await assert.rejects(run('node', ['bin/doorman.js']), (e) => e.code === 2);
  } finally {
    await good.close(); await bad.close(); await gw.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('replay commands: forged tokens in full, real tokens as variables', async () => {
  const { toCurl } = await import('../src/http.js');
  const m = await startMock(PROFILES['accepts-alg-none']);
  try {
    const token = m.mint();
    const r = await scan(m.url, { token, delayMs: 0 });
    const forged = r.transcript.find((e) => e.label.startsWith('Unsigned'));
    const real = r.transcript.find((e) => e.label.startsWith('Supplied valid token (header)'));
    assert.match(toCurl(forged), /Bearer eyJhbGciOiJub25l/);
    assert.match(toCurl(real), /Bearer \$DOORMAN_TOKEN/);
    assert.ok(!toCurl(real).includes(token.slice(-20)));
    // The forged token never carries the real user's subject.
    const payload = JSON.parse(Buffer.from(forged.request.headers.authorization.split(' ')[1].split('.')[1], 'base64url').toString());
    assert.equal(payload.sub, 'doorman-probe');
  } finally { await m.close(); }
});

test('HTML report leads with the bottom line and a prioritized fix list', async () => {
  const { headline } = await import('../src/report/summary.js');
  const m = await startMock(PROFILES['decode-only']);
  try {
    const r = await scan(m.url, { token: m.mint(), foreignToken: m.foreign(), delayMs: 0 });
    const html = renderHtml(r);
    assert.match(headline(r), /Fix TOK-02 before anything else/);
    assert.ok(html.indexOf('Fix these first') < html.indexOf('id="g-discovery"'));
    assert.match(html, /<body data-filter="problems">/);
    const clean = await startMock();
    const r2 = await scan(clean.url, { delayMs: 0 });
    assert.match(renderHtml(r2), /<body data-filter="all">[\s\S]*Nothing to fix/);
    await clean.close();
  } finally { await m.close(); }
});

test('no valid token means "probably", never "yes"', async () => {
  const m = await startMock();
  try {
    const r = await scan(m.url, { delayMs: 0 });
    assert.equal(r.score.verdicts.locked, 'probably');
    assert.match(renderTerminal(r, { color: false }), /rejects everyone would look the same/);
    assert.match(renderHtml(r), />Probably</);
    const expired = await scan(m.url, { token: m.mint({ exp: -60 }), delayMs: 0 });
    assert.equal(expired.score.verdicts.locked, 'probably', 'a refused --token proves nothing either');
  } finally { await m.close(); }
});

test('passive mode sends no tokens, no tool calls and no event stream request', async () => {
  for (const cfg of [{}, { open: true }]) {
    const m = await startMock(cfg);
    try {
      const r = await scan(m.url, { passive: true, delayMs: 0 });
      for (const e of r.transcript) {
        assert.ok(!e.request.headers.authorization, e.label);
        assert.ok(!/tools\/call/.test(e.request.body || ''), e.label);
        assert.notEqual(e.request.headers.accept, 'text/event-stream', e.label);
      }
      assert.equal(statusOf(r, 'RS-06'), 'skip');
    } finally { await m.close(); }
  }
});
