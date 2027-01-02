import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { createServer as createHttpServer } from 'node:http';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lab, labEnv, quoteWin, freePort } from '../src/lab.js';
import { startIssuer } from '../src/issuer.js';
import { CHECKS, titleOf } from '../src/catalog.js';
import { RECIPES, recipeFor } from '../src/recipes.js';
import { renderHtml } from '../src/report/html.js';
import { renderMarkdown } from '../src/report/markdown.js';
import { renderTerminal } from '../src/report/terminal.js';

const command = [process.execPath, 'mocks/lab-server.js'];
const flagged = (r) => r.results.filter((x) => x.status === 'fail' || x.status === 'warn').map((x) => `${x.id}:${x.status}`);
const run = (file, args, env = {}) => new Promise((r) => execFile(process.execPath, [file, ...args], { env: { ...process.env, ...env } }, (e, stdout, stderr) => r({ code: e ? e.code : 0, stdout, stderr })));
async function labWith(FLAW, opts = {}) {
  const PORT = String(await freePort());
  return lab(`http://127.0.0.1:${PORT}/mcp`, { command, ...opts, env: { PORT, FLAW, ...opts.env } });
}

// Same rule as the scan tests: each flaw trips exactly these checks and nothing else.
const EXPECT = {
  'none': ['A', []],
  'no-exp': ['F', ['LAB-01:fail']],
  'no-nbf': ['F', ['LAB-02:fail']],
  'no-iss': ['F', ['LAB-03:fail']],
  'trusts-kid': ['F', ['LAB-04:fail', 'LAB-05:fail']],
  'trusts-jku': ['F', ['LAB-06:fail']],
  'fetches-jku': ['A', ['LAB-06:warn']],
  'optional-aud': ['F', ['LAB-07:fail']],
  'introspection': ['A', []],
  'introspection-no-aud': ['F', ['LAB-07:fail', 'AUTH-03:fail']],
  'slash-issuer': ['A', []],
  'ignores-aud': ['F', ['LAB-07:fail', 'AUTH-03:fail']],
  'open-get': ['F', ['RS-06:fail']],
  'open-call': ['F', ['RS-06:fail']],
  'public-list': ['A', []],
  'public-list-no-exp': ['F', ['LAB-01:fail']],
  'checks-scope': ['A', []],
  'scope-gets-401': ['A', ['LAB-08:fail']],
  'vague-403': ['A', ['LAB-08:fail']],
  // Asks for mcp:use in the 401 but only lists tools:read in its metadata. The spec says the 401 wins.
  'scope-only-in-challenge': ['A', ['LAB-08:fail']],
  // Both forget the metadata link when a token is rejected. In the second one that link was the only way to find it.
  'no-link-on-reject': ['A', ['TOK-07:warn']],
  'link-only-in-challenge': ['A', ['TOK-07:fail']],
};
for (const [flaw, [grade, want]] of Object.entries(EXPECT)) {
  test(`lab flaw: ${flaw}`, async () => {
    const r = await labWith(flaw);
    assert.deepEqual(flagged(r), want);
    assert.equal(r.score.grade, grade);
    assert.equal(r.score.verdicts.locked, grade === 'F' ? 'no' : 'yes');
    assert.equal(r.setupProblem, null);
    for (const out of [renderHtml(r), renderMarkdown(r), renderTerminal(r, { color: false })]) assert.ok(out.length > 200);
  });
}

