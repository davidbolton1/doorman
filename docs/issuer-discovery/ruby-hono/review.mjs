import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const all = ['1.14.0', '1.15.0'].flatMap(v =>
  JSON.parse(readFileSync('results-' + v + '.json', 'utf8')));
const key = r => [r.hono, r.ruby_sdk, r.id, r.target].join(' ');
assert.equal(new Set(all.map(key)).size, 80);
for (const prev of all.filter(r => r.hono === '0.4.4')) {
  const next = all.find(r => key(r) === key({ ...prev, hono: '0.4.5' }));
  assert.equal(prev.reached_callback, next.reached_callback);
  assert.deepEqual([prev.calls[0], ...prev.calls.slice(2)], next.calls);
}
for (const before of all.filter(r => r.ruby_sdk === '1.14.0')) {
  const after = all.find(r => key(r) === key({ ...before, ruby_sdk: '1.15.0' }));
  if (before.reached_callback) assert.deepEqual(before.calls, after.calls);
  assert.ok(after.reached_callback);
}
console.log('All 80 combinations verified. Exactly one fewer request in all 40 Hono pairs.');
console.log(JSON.stringify(all.filter(r => r.id === 'nested-slash' &&
  r.target.endsWith('store/.well-known/openid-configuration')), null, 2));
