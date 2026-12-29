// Feed the SDK real responses from Hono's in-process router. No sockets or credentials.
import assert from 'node:assert/strict';
import { discoverOAuthProtectedResourceMetadata, extractWWWAuthenticateParams } from '@modelcontextprotocol/sdk/client/auth.js';
import { Hono } from 'hono';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const cases = JSON.parse(readFileSync('cases.json', 'utf8'));
const resource = 'https://api.example/mcp';
const advertised = 'https://api.example/.well-known/oauth-protected-resource';
const rows = [];
assert.equal(cases.length, 7);
assert.equal(new Set(cases.map(row => row.id)).size, 7);

for (const [alias, version] of [['hono044', '0.4.4'], ['hono045', '0.4.5']]) {
  assert.equal(require(alias + '/package.json').version, version);
  const { simpleMcpAuthRouter, bearerAuth } = await import(alias + '/auth');
  const found = { advertised: 0, noHint: 0 };
  for (const { id, issuer } of cases) {
    const app = new Hono();
    app.route('/', simpleMcpAuthRouter({ issuer, resourceServerUrl: new URL(resource) }));
    app.use('/mcp', bearerAuth({ verifyToken: () => false }));
    const response = await app.request(resource, { method: 'POST' });
    assert.equal(response.status, 401);
    const challenge = response.headers.get('WWW-Authenticate');
    assert.ok(challenge?.includes('resource_metadata="' + advertised + '"'));
    const documents = {};
    for (const url of [advertised, advertised + '/mcp']) {
      const result = await app.request(url);
      const status = result.status;
      const body = await result.text();
      assert.equal(status, version === '0.4.4' && url === advertised ? 404 : 200);
      if (status === 200) {
        const doc = JSON.parse(body);
        assert.equal(doc.resource, resource);
        assert.deepEqual(doc.authorization_servers, [issuer]);
      }
      documents[url] = { status, body };
    }
    const { resourceMetadataUrl } = extractWWWAuthenticateParams(response);
    assert.equal(resourceMetadataUrl?.href, advertised);
    // Control: no hint. The same helper starts with the path-specific URL.
    for (const hint of [resourceMetadataUrl, undefined]) {
      const calls = [];
      const read = async url => {
        calls.push(String(url));
        return app.request(String(url));
      };
      const lookup = discoverOAuthProtectedResourceMetadata(resource, { resourceMetadataUrl: hint }, read);
      if (hint && version === '0.4.4') {
        await assert.rejects(lookup, /does not implement OAuth 2.0 Protected Resource Metadata/);
      } else {
        const doc = await lookup;
        found[hint ? 'advertised' : 'noHint']++;
        assert.equal(doc.resource, resource);
        assert.deepEqual(doc.authorization_servers, [issuer]);
      }
      assert.deepEqual(calls, [hint ? advertised : advertised + '/mcp']);
    }
    rows.push({ version, id, resource, challenge, documents });
  }
  console.error(`TypeScript SDK 1.32.2, @hono/mcp ${version}: ${found.advertised}/${cases.length} with advertised URL, ${found.noHint}/${cases.length} without hint`);
}
assert.equal(rows.length, 14);
console.log(JSON.stringify(rows));
