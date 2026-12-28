#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
shasum -a 256 -c Flockwork-Mac-arm64.zip.sha256
ditto -x -k Flockwork-Mac-arm64.zip "$dir"
app="$dir/Flockwork.app"
codesign --verify --deep --strict "$app"
test "$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")" = "$(node -p "require('./package.json').version")"
test "$(plutil -extract CFBundleDisplayName raw "$app/Contents/Info.plist")" = "Flockwork"
test -s "$app/Contents/Resources/Flockwork.icns"
for skill in server/skills/*/SKILL.md; do
  cmp "$skill" "$app/Contents/Resources/$skill"
done
if find "$dir" \( -name 'project-files' -o -name '.data' -o -name 'workspace.json*' -o -name '*.potok' -o -name '.env*' -o -name '.git' -o -name '.openai' -o -name '*.pem' -o -name '*.p12' -o -name '*.key' \) | grep -q . ;then exit 1; fi
"$app/Contents/MacOS/Flockwork" --check
TEST_BUNDLE="$app/Contents" node tests/boards.mjs
TEST_BUNDLE="$app/Contents" node tests/transfer.mjs
TEST_BUNDLE="$app/Contents" node tests/ui.mjs
TEST_BUNDLE="$app/Contents" node tests/specialists-ui.mjs
TEST_BUNDLE="$app/Contents" node tests/online-ui.mjs
