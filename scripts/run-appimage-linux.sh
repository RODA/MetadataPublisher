#!/usr/bin/env bash
# Prepares the Chromium sandbox and launches an unpacked Linux application build.

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUTPUT_DIR="$ROOT_DIR/build/output"

usage() {
  cat <<'EOF'
Usage:
  bash scripts/run-appimage-linux.sh [optional/path/to/AppImage] [-- extra args]

Behavior:
  - Unsets ELECTRON_RUN_AS_NODE for this launch only.
  - If no AppImage path is provided, auto-picks:
    - *_silicon.AppImage on arm64/aarch64
    - *_intel.AppImage on x86_64/amd64
EOF
}

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  usage
  exit 0
fi

APPIMAGE_PATH="${1:-}"
if [[ -n "$APPIMAGE_PATH" && "$APPIMAGE_PATH" != "--" ]]; then
  shift
else
  APPIMAGE_PATH=""
fi

if [[ -z "$APPIMAGE_PATH" ]]; then
  arch="$(uname -m)"
  case "$arch" in
    arm64|aarch64)
      APPIMAGE_PATH="$(ls -1t "$OUTPUT_DIR"/*_silicon.AppImage 2>/dev/null | head -n 1 || true)"
      ;;
    x86_64|amd64)
      APPIMAGE_PATH="$(ls -1t "$OUTPUT_DIR"/*_intel.AppImage 2>/dev/null | head -n 1 || true)"
      ;;
    *)
      APPIMAGE_PATH="$(ls -1t "$OUTPUT_DIR"/*.AppImage 2>/dev/null | head -n 1 || true)"
      ;;
  esac
fi

if [[ -z "$APPIMAGE_PATH" || ! -f "$APPIMAGE_PATH" ]]; then
  echo "No AppImage found. Expected one in $OUTPUT_DIR"
  echo "Build first with: npm run dist"
  exit 1
fi

chmod +x "$APPIMAGE_PATH"

if [[ "${1:-}" == "--" ]]; then
  shift
fi

echo "Launching: $APPIMAGE_PATH"
exec env -u ELECTRON_RUN_AS_NODE "$APPIMAGE_PATH" "$@"
