#!/bin/bash
set -euo pipefail
source tests/e2e/scripts/python-tracking.sh

main() {
  mkdir -p /app/project
  cp /app/fixtures/{requirements.txt,constraints.txt} /app/project/
  track_native /app/project requirements.txt 2
  cmp /app/fixtures/requirements.txt /app/project/requirements.txt
  cmp /app/fixtures/constraints.txt /app/project/constraints.txt
  python3 -m pip install --dry-run --ignore-installed -r /app/project/requirements.txt
  pip-compile /app/project/requirements.txt --output-file /app/project/compiled.txt
  printf 'urllib3<1\n' >/app/project/constraints.txt
  if python3 -m pip install --dry-run --ignore-installed -r /app/project/requirements.txt; then
    return 1
  fi
}

main "$@"
