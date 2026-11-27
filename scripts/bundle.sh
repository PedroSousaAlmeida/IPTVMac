#!/usr/bin/env bash
# Gera build/IPTVMac.app a partir do executável SwiftPM (não precisa de Xcode).
set -euo pipefail
cd "$(dirname "$0")/.."
# O player usa a libmpv do Homebrew (não empacotada no .app): a máquina precisa de `brew install mpv`.
if [ ! -f /opt/homebrew/include/mpv/client.h ] || [ ! -e /opt/homebrew/opt/mpv/lib/libmpv.2.dylib ]; then
  echo "ERRO: libmpv não encontrada. Instale com: brew install mpv" >&2
  exit 1
fi
swift build -c release
APP=build/IPTVMac.app
rm -rf "$APP"; mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp .build/release/IPTVMac "$APP/Contents/MacOS/"
# Ícone: gerado por `swift scripts/make-icon.swift` (desenho em código, reproduzível).
cp Resources/AppIcon.icns "$APP/Contents/Resources/"
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>IPTVMac</string>
  <key>CFBundleIdentifier</key><string>com.local.IPTVMac</string>
  <key>CFBundleExecutable</key><string>IPTVMac</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsArbitraryLoads</key><true/></dict>
</dict></plist>
PLIST
# Assinatura estável (mesma identidade a cada build) faz o Keychain lembrar o "Sempre Permitir".
# Sem o certificado local "IPTVMac Local Signing" (ver docs/DECISOES.md), cai para ad-hoc.
if security find-identity -v -p codesigning 2>/dev/null | grep -q "IPTVMac Local Signing"; then
  codesign --force --sign "IPTVMac Local Signing" "$APP"
else
  codesign --force --sign - "$APP"
fi
echo "OK: $APP  (abrir com: open $APP)"