// A server that refuses everything would pass every forged-token check. It must never look secure.
for (const [flaw, hint] of [
  ['rejects-everything', /audience is the likely mismatch/],
  ['wrong-config', /never contacted the lab issuer/],
  ['needs-scope', /missing a? ?scope|missing scope/],
  ['errors', /errored on a good token/],
]) {
  test(`no verdict when the valid token is refused: ${flaw}`, async () => {
    const r = await labWith(flaw);
    assert.equal(r.score.grade, 'N/A');
    assert.equal(r.score.verdicts.locked, 'unknown');
    assert.match(r.setupProblem, hint);
    assert.match(renderTerminal(r, { color: false }), /doesn't prove anything yet/);
    assert.ok(r.results.filter((x) => /^(TOK|LAB)-/.test(x.id)).every((x) => x.status === 'skip'));
  });
}

test('--scope fixes the scope case', async () => {
  const r = await labWith('needs-scope', { scope: 'tools:read admin' });
  assert.equal(r.score.grade, 'A');
});

test('follows a 403 that names the scope it wants, like a real client', async () => {
  const r = await labWith('asks-for-scope');
  assert.equal(r.setupProblem, null);
  assert.equal(r.score.grade, 'A');
});

// A client asks for a token for the resource the server publishes, which isn't always the URL it called.
// Aiming at the URL instead would make a correct server refuse the good token and nothing would get tested.
for (const [FLAW, grade, want] of [['none', 'A', ['PRM-02:warn']], ['ignores-aud', 'F', ['PRM-02:warn', 'LAB-07:fail', 'AUTH-03:fail']]]) {
  test(`a server that publishes its origin as the resource gets tokens for that: ${FLAW}`, async () => {
    const PORT = String(await freePort());
    const origin = `http://127.0.0.1:${PORT}`;
    const r = await lab(`${origin}/mcp`, { command, env: { PORT, FLAW, DOORMAN_AUDIENCE: origin } });
    assert.equal(r.setupProblem, null);
    assert.equal(r.score.grade, grade);
    assert.deepEqual(flagged(r), want);
  });
}

test('server that dies on startup reports why, with its own output', async () => {
  await assert.rejects(labWith('dies'), /stopped before it answered \(exit code 3\)[\s\S]*DATABASE_URL is not set/);
});

test('refuses to scan something that was already running on the port', async () => {
  const s = (await import('node:http')).createServer((q, r) => r.end('hi'));
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  try { await assert.rejects(lab(`http://127.0.0.1:${s.address().port}/mcp`, { command }), /already answering/); } finally { s.close(); }
});

// If the server under test can't get its port, whatever holds that port is not the thing we were asked to grade.
test('refuses to grade something else that took the port', async () => {
  const PORT = await freePort();
  const target = `http://127.0.0.1:${PORT}/mcp`;
  // Slow on purpose so our server is long gone by the time the squatter's first answer arrives.
  const squatter = createHttpServer((_, res) => setTimeout(() => res.writeHead(401).end(), 800));
  const dies = "console.log('starting'); setTimeout(() => { console.error('Error: listen EADDRINUSE: address already in use'); process.exit(1); }, 200)";
  try {
    // Moves in while our server is starting
    await assert.rejects(lab(target, {
      command: [process.execPath, '-e', dies],
      onServerLog: (x) => { if (x.includes('starting')) squatter.listen(PORT, '127.0.0.1'); },
    }), /something else is answering[\s\S]*EADDRINUSE/);
  } finally { squatter.closeAllConnections(); squatter.close(); }

  // Moves in just before we start it
  const early = createHttpServer((_, res) => res.writeHead(401).end());
  try {
    await assert.rejects(lab(target, { command, onReady: () => early.listen(PORT, '127.0.0.1') }), /already answering/);
  } finally { early.closeAllConnections(); early.close(); }
});

test('the login server never takes the port of the server it tests', async () => {
  const PORT = await freePort();
  await assert.rejects(lab(`http://127.0.0.1:${PORT}/mcp`, { command, issuerPort: PORT }), /same port/);
});

test('the server and everything it spawned are gone afterwards', { skip: process.platform === 'win32' }, async () => {
  const PORT = String(await freePort());
  await lab(`http://127.0.0.1:${PORT}/mcp`, { command: `"${process.execPath}" mocks/lab-server.js & wait`, env: { PORT } });
  await assert.rejects(fetch(`http://127.0.0.1:${PORT}/mcp`));
});

test('--env placeholders', () => {
  const issuer = { issuer: 'http://i', metadata: { jwks_uri: 'http://i/jwks', introspection_endpoint: 'http://i/introspect' } };
  assert.equal(labEnv(issuer, 'http://t/mcp', 'aud', { AUTH0_DOMAIN: '{issuer}/', X: 'a{audience}b' }).AUTH0_DOMAIN, 'http://i/');
  assert.throws(() => labEnv(issuer, 'http://t', 'a', { X: '{nope}' }), /Unknown placeholder \{nope\}/);
});

test('introspection answers like a real authorization server', async () => {
  const i = await startIssuer();
  try {
    const ask = async (token) => (await (await fetch(i.metadata.introspection_endpoint, { method: 'POST', body: new URLSearchParams({ token }) })).json()).active;
    const aim = { audience: 'https://me', scope: 'x' };
    for (const k of ['valid', 'foreign', 'noAudience']) assert.equal(await ask(i.mint[k](aim)), true, k);
    for (const k of ['expired', 'notYetValid', 'wrongIssuer', 'tampered', 'unknownKey', 'attackerJku']) assert.equal(await ask(i.mint[k](aim)), false, k);
    assert.equal(await ask('junk'), false);
  } finally { await i.close(); }
});

test('CLI lab: exit codes, --ignore and report files', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'doorman-'));
  const go = async (flaw, ...extra) => {
    const PORT = String(await freePort());
    return run('bin/doorman.js', ['lab', `http://127.0.0.1:${PORT}/mcp`, ...extra, '--env', `PORT=${PORT}`, '--env', `FLAW=${flaw}`, '--', ...command]);
  };
  const clean = await go('none', '--html', join(dir, 'r.html'), '--json', join(dir, 'r.json'));
  assert.equal(clean.code, 0, clean.stderr);
  assert.equal(JSON.parse(readFileSync(join(dir, 'r.json'))).mode.lab, true);
  assert.ok(existsSync(join(dir, 'r.html')));
  assert.equal((await go('no-exp')).code, 1);
  assert.equal((await go('no-exp', '--ignore', 'lab-01')).code, 0);
  assert.equal((await go('no-exp', '--fail-on', 'never')).code, 0);
  assert.equal((await go('wrong-config')).code, 2, 'a run that proves nothing must not exit 0');
});

