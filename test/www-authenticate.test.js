import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseWwwAuthenticate, bearerChallenge } from '../src/www-authenticate.js';

test('spec example challenge', () => {
  const c = bearerChallenge('Bearer resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource",\n                         scope="files:read"');
  assert.equal(c.params.resource_metadata, 'https://mcp.example.com/.well-known/oauth-protected-resource');
  assert.equal(c.params.scope, 'files:read');
});

test('bare Bearer', () => {
  assert.deepEqual(parseWwwAuthenticate('Bearer'), [{ scheme: 'Bearer', params: {} }]);
});

test('escaped quotes and unquoted tokens', () => {
  const c = bearerChallenge('Bearer error=invalid_token, error_description="a \\"quoted\\" thing"');
  assert.equal(c.params.error, 'invalid_token');
  assert.equal(c.params.error_description, 'a "quoted" thing');
});

test('multiple challenges, Bearer not first', () => {
  const all = parseWwwAuthenticate('Basic realm="r", Bearer scope="a b", resource_metadata="https://x/y"');
  assert.equal(all.length, 2);
  assert.equal(bearerChallenge('Basic realm="r", Bearer scope="a b"').params.scope, 'a b');
});

test('token68 challenge before Bearer', () => {
  const all = parseWwwAuthenticate('Negotiate dXNlcj1wYXNz==, Bearer error="invalid_token"');
  assert.equal(all[0].token68, 'dXNlcj1wYXNz==');
  assert.equal(all[1].params.error, 'invalid_token');
});

test('case-insensitive scheme and param names', () => {
  assert.equal(bearerChallenge('bearer Resource_Metadata="https://x"').params.resource_metadata, 'https://x');
});

test('empty and missing headers', () => {
  assert.deepEqual(parseWwwAuthenticate(''), []);
  assert.equal(bearerChallenge(null), null);
});
