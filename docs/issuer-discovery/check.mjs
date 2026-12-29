// Pure string examples for the fixed cases in cases.json. No live issuer or SDK.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const cases=JSON.parse(readFileSync(new URL('cases.json',import.meta.url)));
const candidates=issuer=>{
  const {origin,pathname}=new URL(issuer);
  const path=pathname.replace(/\/$/,'');
  const oidc='/.well-known/openid-configuration';
  return [...new Set([origin+'/.well-known/oauth-authorization-server'+path,origin+oidc+path,origin+path+oidc])];
};
assert.equal(new Set(cases.map(row=>row.id)).size,7);
assert.equal(cases.length,7);
for(const {id,issuer,candidates:expected,expectedMetadataIssuer} of cases){
  assert.equal(new URL(issuer).hostname,'login.example');
  assert.deepEqual(candidates(issuer),expected,id);
  assert.equal(issuer,expectedMetadataIssuer,id);
  console.log('PASS',id,expected.length);
}
for(const id of ['tenant','nested']){
  const a=cases.find(c=>c.id===id);
  const b=cases.find(c=>c.id===id+'-slash');
  assert.equal(b.issuer,a.issuer+'/');
  assert.deepEqual(a.candidates,b.candidates);
}
