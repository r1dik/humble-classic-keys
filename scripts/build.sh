#!/usr/bin/env bash
# Packs the extension files (only) into dist/humble-classic-keys-<version>.xpi
set -euo pipefail
cd "$(dirname "$0")/.."
v=$(python3 -c "import json;print(json.load(open('manifest.json'))['version'])")
mkdir -p dist
rm -f "dist/humble-classic-keys-$v.xpi"
zip -qr "dist/humble-classic-keys-$v.xpi" manifest.json classic.js background.js bridge.js icons README.txt
echo "dist/humble-classic-keys-$v.xpi"
