#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p node_modules/.cache/potok-arm64
cache="$PWD/node_modules/.cache/potok-arm64"
if [ ! -f "$cache/node.tgz" ]; then
  curl -fSsL --max-time 180 --retry 2 https://nodejs.org/dist/v24.24.0/node-v24.24.0-darwin-arm64.tar.gz -o "$cache/node.tgz"
fi
(cd "$cache" && echo 'a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14  node.tgz' | shasum -a 256 -c - &&
 tar xzf node.tgz --strip-components 1 node-v24.24.0-darwin-arm64/bin/node node-v24.24.0-darwin-arm64/LICENSE)
codesign --verify --strict "$cache/bin/node"
stage=$(mktemp -d "$cache/stage.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
app="$stage/Flockwork.app"
resources="$app/Contents/Resources"
mkdir -p "$resources/server" "$app/Contents/MacOS"
cp Flockwork.app/Contents/Info.plist "$app/Contents/"
cp Flockwork.app/Contents/Resources/Flockwork.icns "$resources/"
cp Flockwork.app/Contents/MacOS/Flockwork Flockwork.app/Contents/MacOS/Vault "$cache/bin/node" "$app/Contents/MacOS/"
cp "$cache/LICENSE" "$resources/LICENSE-node.txt"
cp -R dist "$resources/"
cp -R server/skills "$resources/server/"
node_modules/.bin/esbuild server/index.mjs --platform=node --target=node24 --bundle --format=esm --external:vite \
  --banner:js='import {createRequire as createBundleRequire} from "node:module";const require=createBundleRequire(import.meta.url);' \
  --legal-comments=inline --outfile="$resources/server/index.mjs"
node macos/notices.mjs > "$resources/Notices.txt"
codesign --force --sign - "$app"
codesign --verify --deep --strict "$app"
"$app/Contents/MacOS/Flockwork" --check
ditto -c -k --norsrc --keepParent "$app" "$stage/Flockwork-Mac-arm64.zip"
output="${POTOK_OUTPUT:-.}"
mkdir -p "$output"
mv "$stage/Flockwork-Mac-arm64.zip" "$output/"
(cd "$output" && shasum -a 256 Flockwork-Mac-arm64.zip > Flockwork-Mac-arm64.zip.sha256)
