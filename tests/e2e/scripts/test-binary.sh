#!/bin/sh
set -eu

SCRIPT_DIR="$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)"
ROOT_DIR="$(CDPATH='' cd -- "$SCRIPT_DIR/../../.." && pwd)"
BIN="$ROOT_DIR/artifacts/pastoralist"

fail() {
  printf '[FAIL] %s\n' "$1"
  exit 1
}

build_binary() {
  cd "$ROOT_DIR"
  pnpm run build:bin
}

isolate_binary() {
  temp_dir=$(mktemp -d "$ROOT_DIR/artifacts/binary-test.XXXXXX")
  trap 'rm -rf "$temp_dir"' EXIT
  isolated_bin="$temp_dir/pastoralist"
  cp "$BIN" "$isolated_bin"
}

run_binary() {
  (cd "$temp_dir" && env -i PATH="$temp_dir" HOME="$temp_dir" "$isolated_bin" "$@")
}

test_help() {
  help_output=$(run_binary --help)
  printf '%s\n' "$help_output" | grep -Fq "Pastoralist" || fail "binary help"
  printf '[PASS] binary help\n'
}

test_version() {
  expected_version=$(node -e 'process.stdout.write(require("./package.json").version)')
  actual_version=$(run_binary --version)
  [ "$actual_version" = "$expected_version" ] || fail "binary version"
  printf '[PASS] binary version\n'
}

test_invalid_option() {
  if run_binary --nonsense >/dev/null 2>&1; then
    fail "binary invalid option exit status"
  fi
  printf '[PASS] binary invalid option exit status\n'
}

test_agent_skill() {
  skill_file="$temp_dir/.agents/skills/pastoralist/SKILL.md"
  run_binary init agent-skill
  [ -f "$skill_file" ] || fail "binary agent skill"
  grep -Fq "name: pastoralist" "$skill_file" || fail "binary agent skill contents"
  printf '[PASS] binary agent skill\n'
}

test_dry_run() {
  cp tests/e2e/fixtures/with-patches-package.json "$temp_dir/package.json"
  before=$(shasum -a 256 "$temp_dir/package.json")
  run_binary --path "$temp_dir/package.json" --dry-run --summary >/dev/null
  after=$(shasum -a 256 "$temp_dir/package.json")
  [ "$before" = "$after" ] || fail "binary dry run modified package.json"
  printf '[PASS] binary dry run\n'
}

test_uv_tracking() {
  uv_project="$temp_dir/uv"
  mkdir -p "$uv_project"
  cp tests/e2e/fixtures/uv/pyproject.toml tests/e2e/fixtures/uv/uv.lock "$uv_project/"
  cp tests/e2e/fixtures/maven/pom.xml "$uv_project/"
  uv_output=$(run_binary --root "$uv_project" --outputFormat json)
  printf '%s\n' "$uv_output" | grep -Fq '"urllib3":"==2.8.0"' || fail "binary uv override"
  grep -Fq 'requests' "$uv_project/.pastoralistrc" || fail "binary uv dependency tracking"
  cmp tests/e2e/fixtures/uv/pyproject.toml "$uv_project/pyproject.toml" || fail "binary uv manifest changed"
  cmp tests/e2e/fixtures/uv/uv.lock "$uv_project/uv.lock" || fail "binary uv lockfile changed"
  [ ! -e "$uv_project/package.json" ] || fail "binary uv created package.json"
  printf '[PASS] binary uv tracking without Node.js or Python\n'
}

test_uv_saved_ledger() {
  uv_ledger="$temp_dir/uv/.pastoralistrc"
  chmod 600 "$uv_ledger"
  cp "$uv_ledger" "$temp_dir/saved-ledger.json"
  uv_repeat_output=$(run_binary --root "$temp_dir" --path uv/pyproject.toml --outputFormat json)
  printf '%s\n' "$uv_repeat_output" | grep -Fq '"updated":false' || fail "binary uv repeat run"
  cmp "$temp_dir/saved-ledger.json" "$uv_ledger" || fail "binary uv saved ledger changed"
  uv_permissions=$(node -e 'const { mode } = require("node:fs").statSync(process.argv[1]); process.stdout.write((mode & 0o777).toString(8))' "$uv_ledger")
  [ "$uv_permissions" = "600" ] || fail "binary uv ledger permissions changed"
  printf '[PASS] binary uv preserves nested ledger and permissions\n'
}

