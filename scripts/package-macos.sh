#!/bin/sh
# Build Aed.app with `nsh package`, install it to /Applications and write the
# release archives (DESIGN.md「打包与安装」). Opening files from Finder, the
# document types, aed:// links and the quit guard are all in the app itself
# (nsh.json `fileTypes` / `schemes`, App.tsx); nothing is added to the bundle.
#
#   sh scripts/package-macos.sh                 build, test, install, archive
#   sh scripts/package-macos.sh --set-default   also make Aed the default app
#                                               for its core document types
set -eu

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

VERSION="$(plutil -extract version raw nsh.json)"
APP_BUNDLE=".nsh/out/Aed.app"
INSTALLED="/Applications/Aed.app"
LSREGISTER="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"

SET_DEFAULT=0
for arg in "$@"; do
  case "$arg" in
    --set-default) SET_DEFAULT=1 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

# The maintainer's signing identity when this machine has it (nsh package then
# turns on Hardened Runtime); ad hoc otherwise.
SIGN_ID="1BA80B4A6DD4AA3BF2D4A3C39578ED857831F4B5"

echo "==> 1. nsh check, nsh test & nsh package..."
rm -rf .nsh/out
nsh check
nsh test
if security find-identity -v -p codesigning | grep -q "$SIGN_ID"; then
  nsh package --target macos --sign "$SIGN_ID"
else
  nsh package --target macos
fi

echo "==> 2. Installing to $INSTALLED..."
rm -rf "/Applications/Native Editor.app" "$INSTALLED"
ditto "$APP_BUNDLE" "$INSTALLED"
"$LSREGISTER" -f "$INSTALLED"

if [ "$SET_DEFAULT" -eq 1 ]; then
  # Default apps change only when asked for (I-018).
  HANDLERS_DIR="$(mktemp -d)"
  clang -O2 -framework Foundation -framework CoreServices -framework UniformTypeIdentifiers \
    scripts/set_default_handlers.m -o "$HANDLERS_DIR/set_default_handlers"
  "$HANDLERS_DIR/set_default_handlers"
  rm -rf "$HANDLERS_DIR"
fi

echo "==> 3. Writing the ZIP and DMG release archives..."
rm -rf .nsh/dmg-stage
mkdir -p .nsh/dmg-stage
ditto "$APP_BUNDLE" ".nsh/dmg-stage/Aed.app"
ln -s /Applications .nsh/dmg-stage/Applications
ditto -c -k --keepParent "$APP_BUNDLE" ".nsh/out/Aed-$VERSION-macos-arm64.zip"
hdiutil create -volname "Aed $VERSION" -srcfolder .nsh/dmg-stage -ov -format UDZO ".nsh/out/Aed-$VERSION-macos-arm64.dmg"
rm -rf .nsh/dmg-stage
ls -lh .nsh/out/
