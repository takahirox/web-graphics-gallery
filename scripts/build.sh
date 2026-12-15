#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

version=$(em++ --version)
if ! grep -Eq ' 6\.0\.13(-git)?( |$)' <<<"${version%%$'\n'*}"; then
  echo 'Activate Emscripten 6.0.13 first (see README).' >&2
  exit 1
fi

node -e "require('node:fs').rmSync('dist', {recursive: true, force: true})"
mkdir -p dist/cathedral
cp -R gallery/. dist/
cp LICENSE dist/LICENSE.txt
cp -R experiments/cathedral/site/. dist/cathedral/
em++ experiments/cathedral/scene.cpp -std=c++17 -O3 -Wall -Wextra -Werror \
  -fno-exceptions -fno-rtti --no-entry -sSTANDALONE_WASM \
  -Wl,--export=build -Wl,--export=vertices -Wl,--export=planes -Wl,--export=opaque -Wl,--export=room -Wl,--export=glass -o dist/cathedral/scene.wasm
