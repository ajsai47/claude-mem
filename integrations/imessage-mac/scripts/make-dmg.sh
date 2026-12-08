#!/usr/bin/env bash
# Packages build/Claude-Mem Messages.app (from build-app.sh) as build/Claude-Mem-Messages.dmg:
# the app next to an Applications shortcut, ready to drag and drop.
# SIGN_IDENTITY (Developer ID) signs the disk image. NOTARY_PROFILE, a notarytool
# keychain profile (NOTARY_KEYCHAIN if it is not in the default keychain), notarizes
# and staples the app and the disk image, and rebuilds the zip from the stapled app.
set -euo pipefail

cd "$(dirname "$0")/.."
NAME="Claude-Mem Messages"
APP="build/$NAME.app"
ZIP="build/Claude-Mem-Messages.zip"
DMG="build/Claude-Mem-Messages.dmg"
IDENTITY="${SIGN_IDENTITY:--}"
test -d "$APP" || { echo "Run scripts/build-app.sh first" >&2; exit 1; }

notarize() {
  xcrun notarytool submit "$1" --keychain-profile "$NOTARY_PROFILE" \
    ${NOTARY_KEYCHAIN:+--keychain "$NOTARY_KEYCHAIN"} --wait
}

if [[ -n "${NOTARY_PROFILE:-}" ]]; then
  test "$IDENTITY" != - || { echo "Notarization needs a Developer ID SIGN_IDENTITY" >&2; exit 1; }
  notarize "$ZIP"
  xcrun stapler staple "$APP"
  rm -f "$ZIP"
  (cd build && ditto -c -k --keepParent "$NAME.app" "$(basename "$ZIP")")
fi

stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
ditto "$APP" "$stage/$NAME.app"
ln -s /Applications "$stage/Applications"

rm -f "$DMG"
# hdiutil occasionally reports "Resource busy" on CI runners; a retry succeeds.
for attempt in 1 2 3; do
  hdiutil create -volname "$NAME" -srcfolder "$stage" -fs APFS -format UDZO -ov "$DMG" && break
  test "$attempt" -lt 3 || exit 1
  sleep 5
done

if [[ "$IDENTITY" != - ]]; then
  codesign --force --timestamp --sign "$IDENTITY" "$DMG"
fi
if [[ -n "${NOTARY_PROFILE:-}" ]]; then
  notarize "$DMG"
  xcrun stapler staple "$DMG"
  spctl --assess --type open --context context:primary-signature --verbose "$DMG"
fi
echo "Built $DMG"
