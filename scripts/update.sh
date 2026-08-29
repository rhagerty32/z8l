#!/bin/zsh
set -euo pipefail
cd "$(dirname "$0")/.."

DEST="/Applications/z8l.app"
APP="$PWD/build/Build/Products/Release/z8l.app"

if [[ ! -d "$DEST" ]]; then
  echo "No $DEST yet — installing instead."
  exec ./scripts/install.sh
fi

was_running=0
if pgrep -x z8l >/dev/null; then
  was_running=1
fi

./scripts/build-release.sh

pkill -x z8l 2>/dev/null || true
rm -rf "$DEST"
ditto "$APP" "$DEST"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f -R -trusted "$DEST" >/dev/null

if (( was_running )); then
  open "$DEST"
  echo "Updated $DEST and relaunched."
else
  echo "Updated $DEST. Open it from Applications or Spotlight when you want."
fi
