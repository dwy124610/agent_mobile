#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
bun run check
bun run test:browser
bun run pack:host
version=$(node -p 'require("./distribution/package.json").version')
package="agent-mobile-host-$version.tgz"
http_base=$(bun -e 'import { DEFAULT_RELAY_DOMAIN, normalizeRelayEndpoints } from "@agent-mobile/protocol"; console.log(normalizeRelayEndpoints(DEFAULT_RELAY_DOMAIN).httpBase)')
mkdir -p dist
site=$(mktemp -d dist/staging.XXXXXX)
mkdir "$site/releases"
cp packages/relay/site/index.html packages/relay/site/style.css packages/relay/site/site.js "$site/"
grep -Fq "$http_base/releases/$package" "$site/index.html" || { echo "Update release URL in packages/relay/site/index.html"; exit 1; }
cp "distribution/$package" "$site/releases/"
(cd "$site/releases" && shasum -a 256 "$package" > "$package.sha256")
sh scripts/smoke-install.sh "$site/releases/$package"
# Keep previous packages out of the public directory, even after an in-place upgrade.
if [ -d dist/release ]; then
  backup=$(mktemp -d dist/previous.XXXXXX)
  mv dist/release "$backup/"
fi
mv "$site" dist/release
