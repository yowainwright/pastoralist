#!/bin/bash
set -euo pipefail
source tests/e2e/scripts/python-tracking.sh

check_capability() {
  local manager="${1:?}" input="${2:?}"
  mkdir -p "/app/$manager"
  cp "/app/fixtures/$manager/$input" "/app/$manager/"
  node "$cli" --root "/app/$manager" --outputFormat json >"/app/$manager/result.json"
  jq -e '.success and .overrideCount == 0 and (.nativeDeclarations | length) == 0' "/app/$manager/result.json" >/dev/null
  test ! -e "/app/$manager/.pastoralistrc"
}

check_workspace() {
  cp -R /app/fixtures/workspace /app/workspace
  uv lock --project /app/workspace
  track_native /app/workspace pyproject.toml 1
  jq -e '.appendix["urllib3@==2.8.0"].dependents | has("workspace-one") and has("workspace-two")' /app/workspace/.pastoralistrc >/dev/null
  cmp /app/fixtures/workspace/pyproject.toml /app/workspace/pyproject.toml
}

check_pdm_workspace() {
  cp -R /app/fixtures/pdm/workspace /app/pdm-workspace
  pdm lock --project /app/pdm-workspace
  track_native /app/pdm-workspace pyproject.toml 1
  jq -e '.appendix["urllib3@2.8.0"].dependents | has("pdm-member")' /app/pdm-workspace/.pastoralistrc >/dev/null
}

check_pdm_file() {
  mkdir -p /app/pdm-file
  cp /app/fixtures/pdm/pyproject.toml /app/pdm-file/
  printf 'urllib3==2.8.0\n' >/app/pdm-file/overrides.txt
  pdm lock --project /app/pdm-file --override /app/pdm-file/overrides.txt
  printf '{"overrideSource":"overrides.txt"}\n' >/app/pdm-file/.pastoralistrc
  node "$cli" --root /app/pdm-file --outputFormat json >/app/pdm-file/result.json
  jq -e '.success and .overrideCount == 1 and .nativeDeclarations[0].kind == "override"' /app/pdm-file/result.json >/dev/null
  grep -q 'version = "2.8.0"' /app/pdm-file/pdm.lock
}

check_pdm_pylock() {
  mkdir -p /app/pdm-pylock
  cp /app/fixtures/pdm/pyproject.toml /app/pdm-pylock/
  printf '\n[tool.pdm.lock]\nformat = "pylock"\n' >>/app/pdm-pylock/pyproject.toml
  pdm lock --project /app/pdm-pylock
  test -s /app/pdm-pylock/pylock.toml
  cp /app/pdm-pylock/pylock.toml /app/pdm-pylock/saved.toml
  track_native /app/pdm-pylock pyproject.toml 0
  jq -e '.metrics.packagesScanned > 0' /app/pdm-pylock/result.json >/dev/null
  cmp /app/pdm-pylock/saved.toml /app/pdm-pylock/pylock.toml
}

main() {
  check_capability poetry pyproject.toml
  check_capability pipenv Pipfile
  mkdir -p /app/hatch
  cp /app/fixtures/hatch/{hatch.toml,pyproject.toml} /app/hatch/
  track_native /app/hatch hatch.toml 2
  hatch --version
  cd /app/hatch
  hatch dep show sources
  check_workspace
  check_pdm_workspace
  check_pdm_file
  check_pdm_pylock
}

main "$@"
