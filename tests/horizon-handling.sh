#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p evidence/handling
cp tests/horizon-handling.rs evidence/handling/main.rs
for ref in e8a85a0 working; do
  for module in race track; do
    file="experiments/horizon-circuit/src/$module.rs"
    if [[ $ref == working ]]; then
      cp "$file" evidence/handling/
    else
      git show "$ref:$file" > "evidence/handling/$module.rs"
    fi
  done
  if [[ $ref == working ]]; then
    cp experiments/horizon-circuit/src/effects.rs evidence/handling/
    echo 'mod effects;' >> evidence/handling/main.rs
  fi
  rustup run 1.100.0 rustc --edition=2021 -O evidence/handling/main.rs -o evidence/handling/probe
  echo "$ref"
  evidence/handling/probe
done
