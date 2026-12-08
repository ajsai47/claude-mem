#!/bin/bash
# Builds dist/mac/Claude-Mem-<version>-<build>.dmg: a compressed read-only (UDZO)
# image holding Claude-Mem.app and an Applications shortcut. Attach the DMG to a
# GitHub Release; cmem.ai/download and /api/download/mac pick up the newest one.
#
# Env (all optional):
#   CMEM_VERSION     default: the promoted release (releases/promoted-release.json)
#   CMEM_BUILD       default: commit count of this repo
#   DEVELOPER_ID     "Developer ID Application: …" identity. Without it the app is ad-hoc signed,
#                    which runs on this Mac but Gatekeeper blocks on other Macs.
#   NOTARY_PROFILE   notarytool keychain profile; with DEVELOPER_ID, notarizes and staples the DMG.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
OUT_DIR="$REPO/dist/mac"
APP_NAME="Claude-Mem"
BUNDLE_ID="ai.cmem.claude-mem"
MIN_MACOS="14.0"

VERSION="${CMEM_VERSION:-$(plutil -extract promotedVersion raw "$REPO/releases/promoted-release.json" 2>/dev/null || echo 0.0.0)}"
BUILD="${CMEM_BUILD:-$(git -C "$REPO" rev-list --count HEAD 2>/dev/null || date +%s)}"
DMG_NAME="$APP_NAME-$VERSION-$BUILD.dmg"

WORK="$(mktemp -d -t cmem-dmg)"
trap 'rm -rf "$WORK"' EXIT
STAGE="$WORK/stage"
APP="$STAGE/$APP_NAME.app"
mkdir -p "$STAGE" "$OUT_DIR"

echo "→ Compiling $APP_NAME.app ($VERSION, build $BUILD)"
osacompile -o "$APP" "$HERE/Claude-Mem.applescript"

PLIST="$APP/Contents/Info.plist"
plutil -replace CFBundleIdentifier -string "$BUNDLE_ID" "$PLIST"
plutil -replace CFBundleName -string "$APP_NAME" "$PLIST"
plutil -replace CFBundleShortVersionString -string "$VERSION" "$PLIST"
plutil -replace CFBundleVersion -string "$BUILD" "$PLIST"
plutil -replace LSMinimumSystemVersion -string "$MIN_MACOS" "$PLIST"
plutil -replace NSHumanReadableCopyright -string "© Claude-Mem" "$PLIST"

echo "→ Building the app icon from the logomark"
ICONSET="$WORK/AppIcon.iconset"
mkdir -p "$ICONSET"
BASE="$WORK/icon-1024.png"
swift "$HERE/make-icon.swift" "$REPO/docs/public/claude-mem-logomark.webp" "$BASE"
for s in 16 32 128 256 512; do
  sips -z $s $s "$BASE" --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
  sips -z $((s*2)) $((s*2)) "$BASE" --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/applet.icns"

echo "→ Signing the app"
if [[ -n "${DEVELOPER_ID:-}" ]]; then
  codesign --force --deep --options runtime --timestamp -s "$DEVELOPER_ID" "$APP"
else
  codesign --force --deep -s - "$APP"
  echo "  (ad-hoc signature: set DEVELOPER_ID to sign for other Macs)"
fi

ln -s /Applications "$STAGE/Applications"

echo "→ Creating $DMG_NAME"
OUT="$OUT_DIR/$DMG_NAME"
rm -f "$OUT"
hdiutil create -quiet -volname "$APP_NAME" -srcfolder "$STAGE" -fs HFS+ -format UDZO -imagekey zlib-level=9 -ov "$OUT"

if [[ -n "${DEVELOPER_ID:-}" ]]; then
  codesign --force --timestamp -s "$DEVELOPER_ID" "$OUT"
  if [[ -n "${NOTARY_PROFILE:-}" ]]; then
    echo "→ Notarizing"
    xcrun notarytool submit "$OUT" --keychain-profile "$NOTARY_PROFILE" --wait
    xcrun stapler staple "$OUT"
  fi
fi

SIZE=$(stat -f %z "$OUT")
SHA=$(shasum -a 256 "$OUT" | cut -d' ' -f1)
cat > "$OUT_DIR/latest.json" <<JSON
{
  "version": "$VERSION",
  "build": "$BUILD",
  "file": "$DMG_NAME",
  "sizeBytes": $SIZE,
  "sha256": "$SHA",
  "releasedAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "minMacOS": "$MIN_MACOS",
  "signed": $([[ -n "${DEVELOPER_ID:-}" ]] && echo true || echo false),
  "notarized": $([[ -n "${DEVELOPER_ID:-}" && -n "${NOTARY_PROFILE:-}" ]] && echo true || echo false)
}
JSON
echo "✓ $OUT ($SIZE bytes)"