test('CLI lab without a command waits for a server you start yourself', async () => {
  const PORT = String(await freePort());
  const cli = spawn(process.execPath, ['bin/doorman.js', 'lab', `http://127.0.0.1:${PORT}/mcp`]);
  let err = ''; let server;
  cli.stderr.on('data', (b) => {
    err += b;
    if (!server && /DOORMAN_AUDIENCE=\S+\n/.test(err)) {
      const env = Object.fromEntries([...err.matchAll(/(DOORMAN_\w+)=(\S+)/g)].map((m) => [m[1], m[2]]));
      server = spawn(process.execPath, ['mocks/lab-server.js'], { env: { ...process.env, ...env, PORT } });
    }
  });
  const code = await new Promise((r) => cli.on('exit', r));
  server?.kill();
  assert.equal(code, 0, err);
});

test('CLI explain and bad input', async () => {
  const e = await run('bin/doorman.js', ['explain', 'tok-02']);
  assert.equal(e.code, 0);
  assert.match(e.stdout, /jwtVerify[\s\S]*PyJWKClient[\s\S]*FastMCP/);
  for (const bad of [['explain', 'NOPE-1'], ['lab'], ['http://x', '--ignore', 'XX-01'], ['http://x', '--', 'npm', 'start'], ['lab', 'http://x', '--token', 'abc'], ['http://x', '--fail-on', 'maybe']]) {
    const r = await run('bin/doorman.js', bad);
    assert.equal(r.code, 2, bad.join(' '));
    assert.ok(r.stderr.startsWith('doorman: '), r.stderr);
  }
});

