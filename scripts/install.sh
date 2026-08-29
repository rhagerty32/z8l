#!/bin/zsh
set -euo pipefail
cd "$(dirname "$0")/.."

./scripts/build-release.sh

APP="$PWD/build/Build/Products/Release/z8l.app"
DEST="/Applications/z8l.app"

pkill -x z8l 2>/dev/null || true
rm -rf "$DEST"
ditto "$APP" "$DEST"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f -R -trusted "$DEST" >/dev/null
open "$DEST"
echo "Installed to $DEST — launch from Applications or Spotlight like any other app."
