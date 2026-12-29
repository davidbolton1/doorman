#!/usr/bin/env bash
# Install into a disposable directory. No server, tenant or app credentials needed.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
cp "$here"/{package.json,capture.mjs,replay.rb,review.mjs} "$work/"
cp "$here/../cases.json" "$work/"
cd "$work"
node --version
ruby --version
npm install --ignore-scripts --no-fund --no-audit
npm ls --depth=0
for v in 1.14.0 1.15.0; do
  gem fetch mcp -v "$v" --clear-sources --source https://rubygems.org
  ruby -rdigest - "mcp-$v.gem" <<'RUBY'
expected = {
  "mcp-1.14.0.gem" => "957baa22ead8a9cfd05bb9e27d1be2f1208804f24ee876ed96bad7884c4a3674",
  "mcp-1.15.0.gem" => "167896434b0ef508caaad24002661bf48ad7196f84695c8f8fb9b65ef58c3f42"
}
name = ARGV.fetch(0)
abort "Unexpected package: #{name}" unless Digest::SHA256.file(name).hexdigest == expected.fetch(name)
RUBY
  gem unpack "mcp-$v.gem"
done

# Discovery starts here. All responses come from the in-process router or a local fixture.
node capture.mjs > hono.json
for v in 1.14.0 1.15.0; do
  ruby -I "mcp-$v/lib" replay.rb "$v"
done
node review.mjs
