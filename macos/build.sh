#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
app="Поток.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
mkdir "$stage/Potok.iconset"
swift macos/Icon.swift "$stage/Potok.iconset"
iconutil -c icns "$stage/Potok.iconset" -o "$app/Contents/Resources/Potok.icns"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
<key>CFBundleExecutable</key><string>Potok</string>
<key>CFBundleIdentifier</key><string>local.potok.workspace</string>
<key>CFBundleName</key><string>Поток</string>
<key>CFBundleIconFile</key><string>Potok.icns</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>5</string>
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
swiftc -target arm64-apple-macos14.0 macos/Potok.swift -o "$app/Contents/MacOS/Potok"
swiftc -target arm64-apple-macos14.0 macos/Vault.swift -o "$app/Contents/MacOS/Vault"
codesign --force --sign - "$app/Contents/MacOS/Vault"
codesign --force --sign - "$app"
