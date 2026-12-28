#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
app="Flockwork.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
mkdir "$stage/Flockwork.iconset"
swift macos/Icon.swift "$stage/Flockwork.iconset"
iconutil -c icns "$stage/Flockwork.iconset" -o "$app/Contents/Resources/Flockwork.icns"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
<key>CFBundleExecutable</key><string>Flockwork</string>
<key>CFBundleIdentifier</key><string>local.potok.workspace</string>
<key>CFBundleDevelopmentRegion</key><string>en</string>
<key>CFBundleDisplayName</key><string>Flockwork</string>
<key>CFBundleName</key><string>Flockwork</string>
<key>CFBundleIconFile</key><string>Flockwork.icns</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>10</string>
<key>CFBundleURLTypes</key>
<array>
  <dict>
    <key>CFBundleURLName</key><string>local.potok.workspace.invitation</string>
    <key>CFBundleTypeRole</key><string>Viewer</string>
    <key>CFBundleURLSchemes</key><array><string>potok-workspace</string></array>
  </dict>
</array>
<key>LSUIElement</key><true/>
</dict>
</plist>
PLIST
plutil -insert CFBundleShortVersionString -string "$(node -p "require('./package.json').version")" "$app/Contents/Info.plist"
swiftc -target arm64-apple-macos14.0 macos/Flockwork.swift -o "$app/Contents/MacOS/Flockwork"
swiftc -target arm64-apple-macos14.0 macos/Vault.swift -o "$app/Contents/MacOS/Vault"
codesign --force --sign - "$app/Contents/MacOS/Vault"
codesign --force --sign - "$app"
