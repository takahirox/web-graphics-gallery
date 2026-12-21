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
compile() {
  em++ experiments/cathedral/scene.cpp -std=c++17 -O3 -Wall -Wextra -Werror \
  -fno-exceptions -fno-rtti --no-entry -sSTANDALONE_WASM \
  -sINITIAL_MEMORY=33554432 -Wl,--export=box -Wl,--export=cell_count -Wl,--export=surfels -Wl,--export=layout \
  -Wl,--export=build -Wl,--export=vertices -Wl,--export=planes -Wl,--export=opaque -Wl,--export=room -Wl,--export=glass "$@"
}
compile -Wl,--export=focus -Wl,--export=floor_image -o dist/cathedral/scene.wasm
compile -DBAKE -Wl,--export=bake -o dist/baker.wasm
node scripts/bake.js dist/baker.wasm
node -e "require('node:fs').unlinkSync('dist/baker.wasm')"

mkdir -p dist/fluid-laboratory
cp -R experiments/fluid-laboratory/site/. dist/fluid-laboratory/
(
  cd experiments/fluid-laboratory
  bash ../../scripts/fluid-cargo.sh build --locked --release --target wasm32-unknown-unknown
  cp target/wasm32-unknown-unknown/release/fluid.wasm ../../dist/fluid-laboratory/
)

mkdir -p dist/horizon-circuit
cp -R experiments/horizon-circuit/site/. dist/horizon-circuit/
bash scripts/horizon-cargo.sh build --locked --release --target wasm32-unknown-unknown
cp experiments/horizon-circuit/target/wasm32-unknown-unknown/release/horizon.wasm dist/horizon-circuit/

mkdir -p dist/spatial-atelier
cp -R experiments/spatial-atelier/site/. dist/spatial-atelier/
bash scripts/atelier-cargo.sh build --locked --release --target wasm32-unknown-unknown
cp experiments/spatial-atelier/target/wasm32-unknown-unknown/release/atelier.wasm dist/spatial-atelier/

bash scripts/treasure-build.sh
