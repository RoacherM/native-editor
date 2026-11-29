#!/bin/sh
set -eu

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

TMP_DIR="$(mktemp -d)"
cleanup() {
  chmod -R u+rwx "$TMP_DIR" 2>/dev/null || true
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

assert_eq() {
  if [ "$1" != "$2" ]; then
    fail "$3: expected [$2], got [$1]"
  fi
}

echo "==> 1. Running shellcheck on scripts/*.sh and install.sh..."
shellcheck scripts/*.sh install.sh

echo "==> 2. Compiling launcher.c..."
mkdir -p "$TMP_DIR/MacOS" "$TMP_DIR/work" "$TMP_DIR/home/Library"
REAL_TMP="$(cd "$TMP_DIR" && pwd -P)"
REAL_WORK="$REAL_TMP/work"
REAL_HOME="$REAL_TMP/home"

clang -mmacosx-version-min=14.0 -Wall -Wextra -Werror -O2 \
  scripts/launcher.c -o "$TMP_DIR/MacOS/Aed"

cat << 'EOF' > "$TMP_DIR/MacOS/AedCore"
#!/bin/sh
set -eu
OUT="$AED_TEST_CAPTURE"
printf '%s' "${AED_OPEN_FILE:-}" > "$OUT/open_file"
printf '%s' "${AED_ROOT:-}" > "$OUT/root"
printf '%s' "${AED_OPEN_QUEUE:-}" > "$OUT/open_queue"
printf '%s' "${DYLD_INSERT_LIBRARIES:-}" > "$OUT/dyld"
mkdir -p "$OUT/queued"
if [ -n "${AED_OPEN_QUEUE:-}" ] && [ -d "$AED_OPEN_QUEUE" ]; then
  cp "$AED_OPEN_QUEUE"/*.path "$OUT/queued/" 2>/dev/null || true
fi
EOF
chmod +x "$TMP_DIR/MacOS/AedCore"

run_launcher() {
  rm -rf "$TMP_DIR/cap"
  mkdir -p "$TMP_DIR/cap"
  HOME="$REAL_HOME" AED_TEST_CAPTURE="$TMP_DIR/cap" \
    AED_OPEN_FILE="/stale/file" AED_ROOT="/stale/root" \
    "$TMP_DIR/MacOS/Aed" "$@"
}

echo "==> 3. Testing launcher CLI resolution & unambiguous file://#L queue framing..."
printf 'line1\n' > "$REAL_WORK/a.ts"
printf 'spaced\n' > "$REAL_WORK/spaced file.ts"
printf 'sharp\n' > "$REAL_WORK/C# notes.md"
printf 'colon\n' > "$REAL_WORK/foo:10"

# a.ts:12:3, #L9, file://#L9, file://localhost/...#L7C2
run_launcher \
  "$REAL_WORK/a.ts:12:3" \
  "$REAL_WORK/a.ts#L9" \
  "file://$REAL_WORK/a.ts#L15" \
  "file://localhost$REAL_WORK/spaced%20file.ts#L7C2" \
  "$REAL_WORK/C# notes.md:5"

assert_eq "$(cat "$TMP_DIR/cap/open_file")" "file://$REAL_WORK/a.ts#L12C3" "a.ts:12:3 -> file://#L12C3"
assert_eq "$(cat "$TMP_DIR/cap/root")" "" "files clear AED_ROOT"
assert_eq "$(cat "$TMP_DIR/cap/dyld")" "" "no DYLD_INSERT_LIBRARIES injection"
assert_eq "$(cat "$TMP_DIR/cap/queued/1.path")" "file://$REAL_WORK/a.ts#L9" "a.ts#L9 -> 1.path"
assert_eq "$(cat "$TMP_DIR/cap/queued/2.path")" "file://$REAL_WORK/a.ts#L15" "file://...#L15 -> 2.path"
assert_eq "$(cat "$TMP_DIR/cap/queued/3.path")" "file://$REAL_WORK/spaced%20file.ts#L7C2" "file://localhost spaced -> 3.path"
assert_eq "$(cat "$TMP_DIR/cap/queued/4.path")" "file://$REAL_WORK/C%23%20notes.md#L5" "C# notes.md:5 -> 4.path"

# Literal foo:10 vs foo:10:20 (foo:10 exists on disk; foo does not)
run_launcher "$REAL_WORK/foo:10" "$REAL_WORK/foo:10:20"
assert_eq "$(cat "$TMP_DIR/cap/open_file")" "$REAL_WORK/foo:10" "literal foo:10 stays plain path"
assert_eq "$(cat "$TMP_DIR/cap/queued/1.path")" "file://$REAL_WORK/foo%3A10#L20" "foo:10:20 -> foo%3A10#L20"

# Folder argument sets AED_ROOT when no files are given
run_launcher "$REAL_WORK"
assert_eq "$(cat "$TMP_DIR/cap/root")" "$REAL_WORK" "folder sets AED_ROOT"
assert_eq "$(cat "$TMP_DIR/cap/open_file")" "" "folder leaves AED_OPEN_FILE empty"

# Relative --workspace resolves to canonical absolute path via realpath
( cd "$REAL_TMP" && HOME="$REAL_HOME" AED_TEST_CAPTURE="$TMP_DIR/cap" "$TMP_DIR/MacOS/Aed" --workspace ./work )
assert_eq "$(cat "$TMP_DIR/cap/root")" "$REAL_WORK" "relative --workspace resolves to realpath"

echo "==> 4. Testing symlink queue safety & permissions..."
CACHE_DIR="$REAL_HOME/Library/Caches/dev.byronwayne.aed"
CACHE_MODE="$(stat -f '%Lp' "$CACHE_DIR")"
assert_eq "$CACHE_MODE" "700" "cache dir mode 0700"

mkdir -p "$TMP_DIR/victim"
printf 'keep\n' > "$TMP_DIR/victim/keep.txt"
ln -s "$TMP_DIR/victim" "$CACHE_DIR/open-99999992"
run_launcher "$REAL_WORK/a.ts"
[ ! -L "$CACHE_DIR/open-99999992" ] || fail "dead-pid symlink queue was not removed"
[ -f "$TMP_DIR/victim/keep.txt" ] || fail "dead-pid cleanup followed symlink into victim dir"

rm -rf "$CACHE_DIR"
ln -s "$TMP_DIR/victim" "$CACHE_DIR"
run_launcher "$REAL_WORK/a.ts" "$REAL_WORK/spaced file.ts"
[ -L "$CACHE_DIR" ] || fail "symlinked cache dir was unexpectedly replaced"
[ ! -e "$TMP_DIR/victim/1.path" ] || fail "queue writer followed symlinked cache dir"
rm -f "$CACHE_DIR"

echo "✓ All native bridge & script checks passed"
