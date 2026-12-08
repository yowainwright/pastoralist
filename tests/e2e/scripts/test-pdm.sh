#!/bin/bash

set -euo pipefail

project_dir="${PDM_E2E_DIR:-/app/e2e-pdm}"
fixture_dir="${PDM_FIXTURE_DIR:-/app/fixtures}"
cli="${PASTORALIST_CLI:-/app/pastoralist/index.js}"

run_cli() {
  case "$cli" in
  *.js) node "$cli" "$@" ;;
  *) "$cli" "$@" ;;
  esac
}

check_dry_run() {
  run_cli --root "$project_dir" --dry-run --outputFormat json >"$project_dir/dry-run.json"
  jq -e '.success and .overrideCount == 1 and .updated == false' "$project_dir/dry-run.json" >/dev/null
  jq -e '.dependencyDiagnostics[0].reason == "unverified-lockfile"' "$project_dir/dry-run.json" >/dev/null
  test ! -e "$project_dir/.pastoralistrc"
}

check_tracking() {
  run_cli --root "$project_dir" --outputFormat json >"$project_dir/result.json"
  jq -e '.success and .appliedOverrides.urllib3 == "2.2.3"' "$project_dir/result.json" >/dev/null
  jq -e '.appendix["urllib3@2.2.3"].dependents["pdm-fixture"] == "urllib3 (required by requests)"' "$project_dir/.pastoralistrc" >/dev/null
  cp "$project_dir/.pastoralistrc" "$project_dir/first-run.json"
  run_cli --root "$project_dir" --outputFormat json >"$project_dir/second-run.json"
  jq -e '.success and .updated == false' "$project_dir/second-run.json" >/dev/null
  cmp "$project_dir/first-run.json" "$project_dir/.pastoralistrc"
}

check_native_resolution() {
  pdm lock --project "$project_dir" --check
  pdm export --project "$project_dir" --no-hashes >"$project_dir/requirements.txt"
  grep -Fx 'urllib3==2.2.3' "$project_dir/requirements.txt"
  cmp "$fixture_dir/pyproject.toml" "$project_dir/pyproject.toml"
  cmp "$fixture_dir/pdm.lock" "$project_dir/pdm.lock"
  test ! -e "$project_dir/package.json"
}

check_default_resolution() {
  local baseline_dir="$project_dir/baseline"
  mkdir -p "$baseline_dir"
  sed '/^\[tool.pdm.resolution.overrides\]/,$d' "$fixture_dir/pyproject.toml" >"$baseline_dir/pyproject.toml"
  pdm lock --project "$baseline_dir"
  pdm export --project "$baseline_dir" --no-hashes >"$baseline_dir/requirements.txt"
  grep -E '^urllib3==' "$baseline_dir/requirements.txt"
  if grep -Fxq 'urllib3==2.2.3' "$baseline_dir/requirements.txt"; then
    echo "PDM override did not change the native resolution" >&2
    return 1
  fi
}

check_stale_lock() {
  local stale_dir="$project_dir/stale"
  mkdir -p "$stale_dir"
  sed 's/^dependencies = .*/dependencies = []/' "$fixture_dir/pyproject.toml" >"$stale_dir/pyproject.toml"
  cp "$fixture_dir/pdm.lock" "$stale_dir/pdm.lock"
  if pdm lock --project "$stale_dir" --check >"$stale_dir/check.log" 2>&1; then
    echo "PDM accepted a stale lockfile" >&2
    return 1
  fi
  run_cli --root "$stale_dir" --dry-run --outputFormat json >"$stale_dir/result.json"
  jq -e '.success and .overrideCount == 1 and .unusedOverrideCount == 0 and .dependencyDiagnostics[0].reason == "unverified-lockfile"' "$stale_dir/result.json" >/dev/null
  cmp "$fixture_dir/pdm.lock" "$stale_dir/pdm.lock"
  test ! -e "$stale_dir/.pastoralistrc"
}

check_exact_override() {
  local exact_dir="$project_dir/exact"
  mkdir -p "$exact_dir"
  cp "$fixture_dir/exact/pyproject.toml" "$exact_dir/pyproject.toml"
  cp "$fixture_dir/exact/pdm.lock" "$exact_dir/pdm.lock"
  grep -F '"pydantic-core==2.14.6"' "$exact_dir/pdm.lock"
  pdm lock --project "$exact_dir" --check
  pdm export --project "$exact_dir" --no-hashes >"$exact_dir/requirements.txt"
  grep -Fx 'pydantic-core==2.14.5' "$exact_dir/requirements.txt"
  run_cli --root "$exact_dir" --outputFormat json >"$exact_dir/result.json"
  jq -e '.success and .overrideCount == 1' "$exact_dir/result.json" >/dev/null
  jq -e '.appendix["pydantic-core@2.14.5"].dependents["pdm-exact-fixture"] == "pydantic-core (required by pydantic)"' "$exact_dir/.pastoralistrc" >/dev/null
  cmp "$fixture_dir/exact/pyproject.toml" "$exact_dir/pyproject.toml"
  cmp "$fixture_dir/exact/pdm.lock" "$exact_dir/pdm.lock"
}

main() {
  mkdir -p "$project_dir"
  cp "$fixture_dir/pyproject.toml" "$project_dir/pyproject.toml"
  cp "$fixture_dir/pdm.lock" "$project_dir/pdm.lock"
  check_dry_run
  check_tracking
  check_native_resolution
  check_default_resolution
  check_stale_lock
  check_exact_override
  echo "PDM override tracking E2E passed"
}

main "$@"
