#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
bun run check
bun run test:browser
bun run pack:host
version=$(node -p 'require("./distribution/package.json").version')
package="agent-mobile-host-$version.tgz"
site=dist/release
mkdir -p "$site/releases"
cp packages/relay/site/index.html packages/relay/site/style.css packages/relay/site/site.js "$site/"
grep -Fq "$package" "$site/index.html" || { echo "Update release URL in packages/relay/site/index.html"; exit 1; }
cp "distribution/$package" "$site/releases/"
(cd "$site/releases" && shasum -a 256 "$package" > "$package.sha256")
sh scripts/smoke-install.sh "$site/releases/$package"
