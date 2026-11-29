#!/bin/sh
set -eu

BUILD_ONLY=0
SKIP_TESTS=0
SET_DEFAULT=0
for arg in "$@"; do
  case "$arg" in
    --build-only) BUILD_ONLY=1 ;;
    --skip-tests) SKIP_TESTS=1 ;;
    --set-default) SET_DEFAULT=1 ;;
    *)
      echo "usage: $0 [--build-only] [--skip-tests] [--set-default]" >&2
      exit 2
      ;;
  esac
done

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

VERSION="$(plutil -extract version raw nsh.json)"
APP_BUNDLE=".nsh/out/Aed.app"
MACOS_DIR="$APP_BUNDLE/Contents/MacOS"
SIGN_ID="1BA80B4A6DD4AA3BF2D4A3C39578ED857831F4B5"
export MACOSX_DEPLOYMENT_TARGET="14.0"

if ! security find-identity -v -p codesigning | grep -q "$SIGN_ID"; then
  SIGN_ID="-"
fi

echo "==> 1. Running nsh check, tests & nsh package..."
rm -rf .nsh/out
sh scripts/fetch-ghostty-vt.sh
nsh check
if [ "$SKIP_TESTS" -eq 0 ]; then
  nsh test
fi
nsh package --target macos

echo "==> 2. Building CLI launcher & UTI handler..."
mv "$MACOS_DIR/Aed" "$MACOS_DIR/AedCore"
clang -mmacosx-version-min=14.0 -O2 scripts/launcher.c -o "$MACOS_DIR/Aed"
clang -mmacosx-version-min=14.0 -framework Foundation -framework CoreServices -framework UniformTypeIdentifiers -O2 \
  scripts/set_default_handlers.m -o "$MACOS_DIR/set_default_handlers"

echo "==> 3. Signing & verifying Aed.app (identity: $SIGN_ID)..."
xattr -cr "$APP_BUNDLE"
codesign --force --sign "$SIGN_ID" "$MACOS_DIR/AedCore"
codesign --force --sign "$SIGN_ID" "$MACOS_DIR/set_default_handlers"
codesign --force --sign "$SIGN_ID" "$MACOS_DIR/Aed"
codesign --force --deep --sign "$SIGN_ID" "$APP_BUNDLE"
codesign --verify --deep --strict "$APP_BUNDLE"

if [ "$BUILD_ONLY" -eq 1 ]; then
  echo "==> Built and verified $APP_BUNDLE (--build-only)"
  exit 0
fi

echo "==> 5. Installing to /Applications & registering LaunchServices..."
rm -rf "/Applications/Native Editor.app" "/Applications/Aed.app"
cp -R "$APP_BUNDLE" "/Applications/Aed.app"
xattr -cr "/Applications/Aed.app"
codesign --force --deep --sign "$SIGN_ID" "/Applications/Aed.app"

LSREGISTER="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"
if [ -x "$LSREGISTER" ]; then
  "$LSREGISTER" -f "/Applications/Aed.app"
fi

# Default apps change only when asked for: sh scripts/package-macos.sh --set-default
if [ "$SET_DEFAULT" -eq 1 ]; then
  "/Applications/Aed.app/Contents/MacOS/set_default_handlers"
fi

echo "==> 6. Building DMG and ZIP release archives..."
rm -rf .nsh/dmg-stage .nsh/out/*.dmg .nsh/out/*.zip
mkdir -p .nsh/dmg-stage
cp -R "$APP_BUNDLE" .nsh/dmg-stage/
ln -s /Applications .nsh/dmg-stage/Applications
cat << 'EOF' > ".nsh/dmg-stage/Install & Set Default.command"
#!/bin/sh
DIR="$(cd "$(dirname "$0")" && pwd)"
rm -rf "/Applications/Native Editor.app" "/Applications/Aed.app"
cp -R "$DIR/Aed.app" "/Applications/Aed.app"
xattr -cr "/Applications/Aed.app"
codesign --verify --deep --strict "/Applications/Aed.app" >/dev/null 2>&1 || codesign --force --deep --sign - "/Applications/Aed.app" 2>/dev/null || true
"/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister" -f "/Applications/Aed.app" 2>/dev/null || true
"/Applications/Aed.app/Contents/MacOS/set_default_handlers" 2>/dev/null || true
open "/Applications/Aed.app"
EOF
chmod +x ".nsh/dmg-stage/Install & Set Default.command"

ditto -c -k --norsrc --noextattr --keepParent "$APP_BUNDLE" ".nsh/out/Aed-$VERSION-macos-arm64.zip"
hdiutil create -volname "Aed $VERSION" -srcfolder .nsh/dmg-stage -ov -format UDZO ".nsh/out/Aed-$VERSION-macos-arm64.dmg"
rm -rf .nsh/dmg-stage
ls -lh .nsh/out/
