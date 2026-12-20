// Builds real MCP servers out of the exact snippets in src/recipes.js, then scans them in lab mode.
// The correct version must come back clean. The same server minus its audience check must get caught.
//   node integration/run.js [--python path/to/python]
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { RECIPES } from '../src/recipes.js';
import { lab } from '../src/lab.js';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '.generated');
mkdirSync(out, { recursive: true });
const pyFlag = process.argv.indexOf('--python');
const python = pyFlag === -1 ? 'python3' : process.argv[pyFlag + 1];

const part = (name, sdk) => RECIPES[name].code[sdk];
const freePort = () => new Promise((r) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });

const SERVERS = [
  {
    sdk: 'TypeScript SDK v2', file: 'typescript.mjs', run: (f) => [process.execPath, f],
    noAudience: ['        audience: RESOURCE.href,\n', ''],
    build: () => `import { createMcpExpressApp } from '@modelcontextprotocol/express';
import { NodeStreamableHTTPServerTransport } from '@modelcontextprotocol/node';
import { McpServer } from '@modelcontextprotocol/server';

const app = createMcpExpressApp();
const handler = async (req, res) => {
  const server = new McpServer({ name: 'integration', version: '1.0.0' });
  server.registerTool('ping', { description: 'Says pong' }, async () => ({ content: [{ type: 'text', text: 'pong' }] }));
  const transport = new NodeStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
};
${part('verify', 'TypeScript SDK v2')}
${part('metadata', 'TypeScript SDK v2')}
${part('challenge', 'TypeScript SDK v2')}
app.listen(Number(process.env.PORT), '127.0.0.1');
`,
  },
  {
    sdk: 'Python SDK v2', file: 'python_sdk.py', run: (f) => [python, f],
    noAudience: ['                audience=RESOURCE,\n                options={"require": ["exp", "iss", "aud"]},', '                options={"verify_aud": False},'],
    build: () => `import os
${part('verify', 'Python SDK v2')}
${part('challenge', 'Python SDK v2')}


@mcp.tool()
def ping() -> str:
    return "pong"


mcp.run(transport="streamable-http", host="127.0.0.1", port=int(os.environ["PORT"]))
`,
  },
  {
    sdk: 'FastMCP', file: 'fastmcp_server.py', run: (f) => [python, f],
    noAudience: ['    audience="https://mcp.example.com/mcp",  # optional in FastMCP, so easy to forget\n', ''],
    build: () => `import os
${part('verify', 'FastMCP')}
${part('challenge', 'FastMCP')}


@mcp.tool
def ping() -> str:
    return "pong"


mcp.run(transport="http", host="127.0.0.1", port=int(os.environ["PORT"]), path="/mcp")
`,
  },
];

let bad = 0;
for (const s of SERVERS) {
  for (const broken of [false, true]) {
    const [port, issuerPort] = [await freePort(), await freePort()];
    const origin = `http://127.0.0.1:${port}`;
    let code = s.build();
    if (broken) {
      if (!code.includes(s.noAudience[0])) throw new Error(`${s.sdk}: the snippet changed, so update noAudience`);
      code = code.replace(...s.noAudience);
    }
    code = code
      .replaceAll('/.well-known/jwks.json', '/jwks')
      .replaceAll('https://your-issuer.example.com', `http://127.0.0.1:${issuerPort}`)
      .replaceAll('https://mcp.example.com', origin);
    const file = join(out, `${broken ? 'no_audience_' : ''}${s.file}`);
    writeFileSync(file, code);
    const name = `${s.sdk}${broken ? ' without an audience check' : ''}`.padEnd(46);
    try {
      const r = await lab(`${origin}/mcp`, { command: s.run(file), env: { PORT: String(port) }, issuerPort, waitMs: 60000 });
      const fails = r.results.filter((x) => x.status === 'fail').map((x) => x.id);
      const want = broken ? ['LAB-07', 'AUTH-03'] : [];
      const ok = !r.setupProblem && JSON.stringify(fails) === JSON.stringify(want);
      if (!ok) bad++;
      const warns = r.results.filter((x) => x.status === 'warn').map((x) => x.id);
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} grade ${r.score.grade}  failed: ${fails.join(', ') || 'none'}${warns.length ? `  warned: ${warns.join(', ')}` : ''}${r.setupProblem ? `\n     ${r.setupProblem}` : ''}`);
    } catch (e) { bad++; console.log(`FAIL ${name} ${e.message}`); }
  }
}
process.exit(bad ? 1 : 0);