test_conda_tracking() {
  conda_project="$temp_dir/conda"
  mkdir -p "$conda_project"
  cp tests/e2e/fixtures/conda/pins.yaml "$conda_project/pins.yaml"
  run_binary --root "$conda_project" --path pins.yaml --dry-run --outputFormat json >"$temp_dir/conda-dry.json"
  grep -Fq '"success":true' "$temp_dir/conda-dry.json" || fail "binary Conda dry run"
  [ ! -e "$conda_project/.pastoralistrc" ] || fail "binary Conda dry run wrote a ledger"
  run_binary --root "$conda_project" --path pins.yaml --outputFormat json >"$temp_dir/conda-result.json"
  grep -Fq '"ecosystem":"Conda"' "$temp_dir/conda-result.json" || fail "binary Conda pin"
  [ -f "$conda_project/.pastoralistrc" ] || fail "binary Conda did not write a ledger"
  cmp tests/e2e/fixtures/conda/pins.yaml "$conda_project/pins.yaml" || fail "binary Conda input changed"
  test_python_repeat conda pins.yaml
  test_conda_invalid_yaml
  printf '[PASS] binary Conda tracking without Node.js or Python\n'
}

test_pixi_tracking() {
  pixi_project="$temp_dir/pixi"
  mkdir -p "$pixi_project"
  cp tests/e2e/fixtures/pixi/pixi.toml "$pixi_project/pixi.toml"
  cp tests/e2e/fixtures/pixi/pixi.lock "$pixi_project/pixi.lock"
  run_binary --root "$pixi_project" --dry-run --outputFormat json >"$temp_dir/pixi-dry.json"
  grep -Fq '"success":true' "$temp_dir/pixi-dry.json" || fail "binary Pixi dry run"
  [ ! -e "$pixi_project/.pastoralistrc" ] || fail "binary Pixi dry run wrote a ledger"
  run_binary --root "$pixi_project" --outputFormat json >"$temp_dir/pixi-result.json"
  grep -Fq '"overrideCount":5' "$temp_dir/pixi-result.json" || fail "binary Pixi overrides"
  [ -f "$pixi_project/.pastoralistrc" ] || fail "binary Pixi did not write a ledger"
  cmp tests/e2e/fixtures/pixi/pixi.toml "$pixi_project/pixi.toml" || fail "binary Pixi input changed"
  cmp tests/e2e/fixtures/pixi/pixi.lock "$pixi_project/pixi.lock" || fail "binary Pixi lock changed"
  test_python_repeat pixi pixi.toml
  printf '[PASS] binary Pixi tracking without Node.js or Python\n'
}

test_python_repeat() {
  repeat_manager="${1:?}" repeat_input="${2:?}"
  repeat_project="$temp_dir/$repeat_manager"
  repeat_ledger="$repeat_project/.pastoralistrc"
  node -e 'const fs=require("node:fs");const file=process.argv[1];const data=JSON.parse(fs.readFileSync(file,"utf8"));Object.values(data.appendix).forEach(record=>record.ledger={addedDate:"2026-01-01",reason:"Binary tracking",keep:true});fs.writeFileSync(file,JSON.stringify(data,null,2)+"\n");' "$repeat_ledger"
  cp "$repeat_ledger" "$temp_dir/$repeat_manager-saved.json"
  run_binary --root "$repeat_project" --path "$repeat_input" --outputFormat json >"$temp_dir/$repeat_manager-repeat.json"
  grep -Fq '"updated":false' "$temp_dir/$repeat_manager-repeat.json" || fail "binary $repeat_manager repeat run"
  cmp "$temp_dir/$repeat_manager-saved.json" "$repeat_ledger" || fail "binary $repeat_manager metadata changed"
}

test_conda_invalid_yaml() {
  cp "$conda_project/.pastoralistrc" "$temp_dir/conda-before-invalid.json"
  printf 'pinned_packages: !unsupported [numpy]\n' >"$conda_project/pins.yaml"
  if run_binary --root "$conda_project" --path pins.yaml --outputFormat json >"$temp_dir/conda-invalid.json"; then
    fail "binary accepted unsupported YAML tag"
  fi
  grep -Fq 'Invalid YAML' "$temp_dir/conda-invalid.json" || fail "binary Conda invalid YAML diagnostic"
  cmp "$conda_project/.pastoralistrc" "$temp_dir/conda-before-invalid.json" || fail "binary invalid YAML changed ledger"
  cp tests/e2e/fixtures/conda/pins.yaml "$conda_project/pins.yaml"
  printf '[PASS] binary invalid YAML preserves ledger\n'
}

test_native_tracking() {
  manager="${1:?}" input="${2:?}" count="${3:?}"
  manager_project="$temp_dir/$manager"
  mkdir -p "$manager_project"
  cp -R "tests/e2e/fixtures/$manager/." "$manager_project/"
  run_binary --root "$manager_project" --path "$input" --dry-run --outputFormat json >"$temp_dir/$manager-dry.json"
  grep -Fq '"success":true' "$temp_dir/$manager-dry.json" || fail "binary $manager dry run"
  [ ! -e "$manager_project/.pastoralistrc" ] || fail "binary $manager dry run wrote a ledger"
  run_binary --root "$manager_project" --path "$input" --outputFormat json >"$temp_dir/$manager-result.json"
  grep -Fq '"success":true' "$temp_dir/$manager-result.json" || fail "binary $manager tracking"
  grep -Fq "\"overrideCount\":$count" "$temp_dir/$manager-result.json" || fail "binary $manager override count"
  cmp "tests/e2e/fixtures/$manager/$input" "$manager_project/$input" || fail "binary $manager input changed"
  printf '[PASS] binary %s tracking without external runtimes\n' "$manager"
}

