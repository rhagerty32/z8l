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
  -destination 'platform=macOS,arch=arm64' \
  -derivedDataPath build \
  -configuration Release \
  build

APP="$PWD/build/Build/Products/Release/z8l.app"
test -d "$APP"
