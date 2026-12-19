#!/bin/sh
# Stage only an already signed, accepted APK; this script never handles a signing key.
set -eu
cd "$(dirname "$0")/.."
test "$#" = 1 || { echo "Usage: AM_ANDROID_CERT_SHA256=<approved certificate> AM_ANDROID_BUILD_TOOLS=<path> $0 /path/to/verified.apk" >&2; exit 2; }
: "${AM_ANDROID_CERT_SHA256:?Specify the approved Android signing certificate fingerprint}"
: "${AM_ANDROID_BUILD_TOOLS:?Specify the Android SDK build-tools directory}"
apk=$1
case "$apk" in /*) ;; *) echo 'Use the absolute path to the verified APK.' >&2; exit 2;; esac
test -s "$apk"
version=$(bun -p 'require("./apps/mobile/app.json").expo.version')
code=$(bun -p 'require("./apps/mobile/app.json").expo.android.versionCode')
package=$(bun -p 'require("./apps/mobile/app.json").expo.android.package')
expected=$(printf '%s' "$AM_ANDROID_CERT_SHA256" | tr 'A-F' 'a-f' | tr -d ':')
printf '%s\n' "$expected" | grep -Eq '^[0-9a-f]{64}$' || { echo 'Expected SHA-256 certificate fingerprint.' >&2; exit 2; }
stage="dist/mobile-local"; mkdir -p "$stage"
name="agent-mobile-$version-$code.apk"
tmp=$(mktemp -d "$stage/.staging.XXXXXX")
trap 'rm -rf "$tmp"' EXIT HUP INT TERM
cp "$apk" "$tmp/$name"
certs=$("$AM_ANDROID_BUILD_TOOLS/apksigner" verify --print-certs "$tmp/$name")
actual=$(printf '%s\n' "$certs" | awk '/^Signer #[0-9]+ certificate SHA-256 digest: / { print $NF }')
test "$actual" = "$expected" || { echo 'Unexpected signer or multiple signing identities.' >&2; exit 1; }
badging=$("$AM_ANDROID_BUILD_TOOLS/aapt" dump badging "$tmp/$name")
printf '%s\n' "$badging" | grep -Fq "package: name='$package' versionCode='$code' versionName='$version'" || {
  echo 'APK package or version does not match apps/mobile/app.json.' >&2; exit 1;
}
shasum -a 256 "$tmp/$name" | awk '{print $1}' >"$tmp/$name.sha256"
mv "$tmp/$name" "$stage/$name"
mv "$tmp/$name.sha256" "$stage/$name.sha256"
printf '%s  %s\n' "$(cat "$stage/$name.sha256")" "$name"
