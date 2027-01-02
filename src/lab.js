// Lab mode: start a throwaway issuer, start your server pointed at it, scan, clean up.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { startIssuer } from './issuer.js';
import { scan } from './scan.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Stays below the range every OS hands out on its own, so nothing else gets the port before we use it.
export async function freePort() {
  for (;;) {
    const port = 20000 + Math.floor(Math.random() * 10000);
    const free = await new Promise((r) => { const s = createServer().once('error', () => r(false)).listen(port, '127.0.0.1', () => s.close(() => r(true))); });
    if (free) return port;
  }
}

async function answers(url, timeoutMs = 2000) {
  try {
    const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    r.body?.cancel().catch(() => {});
    return true;
  } catch { return false; }
}

// Variables the server under test gets. --env adds aliases for whatever names it already uses.
export function labEnv(issuer, target, audience, extra = {}) {
  const vars = {
    issuer: issuer.issuer,
    jwks: issuer.metadata.jwks_uri,
    introspection: issuer.metadata.introspection_endpoint,
    audience,
    url: target,
  };
  const env = {
    DOORMAN_ISSUER: vars.issuer,
    DOORMAN_JWKS_URI: vars.jwks,
    DOORMAN_INTROSPECTION_URL: vars.introspection,
    DOORMAN_AUDIENCE: vars.audience,
  };
  for (const [k, v] of Object.entries(extra)) {
    env[k] = v.replace(/\{(\w+)\}/g, (m, name) => {
      if (!(name in vars)) throw new Error(`Unknown placeholder ${m} in --env ${k}. Use one of ${Object.keys(vars).map((x) => `{${x}}`).join(', ')}.`);
      return vars[name];
    });
  }
  return env;
}

// Windows needs a shell to find npm.cmd and friends, so argv gets quoted into one command line there.
// Backslashes only need doubling in front of a quote, and that includes the closing one.
const doubleTail = (s) => { let i = s.length; while (s[i - 1] === '\\') i--; return s + s.slice(i); };
export const quoteWin = (a) => (/^[\w@%+=:,./\\-]+$/.test(a) ? a : `"${a.split('"').map(doubleTail).join('\\"')}"`);

function startServer(command, env, onLog) {
  const win = process.platform === 'win32';
  const line = typeof command === 'string' ? command : win ? command.map(quoteWin).join(' ') : null;
  const child = spawn(line ?? command[0], line ? [] : command.slice(1), {
    env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], shell: Boolean(line), detached: !win,
  });
  const state = { exited: null, log: '' };
  const keep = (b) => { state.log = (state.log + b).slice(-8000); onLog?.(String(b)); };
  child.stdout.on('data', keep);
  child.stderr.on('data', keep);
  child.on('error', (e) => { state.exited = e.message; });
  child.on('exit', (code, sig) => { state.exited ??= sig ? `signal ${sig}` : `exit code ${code}`; });
  // npm start and friends spawn children of their own, so stop the whole group.
  const signal = (sig) => {
    try { if (win) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); else process.kill(-child.pid, sig); } catch { /* already gone */ }
  };
  return {
    state,
    stop: async () => {
      if (!child.pid) return;
      signal('SIGTERM');
      for (let i = 0; i < 20 && state.exited === null; i++) await sleep(100);
      signal('SIGKILL');
    },
    killNow: () => signal('SIGKILL'),
  };
}

/**
 * @param {string} target  MCP endpoint of the server under test
 * @param {object} opts    command (string or argv), audience, scope, alg, env, issuerPort, issuerHost, issuerUrl,
 *                         waitMs, onReady({ env, issuer }), onServerLog, plus anything scan() takes
 */
export async function lab(target, opts = {}) {
  const { command, audience, scope, env = {}, alg, issuerPort = 0, issuerHost, issuerUrl, waitMs = 30000, onReady, onServerLog, ...scanOpts } = opts;
  if (issuerUrl && !issuerPort) throw new Error('--issuer-url needs --issuer-port too so the URL your server uses points at the port Doorman listens on.');
  let url;
  try { url = new URL(target); } catch { throw new Error(`Not a valid URL: ${target}`); }
  const mustBeFree = async () => {
    if (command && await answers(url.href)) throw new Error(`Something is already answering at ${target}. Stop it first so Doorman tests the server it starts.`);
  };
  await mustBeFree();

  const targetPort = Number(url.port) || (url.protocol === 'https:' ? 443 : 80);
  if (issuerPort === targetPort) throw new Error(`--issuer-port is the same port as your server (${targetPort}). Pick another one.`);
  const newIssuer = () => startIssuer({ port: issuerPort, host: issuerHost, publicUrl: issuerUrl, alg });
  let issuer = await newIssuer();
  // The OS picks this port and nothing stops it from picking yours. The first one stays open until the second has its own.
  if (issuer.port === targetPort) { const other = await newIssuer(); await issuer.close(); issuer = other; }
  let server = null;
  const bail = () => { server?.killNow(); process.exit(130); };
  process.once('SIGINT', bail);
  process.once('SIGTERM', bail);
  try {
    const vars = labEnv(issuer, target, audience || target, env);
    onReady?.({ env: vars, issuer: issuer.issuer });
    await mustBeFree(); // again, since starting the login server gave something else time to move in
    if (command) server = startServer(command, vars, onServerLog);

    const deadline = Date.now() + waitMs;
    const tail = () => (server?.state.log.trim() ? `\n\nLast output from your server:\n${server.state.log.trim().split('\n').slice(-15).join('\n')}` : '');
    while (!await answers(url.href)) {
      if (server?.state.exited) throw new Error(`Your server stopped before it answered (${server.state.exited}).${tail()}`);
      if (Date.now() > deadline) throw new Error(`Nothing answered at ${target} within ${Math.round(waitMs / 1000)}s.${tail()}`);
      await sleep(200);
    }
    // Something answers, but is it the server we started? If ours died because the port was taken we'd be grading a stranger.
    const checkItsOurs = async () => {
      const died = server?.state.exited;
      if (!died || died === 'exit code 0') return; // launchers like docker compose up -d exit 0 and leave the server running
      if (/EADDRINUSE|address (is )?already in use|only one usage of each socket/i.test(server.state.log) || await answers(url.href)) {
        throw new Error(`Your server stopped (${died}) and something else is answering at ${target}, so there's nothing of yours to test. Free up that port and try again.${tail()}`);
      }
    };
    await checkItsOurs();
    const report = await scan(target, { delayMs: 0, ...scanOpts, lab: { ...issuer, audience, scope } });
    await checkItsOurs();
    return report;
  } finally {
    process.off('SIGINT', bail);
    process.off('SIGTERM', bail);
    await server?.stop();
    await issuer.close();
  }
}
