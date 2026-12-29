import assert from 'node:assert/strict';
import test from 'node:test';
import { discoveryTests } from './replay.mjs';

// Replace this example with your client. Each run starts without cached metadata.
async function discover(issuer, fetchFn) {
  const { origin, pathname } = new URL(issuer);
  const path = pathname.replace(/\/$/, '');
  const openid = '/.well-known/openid-configuration';
  const urls = [
    origin + '/.well-known/oauth-authorization-server' + path,
    origin + openid + path,
  ];
  if (path) urls.push(origin + path + openid);

  for (const url of urls) {
    const response = await fetchFn(url);
    if (response.status === 404) continue;
    if (!response.ok) throw new Error('Discovery failed');
    const document = await response.json();
    if (document.issuer !== issuer) throw new Error('Issuer mismatch');
    return document;
  }
}

const tests = [...discoveryTests()];
for (const { name, run } of tests) {
  test(name, () => run(discover));
}

test('seven issuers with one response per distinct location', () => {
  assert.equal(tests.length, 20);
  assert.equal(new Set(tests.map(t => t.name)).size, 20);
});

test('returning the issuer without its final slash fails', async () => {
  const row = tests.find(t => t.name.startsWith('tenant-slash '));
  await assert.rejects(row.run(async (issuer, fetchFn) => {
    const doc = await discover(issuer, fetchFn);
    return { ...doc, issuer: doc.issuer.slice(0, -1) };
  }), { code: 'ERR_ASSERTION' });
});

test('an extra request fails even when the issuer matches', async () => {
  await assert.rejects(tests[0].run(async (issuer, fetchFn) => {
    await fetchFn(new URL('/extra', issuer));
    return discover(issuer, fetchFn);
  }), { code: 'ERR_ASSERTION' });
});

test('a cached issuer cannot pass without fetching the document', async () => {
  await assert.rejects(tests[0].run(async issuer => ({ issuer })), { code: 'ERR_ASSERTION' });
});

test('request objects and URL objects work too', async () => {
  for (const { run } of tests) {
    await run((issuer, fetchFn) => discover(issuer, url => fetchFn(new Request(url))));
    await run((issuer, fetchFn) => discover(issuer, url => fetchFn(new URL(url), { method: 'get' })));
  }
});

test('starting with the second URL fails even when it answers', async () => {
  const row = tests.find(t => t.name === 'host with metadata at /.well-known/openid-configuration');
  await assert.rejects(row.run(async (issuer, fetchFn) => {
    const response = await fetchFn(issuer + '/.well-known/openid-configuration');
    return response.json();
  }), { code: 'ERR_ASSERTION' });
});