test('GitHub Action: outputs, summary, annotations and exit codes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'doorman-action-'));
  const go = async (flaw, extra = {}) => {
    const PORT = String(await freePort());
    const files = { GITHUB_OUTPUT: join(dir, `${flaw}.out`), GITHUB_STEP_SUMMARY: join(dir, `${flaw}.md`) };
    const r = await run('action/index.js', [], {
      ...files, INPUT_URL: `http://127.0.0.1:${PORT}/mcp`, INPUT_COMMAND: `"${process.execPath}" mocks/lab-server.js`,
      INPUT_ENV: `PORT=${PORT}\nFLAW=${flaw}`, INPUT_REPORT: join(dir, `${flaw}.html`), ...extra,
    });
    return { ...r, out: existsSync(files.GITHUB_OUTPUT) ? readFileSync(files.GITHUB_OUTPUT, 'utf8') : '', md: existsSync(files.GITHUB_STEP_SUMMARY) ? readFileSync(files.GITHUB_STEP_SUMMARY, 'utf8') : '' };
  };
  const ok = await go('none');
  assert.equal(ok.code, 0, ok.stdout);
  assert.match(ok.out, /grade=A\nlocked=yes\nconnect=yes\nfailed=\n/);
  const bad = await go('optional-aud');
  assert.equal(bad.code, 1);
  assert.match(bad.stdout, /::error title=LAB-07/);
  assert.match(bad.out, /failed=LAB-07/);
  assert.match(bad.md, /Grade F[\s\S]*```python/);
  const ignored = await go('optional-aud', { INPUT_IGNORE: 'LAB-07' });
  assert.equal(ignored.code, 0);
  assert.ok(!ignored.stdout.includes('::error'));
  const broken = await go('wrong-config');
  assert.equal(broken.code, 2);
  assert.match(broken.stdout, /::error title=Doorman::/);
  assert.equal((await run('action/index.js', [], { INPUT_URL: '' })).code, 2);
});

test('action.yml and the action agree on inputs', () => {
  const yml = readFileSync('action.yml', 'utf8');
  const declared = [...yml.slice(yml.indexOf('inputs:'), yml.indexOf('outputs:')).matchAll(/^ {2}([\w-]+):$/gm)].map((m) => m[1]).sort();
  const used = [...new Set([...readFileSync('action/index.js', 'utf8').matchAll(/input\('([\w-]+)'\)/g)].map((m) => m[1]))].sort();
  assert.deepEqual(used, declared);
});

test('every token and metadata check has code, and recipes only name real checks', () => {
  for (const r of Object.values(RECIPES)) for (const id of r.checks) assert.ok(CHECKS[id], id);
  for (const id of Object.keys(CHECKS).filter((x) => /^(TOK|LAB|PRM)-/.test(x))) assert.ok(recipeFor(id), id);
});

test('Windows command lines keep paths with spaces in one piece', () => {
  assert.equal(['C:\\Program Files\\nodejs\\node.exe', 'server.js', '--port=3000'].map(quoteWin).join(' '),
    '"C:\\Program Files\\nodejs\\node.exe" server.js --port=3000');
  assert.equal(quoteWin('say "hi"'), '"say \\"hi\\""');
  assert.equal(quoteWin('C:\\my app\\'), '"C:\\my app\\\\"', 'a trailing backslash must not swallow the closing quote');
  assert.equal(quoteWin('a\\"b'), '"a\\\\\\"b"');
  assert.equal(quoteWin('@scope/pkg'), '@scope/pkg');
});

test('--issuer-url without --issuer-port is refused up front', async () => {
  await assert.rejects(lab('http://127.0.0.1:1/mcp', { command, issuerUrl: 'http://host.docker.internal:4999' }), /needs --issuer-port/);
});

test('issuer answers with trailing or doubled slashes', async () => {
  const i = await startIssuer();
  try {
    for (const p of ['//.well-known/oauth-authorization-server', '/.well-known/openid-configuration/', '/jwks/']) {
      assert.equal((await fetch(`${i.issuer}${p}`)).status, 200, p);
    }
  } finally { await i.close(); }
});

for (const alg of ['ES256', 'EdDSA']) {
  test(`--alg ${alg} works end to end`, async () => {
    const r = await labWith('none', { alg, env: { ALG: alg } });
    assert.deepEqual(flagged(r), []);
    assert.equal(r.score.verdicts.locked, 'yes');
    assert.equal(r.results.find((x) => x.id === 'TOK-04').status, 'pass', 'algorithm confusion runs on any public key');
    assert.deepEqual(flagged(await labWith('trusts-kid', { alg, env: { ALG: alg } })), ['LAB-04:fail', 'LAB-05:fail']);
  });
}

test('wrong signing algorithm points at --alg', async () => {
  const r = await labWith('none', { env: { ALG: 'ES256' } });
  assert.match(r.setupProblem, /--alg/);
  await assert.rejects(labWith('none', { alg: 'HS256' }), /--alg must be one of/);
});

test('a dropped connection is never counted as a rejection', async () => {
  const r = await labWith('hangs-up');
  assert.equal(r.score.verdicts.locked, 'unclear');
  assert.ok(flagged(r).includes('LAB-01:warn'));
  assert.match(renderTerminal(r, { color: false }), /got no answer at all/);
});

test('scope check: what each answer means', async () => {
  const get = async (flaw) => (await labWith(flaw)).results.find((x) => x.id === 'LAB-08');
  assert.equal((await get('none')).status, 'info');
  assert.match((await get('checks-scope')).detail, /403 asking for "tools:read"/);
  assert.match((await get('vague-403')).detail, /insufficient_scope/);
  assert.match((await get('scope-gets-401')).detail, /back through login/);
});

test('CLI demo runs with nothing installed and catches the audience bug', async () => {
  const r = await run('bin/doorman.js', ['demo']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /AUTH-03[\s\S]*Door locked: NO/);
  // Most people get here through npx so there's no doorman command to copy. Every command we suggest has to work anyway.
  assert.doesNotMatch(r.stdout, /doorman (lab|explain|demo|--help)/);
  assert.match(r.stdout, /npx mcp-doorcheck lab/);
  assert.match(r.stdout, /npx mcp-doorcheck explain LAB-07/);
});

test('the version is the same everywhere', async () => {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
  assert.equal((await run('bin/doorman.js', ['--version'])).stdout.trim(), version);
  assert.match(readFileSync('CHANGELOG.md', 'utf8'), new RegExp(`## ${version.replaceAll('.', '\\.')}`));
  assert.match(readFileSync('src/http.js', 'utf8'), new RegExp(`check/${version.split('.').slice(0, 2).join('\\.')} `));
});

