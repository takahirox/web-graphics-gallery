#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../experiments/hidden-treasure"
export RUSTC="$(rustup which --toolchain 1.100.0 rustc)"
exec rustup run 1.100.0 cargo "$@"
