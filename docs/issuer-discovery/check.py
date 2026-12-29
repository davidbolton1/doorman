"""Offline comparison for the seven illustrative inputs, using the Python standard library."""
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit
import json
import unittest

cases = json.loads(Path(__file__).with_name('cases.json').read_text(encoding='utf8'))


def candidate_urls(issuer):
    parts = urlsplit(issuer)
    prefix = parts.path.removesuffix('/')
    paths = ['/.well-known/oauth-authorization-server' + prefix,
             '/.well-known/openid-configuration' + prefix]
    if prefix:
        paths.append(prefix + '/.well-known/openid-configuration')
    return [urlunsplit((parts.scheme, parts.netloc, path, '', '')) for path in paths]


class DiscoveryExamples(unittest.TestCase):
    def test_examples(self):
        self.assertEqual(len(cases), 7)
        for row in cases:
            with self.subTest(case=row['id']):
                self.assertEqual(urlsplit(row['issuer']).hostname, 'login.example')
                self.assertEqual(row['issuer'], row['expectedMetadataIssuer'])
                self.assertEqual(candidate_urls(row['issuer']), row['candidates'])

    def test_preserve_issuer(self):
        by_id = {row['id']: row for row in cases}
        for key in ('tenant', 'nested'):
            a, b = by_id[key], by_id[key + '-slash']
            self.assertNotEqual(a['issuer'], b['issuer'])
            self.assertEqual(a['candidates'], b['candidates'])


if __name__ == '__main__':
    unittest.main()
