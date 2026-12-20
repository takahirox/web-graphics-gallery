#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

mkdir -p dist/hidden-treasure
cp -R experiments/hidden-treasure/site/. dist/hidden-treasure/
bash scripts/treasure-cargo.sh build --locked --release --target wasm32-unknown-unknown
cp experiments/hidden-treasure/target/wasm32-unknown-unknown/release/treasure.wasm dist/hidden-treasure/
