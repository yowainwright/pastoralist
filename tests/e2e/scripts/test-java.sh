#!/bin/bash

set -euo pipefail

run_cli() {
  node /app/pastoralist/index.js --root /app/project --path pom.xml --outputFormat json "$@"
}

check_tracking() {
  cp -R fixtures project
  run_cli --dry-run >dry-run.json
  jq -e '.success and .updated == false' dry-run.json >/dev/null
  test ! -e project/.pastoralistrc
  run_cli >result.json
  cp project/.pastoralistrc ledger.json
  jq -e --slurpfile ledger ledger.json --slurpfile preview dry-run.json '
    .success and .updated and .nativeDeclarations == $preview[0].nativeDeclarations and
    ([.nativeDeclarations[].key] | sort) == ($ledger[0].appendix | keys)
  ' result.json >/dev/null
  run_cli >repeat.json
  jq -e '.success and .updated == false' repeat.json >/dev/null
  cmp ledger.json project/.pastoralistrc
  cmp fixtures/pom.xml project/pom.xml
}

maven_version() {
  local module="${1:?Expected a Maven module}" path="${2:?Expected a dependency path}"
  local project="/projects/m:project[m:artifactId='$module']"
  local dependency="m:dependency[m:groupId='org.apache.commons' and m:artifactId='commons-lang3']"
  xmlstarlet sel -N m=http://maven.apache.org/POM/4.0.0 -t -v \
    "$project/$path/$dependency/m:version" effective-pom.xml
}

check_maven() {
  local parent child direct name=org.apache.commons:commons-lang3
  parent=$(maven_version parent m:dependencyManagement/m:dependencies)
  child=$(maven_version consumer m:dependencyManagement/m:dependencies)
  direct=$(maven_version consumer m:dependencies)
  test "$parent" != "$child"
  test "$child" = "$direct"
  printf '%s\n' "$name:$parent" "$name:$child" | sort >maven-managed.txt
  jq -er '.nativeDeclarations[] | .name + ":" + .value' result.json | sort >tracked-managed.txt
  diff -u maven-managed.txt tracked-managed.txt
  jq -e --arg name "$name" --arg parent "$parent" '.appliedOverrides[$name] == $parent' result.json >/dev/null
  jq -e --arg name "$name" --arg version "$direct" '
    any(.appendix[]; .native.value == $version and .dependents.consumer == ($name + "@" + $version))
  ' ledger.json >/dev/null
  cmp fixtures/consumer/pom.xml project/consumer/pom.xml
}

main() {
  check_tracking
  check_maven
  echo "pom.xml native comparison passed"
}

main "$@"
