#!/bin/sh
# Vendor the Lucide icons Aed uses into assets/icons/ (ISC license).
# Pinned version; run again after editing ICONS to add or rename one.
# Each line maps Aed's IconName to a Lucide icon file name.
set -eu

LUCIDE_VERSION="1.81.0"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/assets/icons"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

ICONS="
sidebar panel-left
panel-bottom panel-bottom
files files
folder folder
file-plus file-plus
terminal square-terminal
search search
chevron-right chevron-right
chevron-down chevron-down
close x
plus plus
branch git-branch
music file-music
zoom-in zoom-in
zoom-out zoom-out
check check
file file
file-code file-code
file-text file-text
file-diff file-diff
image file-image
video file-video-camera
table file-spreadsheet
diagram workflow
file-json file-json
file-pdf file-type
"

cd "$WORK"
npm pack "lucide-static@$LUCIDE_VERSION" --silent >/dev/null
tar xzf "lucide-static-$LUCIDE_VERSION.tgz"

mkdir -p "$OUT"
rm -f "$OUT"/*.svg
echo "$ICONS" | while read -r ours lucide; do
  [ -n "$ours" ] || continue
  src="package/icons/$lucide.svg"
  [ -f "$src" ] || { echo "missing Lucide icon: $lucide" >&2; exit 1; }
  # 1.6 stroke at 24 units reads as macOS's ~1pt line at 14-16pt; drop the web-only class attribute.
  sed -e 's/stroke-width="2"/stroke-width="1.6"/' -e '/class="lucide/d' "$src" > "$OUT/$ours.svg"
done
cp package/LICENSE "$OUT/LICENSE"
echo "vendored $(find "$OUT" -maxdepth 1 -name '*.svg' | wc -l | tr -d ' ') Lucide $LUCIDE_VERSION icons into assets/icons/"
