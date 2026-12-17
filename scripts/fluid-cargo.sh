#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../experiments/fluid-laboratory"
# A standalone rustc can precede rustup's shims on PATH.
export RUSTC="$(rustup which --toolchain 1.100.0 rustc)"
exec rustup run 1.100.0 cargo "$@"
