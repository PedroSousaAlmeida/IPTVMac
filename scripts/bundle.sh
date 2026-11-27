#!/usr/bin/env bash
# Gera build/IPTVMac.app a partir do executável SwiftPM (não precisa de Xcode).
set -euo pipefail
cd "$(dirname "$0")/.."
# O player usa a libmpv do Homebrew (não empacotada no .app): a máquina precisa de `brew install mpv`.
# Prefixo: HOMEBREW_PREFIX, senão `brew --prefix`, senão /opt/homebrew (Apple Silicon; Intel é /usr/local).
# Exportado para o Package.swift usar o mesmo (ele não pode rodar o brew).
if [ -z "${HOMEBREW_PREFIX:-}" ]; then
  HOMEBREW_PREFIX="$(brew --prefix 2>/dev/null || true)"
fi
export HOMEBREW_PREFIX="${HOMEBREW_PREFIX:-/opt/homebrew}"
if [ ! -f "$HOMEBREW_PREFIX/include/mpv/client.h" ] || [ ! -e "$HOMEBREW_PREFIX/opt/mpv/lib/libmpv.2.dylib" ]; then
  echo "ERRO: libmpv não encontrada em $HOMEBREW_PREFIX. Instale com: brew install mpv" >&2
  echo "      (Homebrew em outro lugar? Rode com HOMEBREW_PREFIX=/caminho ./scripts/bundle.sh)" >&2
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
# CODESIGN_IDENTITY escolhe a identidade (ex.: CODESIGN_IDENTITY="Minha Identidade" ./scripts/bundle.sh).
# Sem ela: o certificado local "IPTVMac Local Signing" se existir (ver docs/DECISOES.md), senão ad-hoc.
IDENTITY="${CODESIGN_IDENTITY:-}"
if [ -z "$IDENTITY" ] && security find-identity -v -p codesigning 2>/dev/null | grep -q "IPTVMac Local Signing"; then
  IDENTITY="IPTVMac Local Signing"
fi
codesign --force --sign "${IDENTITY:--}" "$APP"
echo "OK: $APP  (abrir com: open $APP)"
