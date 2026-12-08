#!/bin/bash
set -euo pipefail
source tests/e2e/scripts/python-tracking.sh

main() {
  mkdir -p /app/project
  cp /app/fixtures/pixi.toml /app/fixtures/pixi.lock /app/project/
  track_native /app/project pixi.toml 5
  jq -e '.nativeDeclarations[] | select(.scope == "environment:conflict-a; platform:linux-64") | .value == "==1.21.0"' /app/project/result.json >/dev/null
  jq -e '.nativeDeclarations[] | select(.scope == "environment:conflict-b; platform:linux-64") | .value == "==2.0.0"' /app/project/result.json >/dev/null
  cmp /app/fixtures/pixi.toml /app/project/pixi.toml
  cmp /app/fixtures/pixi.lock /app/project/pixi.lock
  pixi lock --manifest-path /app/project/pixi.toml --check
  mkdir -p /app/baseline
  sed '/^\[pypi-options.dependency-overrides\]/,$d' /app/fixtures/pixi.toml >/app/baseline/pixi.toml
  pixi lock --manifest-path /app/baseline/pixi.toml
  if grep -q 'numpy-1.21.0' /app/baseline/pixi.lock; then return 1; fi
}

main "$@"