test('every check is documented', () => {
  const docs = readFileSync('docs/checks.md', 'utf8');
  for (const id of Object.keys(CHECKS)) assert.ok(docs.includes(`| ${id} | ${CHECKS[id].level} |`), id);
});

test('every option is in the help and the reference', () => {
  const cli = readFileSync('bin/doorman.js', 'utf8');
  const help = cli.slice(cli.indexOf('const HELP'), cli.indexOf('const die'));
  const docs = readFileSync('docs/reference.md', 'utf8');
  const names = [...cli.matchAll(/^ {6}'?([a-z-]+)'?: \{ type:/gm)].map((m) => m[1]);
  assert.ok(names.length > 20, `only found ${names.length} options`);
  for (const n of names) for (const [where, text] of [['--help', help], ['docs/reference.md', docs]]) assert.match(text, new RegExp(`--${n}\\b`), `--${n} is missing from ${where}`);
});

test('markdown tables keep pipes and backslashes from server output', () => {
  const report = { target: 'http://127.0.0.1/mcp', specVersion: 'x', setupProblem: null,
    score: { grade: 'A', points: 98, critical: false, counts: { pass: 0, fail: 0, warn: 1, skip: 0 }, verdicts: { connect: 'yes', locked: 'yes' } },
    results: [{ id: 'RS-04', status: 'warn', detail: 'a|b C:\\x\\|y', evidence: [] }] };
  assert.ok(renderMarkdown(report).includes('| a\\|b C:\\\\x\\\\\\|y |'));
});

test('failures are named after the problem, and only when it is certain', () => {
  for (const [id, c] of Object.entries(CHECKS)) if (c.critical || c.blocking) assert.ok(c.problem, `${id} needs a problem line`);
  assert.equal(titleOf({ id: 'LAB-01', status: 'fail' }), 'Accepts an expired token');
  assert.equal(titleOf({ id: 'LAB-01', status: 'fail', critical: false }), CHECKS['LAB-01'].title);
  assert.equal(titleOf({ id: 'LAB-01', status: 'pass' }), CHECKS['LAB-01'].title);
});
