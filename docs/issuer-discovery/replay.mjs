// Node 20+. Copy this file and cases.json together. Supply your client's discovery function.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const cases = JSON.parse(readFileSync(new URL('./cases.json', import.meta.url), 'utf8'));

function metadata(issuer) {
  const { origin } = new URL(issuer);
  return {
    issuer,
    authorization_endpoint: origin + '/authorize',
    token_endpoint: origin + '/token',
    response_types_supported: ['code'],
    jwks_uri: origin + '/jwks',
    subject_types_supported: ['public'],
    id_token_signing_alg_values_supported: ['RS256'],
    code_challenge_methods_supported: ['S256'],
  };
}

export function* discoveryTests() {
  for (const { id, issuer, candidates, expectedMetadataIssuer } of cases) {
    for (const [index, target] of candidates.entries()) {
      const name = id + ' with metadata at ' + new URL(target).pathname;
      yield {
        name,
        async run(discover) {
          const requests = [];
          const fetchFn = async (input, init) => {
            const url = input instanceof Request ? input.url : String(input);
            const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
            const isGet = String(method).toUpperCase() === 'GET';
            const position = candidates.indexOf(url);
            const label = position < 0 ? 'other URL' : position + 1;
            requests.push(isGet ? label : 'other method');
            if (!isGet || url !== target) return new Response(null, { status: 404 });
            return Response.json(metadata(expectedMetadataIssuer));
          };

          const result = await discover(issuer, fetchFn);
          const expectedRequests = candidates.slice(0, index + 1).map((_, i) => i + 1);
          assert.deepEqual(
            { returnedExpectedIssuer: result?.issuer === expectedMetadataIssuer, requests },
            { returnedExpectedIssuer: true, requests: expectedRequests },
          );
        },
      };
    }
  }
}
