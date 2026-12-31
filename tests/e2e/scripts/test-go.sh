#!/bin/sh

set -eu

export GOENV=off GOFLAGS='' GOTOOLCHAIN=local GOPROXY=off GOSUMDB=off

read_go() {
  GOWORK=off go mod edit -json "$project/app/go.mod" >"$scratch/mod-native.json"
  GOWORK=off go work edit -json "$project/go.work" >"$scratch/work-native.json"
  (cd "$project/app" && GOWORK=off go list -m -json example.com/lib) >"$scratch/mod-resolved.json"
  (cd "$project" && GOWORK="$project/go.work" go list -m -json example.com/lib) >"$scratch/work-resolved.json"
}

save_and_repeat() {
  label="${1:?Expected a fixture label}"
  root="${2:?Expected a project root}"
  manifest="${3:?Expected a manifest filename}"
  shift 3
  "$@" --root "$root" --path "$manifest" --outputFormat json >"$scratch/$label-save.json"
  cp "$root/.pastoralistrc" "$scratch/$label-ledger.json"
  "$@" --root "$root" --path "$manifest" --outputFormat json >"$scratch/$label-repeat.json"
  cmp "$root/.pastoralistrc" "$scratch/$label-ledger.json"
}

compare_results() {
  node --input-type=module - "$scratch" <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const directory = process.argv[2];
const read = (file) => JSON.parse(readFileSync(resolve(directory, `${file}.json`), "utf8"));
const fields = ({ name, scope, value, source }) => ({ name, scope, value, source });
const cases = [
  ["mod", "go.mod", "v1.2.3", "../module-fork", "module-fork"],
  ["work", "go.work", "", "./workspace-fork", "workspace-fork"],
];

for (const [label, source, scope, value, fork] of cases) {
  const native = read(`${label}-native`);
  const expected = { name: "example.com/lib", scope, value, source };
  assert.equal(native.Replace.length, 1);
  const [{ Old, New }] = native.Replace;
  const nativeValue = New.Version ? `${New.Path}@${New.Version}` : New.Path;
  assert.deepEqual({ name: Old.Path, scope: Old.Version ?? "", value: nativeValue, source }, expected);
  const saved = read(`${label}-save`);
  assert.equal(saved.success, true);
  assert.equal(saved.updated, true);
  assert.equal(saved.overrideCount, 1);
  assert.deepEqual(saved.nativeDeclarations.map(fields), [expected]);
  const ledger = read(`${label}-ledger`).appendix;
  assert.deepEqual(Object.keys(ledger), [saved.nativeDeclarations[0].key]);
  assert.deepEqual(Object.values(ledger).map((entry) => fields(entry.native)), [expected]);
  assert.equal(read(`${label}-repeat`).updated, false);
  const resolved = read(`${label}-resolved`);
  assert.equal(resolved.Version, "v1.2.3");
  assert.equal(resolved.Replace.Dir, resolve(directory, "project", fork));
  process.stdout.write(`${source}: ${expected.name} ${scope || "(all versions)"} => ${value}, Go selected ${fork}\n`);
}
assert.deepEqual(read("work-native").Use.map(({ DiskPath }) => DiskPath), ["./app"]);
JS
}

main() {
  fixtures="${1:?Expected a fixture directory}"
  shift
  go version
  scratch=$(mktemp -d "$PWD/go-tracking.XXXXXX")
  trap 'rm -rf "$scratch"' EXIT
  project="$scratch/project"
  cp -R "$fixtures" "$project"
  read_go
  save_and_repeat mod "$project/app" go.mod "$@"
  save_and_repeat work "$project" go.work "$@"
  compare_results
  cmp "$fixtures/app/go.mod" "$project/app/go.mod"
  cmp "$fixtures/go.work" "$project/go.work"
  cmp "$fixtures/module-fork/go.mod" "$project/module-fork/go.mod"
  cmp "$fixtures/workspace-fork/go.mod" "$project/workspace-fork/go.mod"
  printf 'Both repeat saves preserved the appendix and manifest bytes\n'
}

main "$@"
