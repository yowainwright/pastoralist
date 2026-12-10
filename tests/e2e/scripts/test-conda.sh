#!/bin/bash
set -euo pipefail
source tests/e2e/scripts/python-tracking.sh

solve_pin() {
  local tool="${1:?}" version="${2:?}"
  case "$tool" in
  conda) CONDARC=/app/project/pins.yaml conda create --dry-run --yes --override-channels -c conda-forge -p /app/solve "numpy=$version" ;;
  *) "$tool" --rc-file /app/project/pins.yaml create --dry-run --yes --override-channels -c conda-forge -p /app/solve "numpy=$version" ;;
  esac
}

main() {
  mkdir -p /app/project
  cp /app/fixtures/pins.yaml /app/project/
  track_native /app/project pins.yaml 1
  cmp /app/fixtures/pins.yaml /app/project/pins.yaml
  for tool in conda mamba micromamba; do
    "$tool" --version
    solve_pin "$tool" 1.26
    if solve_pin "$tool" 2.0; then return 1; fi
  done
}

main "$@"
