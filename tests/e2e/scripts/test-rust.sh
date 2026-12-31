#!/bin/sh

set -eu

run_cargo() {
  (cd "$project" && cargo "$@")
}

assert_resolution() {
  node --input-type=module - "$project" "$fork" "$source" "$scratch" <<'JS'
import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";

const [root, fork, source, scratch] = process.argv.slice(2);
const read = (directory, file) => JSON.parse(readFileSync(join(directory, file), "utf8"));
const name = "pastoralist-cargo-fixture";
const pkg = read(scratch, "metadata.json").packages.find((candidate) => candidate.name === name);
assert.equal(pkg.manifest_path, realpathSync(join(root, fork, "Cargo.toml")));
assert.equal(pkg.version, "1.0.0");
assert.equal(pkg.source, null);
const result = read(scratch, "save.json");
assert.equal(result.success, true);
assert.equal(result.overrideCount, 1);
const [entry] = Object.values(read(root, ".pastoralistrc").appendix);
assert.equal(entry.ecosystem, "Cargo");
assert.equal(entry.native.source, source);
assert.equal(entry.native.scope, "crates-io");
assert.deepEqual(JSON.parse(entry.native.value), { key: "patch-alias", target: { package: name, path: `./${fork}` } });
assert.deepEqual(entry.dependents, { app: `${name}@1.0.0` });
assert.equal(read(scratch, "repeat.json").updated, false);
process.stdout.write(`${source} => ${fork}. Cargo and Pastoralist agree on the selected fork.\n`);
JS
}

save_and_compare() {
  run_cargo generate-lockfile --offline
  run_cargo metadata --locked --offline --all-features --format-version 1 >"$scratch/metadata.json"
  cp "$project/Cargo.lock" "$scratch/saved-lock"
  "$@" --root "$project" --path Cargo.toml --outputFormat json >"$scratch/save.json"
  cp "$project/.pastoralistrc" "$scratch/saved-appendix"
  "$@" --root "$project" --outputFormat json >"$scratch/repeat.json"
  cmp "$project/.pastoralistrc" "$scratch/saved-appendix"
  cmp "$project/Cargo.lock" "$scratch/saved-lock"
  for manifest in Cargo.toml app/Cargo.toml fork/Cargo.toml config-fork/Cargo.toml; do
    cmp "$fixtures/$manifest" "$project/$manifest"
  done
  assert_resolution
}

compare_manifest() {
  project="$scratch/manifest"
  cp -R "$fixtures" "$project"
  fork=fork
  source=Cargo.toml
  "$@" --root "$project" --path Cargo.toml --dry-run --outputFormat json >"$scratch/preview.json"
  [ ! -e "$project/.pastoralistrc" ]
  [ ! -e "$project/Cargo.lock" ]
  save_and_compare "$@"
}

compare_config() {
  project="$scratch/config"
  cp -R "$fixtures" "$project"
  fork=config-fork
  source=.cargo/config.toml
  mkdir "$project/.cargo"
  printf '%s\n' '[patch.crates-io]' \
    'patch-alias = { package = "pastoralist-cargo-fixture", path = "./config-fork" }' >"$scratch/config.toml"
  cp "$scratch/config.toml" "$project/$source"
  save_and_compare "$@"
  cmp "$scratch/config.toml" "$project/$source"
}

main() {
  fixtures="${1:?Expected a fixture directory}"
  shift
  cargo --version
  scratch=$(mktemp -d "$PWD/cargo-tracking.XXXXXX")
  trap 'rm -rf "$scratch"' EXIT
  export CARGO_HOME="$scratch/cargo-home" CARGO_NET_OFFLINE=true RUSTUP_AUTO_INSTALL=0
  compare_manifest "$@"
  compare_config "$@"
}

main "$@"
