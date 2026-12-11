#!/usr/bin/env bash
# Builds Quartet Office from this checkout on Linux, without code signing.
#
# Usage:  ./build.sh      (or: bash build.sh)
#
# This is a source build: it writes one AppImage that you run yourself. Linux
# has no installer, Start Menu entry or file association.

set -eu
cd "$(dirname "$0")"

say(){ printf '\n== %s ==\n' "$1"; }

if [ "$(uname -s)" != "Linux" ]; then
  echo "This builder is for Linux. On Windows, double-click build.cmd." >&2
  exit 1
fi

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "Node.js 20 or newer is required, including npm." >&2
  echo "Install it from https://nodejs.org/en/download and run ./build.sh again." >&2
  exit 1
fi

major=$(node -p "process.versions.node.split('.')[0]")
if [ "$major" -lt 20 ]; then
  echo "Found Node $(node -v), which is too old. Install Node.js 20 or newer." >&2
  exit 1
fi

echo "Quartet Office - local Linux source build"
echo "Project: $(pwd)"
echo "Nothing will be signed or published."

# Packaged Electron refuses many NODE_OPTIONS values; keep them out of the
# electron-builder child processes.
unset NODE_OPTIONS 2>/dev/null || true

say "Installing locked dependencies"
npm ci --no-audit --no-fund

say "Running the test suite"
npm test

say "Building the AppImage"
npm run package:linux

appimage=$(find dist/linux -maxdepth 1 -name '*.AppImage' -print -quit 2>/dev/null || true)
if [ -z "$appimage" ] || [ ! -f "$appimage" ]; then
  echo "The AppImage was not created in dist/linux." >&2
  exit 1
fi
if [ ! -x dist/linux/linux-unpacked/quartet-office ]; then
  echo "The unpacked app was not created at dist/linux/linux-unpacked." >&2
  exit 1
fi

say "Build complete"
echo "AppImage:  $appimage"
echo "Unpacked:  dist/linux/linux-unpacked/quartet-office"
echo ""
echo "SHA-256:"
sha256sum "$appimage"
echo ""
echo "Run it with:"
echo "  \"$appimage\""
echo "On a system without FUSE, use: \"$appimage\" --appimage-extract-and-run"
echo ""
echo "Your documents live in ~/.config/Quartet Office, independent of this folder."
