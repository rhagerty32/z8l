#!/bin/zsh
set -euo pipefail
cd "$(dirname "$0")/.."

./scripts/ensure-postgres.sh

xcodegen generate
python3 - <<'PY'
from pathlib import Path
path = Path("z8l.xcodeproj/project.pbxproj")
text = path.read_text()
old = "/* z8l.icon */ = {isa = PBXFileReference; path = z8l.icon;"
new = "/* z8l.icon */ = {isa = PBXFileReference; lastKnownFileType = folder.iconcomposer.icon; path = z8l.icon;"
if old in text:
    path.write_text(text.replace(old, new, 1))
PY
xcodebuild \
  -scheme z8l \
  -destination 'platform=macOS' \
  -derivedDataPath build \
  -configuration Debug \
  build

APP="$PWD/build/Build/Products/Debug/z8l.app"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f -R -trusted "$APP" >/dev/null
touch "$APP"

pkill -x z8l 2>/dev/null || true
open "$APP" --args "$@"
echo "Launched $APP (detached). Install with ./scripts/install.sh; refresh that copy with ./scripts/update.sh"
