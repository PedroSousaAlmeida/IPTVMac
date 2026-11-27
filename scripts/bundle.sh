#!/usr/bin/env bash
# Gera build/IPTVMac.app a partir do executável SwiftPM (não precisa de Xcode).
set -euo pipefail
cd "$(dirname "$0")/.."
swift build -c release
APP=build/IPTVMac.app
rm -rf "$APP"; mkdir -p "$APP/Contents/MacOS"
cp .build/release/IPTVMac "$APP/Contents/MacOS/"
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>IPTVMac</string>
  <key>CFBundleIdentifier</key><string>com.local.IPTVMac</string>
  <key>CFBundleExecutable</key><string>IPTVMac</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsArbitraryLoads</key><true/></dict>
</dict></plist>
PLIST
codesign --force --sign - "$APP"
echo "OK: $APP  (abrir com: open $APP)"
