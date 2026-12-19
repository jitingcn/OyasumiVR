#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_ROOT"

OUT_DIR="${1:-.nsh/out}"
case "$OUT_DIR" in
  /*) STAGE_ROOT="$OUT_DIR" ;;
  *) STAGE_ROOT="$REPO_ROOT/$OUT_DIR" ;;
esac

if ! command -v nsh >/dev/null 2>&1; then
  echo "nsh not found in PATH" >&2
  exit 1
fi

echo "== Building VR Overlay JS bundle =="
nsh build crates/oyasumi-vr-overlay/ui --out target/overlay-ui

mkdir -p "$STAGE_ROOT"
rm -rf "$STAGE_ROOT/OyasumiVR" "$STAGE_ROOT"/OyasumiVR*.tar.gz

echo "== Packaging NSH 0.10.1 Linux application into $STAGE_ROOT =="
nsh package . --target linux --out "$STAGE_ROOT"

# Remove pre-staging archives emitted by `nsh package` so an archive without
# overlay.js and resources/ can never survive.
rm -f "$STAGE_ROOT"/*.tar.gz

APP_DIR="$STAGE_ROOT/OyasumiVR"
APP_BIN="$APP_DIR/OyasumiVR"
if [ ! -f "$APP_BIN" ]; then
  echo "Expected packaged binary at $APP_BIN; found:" >&2
  find "$STAGE_ROOT" -maxdepth 3 >&2
  exit 1
fi
chmod +x "$APP_BIN"

echo "== Staging overlay bundle and resources into $APP_DIR =="
OVERLAY_BUNDLE="$REPO_ROOT/target/overlay-ui/bundle.js"
if [ ! -s "$OVERLAY_BUNDLE" ]; then
  echo "Missing VR overlay bundle at $OVERLAY_BUNDLE" >&2
  exit 1
fi
cp -f "$OVERLAY_BUNDLE" "$APP_DIR/overlay.js"

RESOURCES_DEST="$APP_DIR/resources"
mkdir -p "$RESOURCES_DEST"
if [ -d "$REPO_ROOT/resources" ]; then
  cp -a "$REPO_ROOT/resources/." "$RESOURCES_DEST/"
  find "$RESOURCES_DEST" -type f -name '*.dll' -delete
fi

if [ -f "$REPO_ROOT/assets/icon.png" ]; then
  cp -f "$REPO_ROOT/assets/icon.png" "$RESOURCES_DEST/icon.png"
fi

echo "== Rebuilding OyasumiVR.tar.gz from staged directory =="
ARCHIVE_PATH="$STAGE_ROOT/OyasumiVR.tar.gz"
tar -C "$STAGE_ROOT" -czf "$ARCHIVE_PATH" OyasumiVR

echo "== Verifying packaged files and archive entries =="
for rel in \
  "OyasumiVR" \
  "overlay.js" \
  "resources/manifest.vrmanifest" \
  "resources/input/action_manifest.json" \
  "resources/icon.png"
do
  full="$APP_DIR/$rel"
  if [ ! -s "$full" ]; then
    echo "Verification failed: missing or empty packaged file $full" >&2
    exit 1
  fi
done

if [ ! -x "$APP_BIN" ]; then
  echo "Verification failed: $APP_BIN is not executable" >&2
  exit 1
fi

ARCHIVE_ENTRIES="$(tar -tzf "$ARCHIVE_PATH")"
for req in \
  "OyasumiVR/OyasumiVR" \
  "OyasumiVR/overlay.js" \
  "OyasumiVR/resources/manifest.vrmanifest"
do
  if ! grep -Fxq "$req" <<<"$ARCHIVE_ENTRIES"; then
    echo "Verification failed: $ARCHIVE_PATH is missing entry '$req'" >&2
    exit 1
  fi
done

echo "== Packaged Linux distribution in $STAGE_ROOT =="
ls -lh "$APP_DIR" "$ARCHIVE_PATH"