test_maven_tracking() {
  test_native_tracking maven pom.xml 1
  grep -Fq 'org.example:library@2.1' "$temp_dir/maven/.pastoralistrc" || fail "binary Maven dependency tracking"
  test_maven_parent_tracking
  test_maven_module_tracking
}

test_maven_parent_tracking() {
  project="$temp_dir/maven-parent"
  mkdir -p "$project/child"
  cp tests/e2e/fixtures/maven/pom.xml "$project/"
  cp tests/e2e/fixtures/maven/child/pom.xml "$project/child/"
  run_binary --root "$project" --path child/pom.xml --outputFormat json >"$temp_dir/maven-parent.json"
  grep -Fq '"success":true' "$temp_dir/maven-parent.json" || fail "binary Maven parent tracking"
  grep -Fq 'org.example:library@2.2' "$project/child/.pastoralistrc" || fail "binary Maven child override"
  [ ! -e "$project/.pastoralistrc" ] || fail "binary Maven parent ledger changed"
  printf '[PASS] binary Maven parent inheritance\n'
}

test_maven_module_tracking() {
  reactor="$temp_dir/maven-modules"
  mkdir -p "$reactor/child"
  sed 's|</project>|<modules><module>child</module></modules></project>|' tests/e2e/fixtures/maven/pom.xml >"$reactor/pom.xml"
  cp tests/e2e/fixtures/maven/child/pom.xml "$reactor/child/"
  run_binary --root "$reactor" --path pom.xml --outputFormat json >"$temp_dir/maven-modules.json"
  grep -Fq '"overrideCount":2' "$temp_dir/maven-modules.json" || fail "binary Maven module count"
  grep -Fq 'org.example:library@2.1' "$reactor/.pastoralistrc" || fail "binary Maven root version"
  grep -Fq 'org.example:library@2.2' "$reactor/.pastoralistrc" || fail "binary Maven module version"
  [ ! -e "$reactor/child/.pastoralistrc" ] || fail "binary Maven created a module ledger"
  printf '[PASS] binary Maven module tracking\n'
}

test_go_tracking() {
  go_executable=$(command -v go)
  go_dir=$(dirname "$go_executable")
  fixtures="$ROOT_DIR/tests/e2e/fixtures/go"
  comparison="$ROOT_DIR/tests/e2e/scripts/test-go.sh"
  (cd "$temp_dir" && sh "$comparison" "$fixtures" env -i PATH="$go_dir" HOME="$temp_dir" "$isolated_bin")
  printf '[PASS] binary Go module and workspace tracking with Go on PATH\n'
}

test_rust_tracking() {
  fixtures="$ROOT_DIR/tests/e2e/fixtures/rust"
  comparison="$ROOT_DIR/tests/e2e/scripts/test-rust.sh"
  (cd "$temp_dir" && sh "$comparison" "$fixtures" "$isolated_bin")
  printf '[PASS] binary Cargo patch tracking with Cargo on PATH\n'
}

test_yarn_tracking() {
  yarn_project="$temp_dir/yarn"
  mkdir -p "$yarn_project"
  cp tests/e2e/fixtures/yarn-package.json "$yarn_project/package.json"
  cp tests/e2e/fixtures/root-yarn.lock "$yarn_project/yarn.lock"
  run_binary --root "$yarn_project" --dry-run --outputFormat json >"$temp_dir/yarn-result.json" 2>"$temp_dir/yarn-stderr.log"
  grep -Fq '"success":true' "$temp_dir/yarn-result.json" || fail "binary Yarn tracking"
  grep -Fq '"overrideCount":1' "$temp_dir/yarn-result.json" || fail "binary Yarn override"
  [ ! -s "$temp_dir/yarn-stderr.log" ] || fail "binary Yarn compiler fallback"
  cmp tests/e2e/fixtures/yarn-package.json "$yarn_project/package.json" || fail "binary Yarn manifest changed"
  cmp tests/e2e/fixtures/root-yarn.lock "$yarn_project/yarn.lock" || fail "binary Yarn lock changed"
  printf '[PASS] binary Yarn discovery and graph without Node.js\n'
}

main() {
  build_binary
  isolate_binary
  test_help
  test_version
  test_invalid_option
  test_agent_skill
  test_dry_run
  test_uv_tracking
  test_uv_saved_ledger
  test_conda_tracking
  test_pixi_tracking
  test_native_tracking pdm pyproject.toml 1
  test_native_tracking pip requirements.txt 0
  test_native_tracking hatch hatch.toml 0
  test_native_tracking poetry pyproject.toml 0
  test_native_tracking pipenv Pipfile 0
  test_maven_tracking
  test_go_tracking
  test_rust_tracking
  test_yarn_tracking
}

main "$@"
