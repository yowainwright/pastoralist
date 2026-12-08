#!/bin/bash
set -euo pipefail

cli=/app/pastoralist/index.js

track_native() {
  local project="${1:?}" input="${2:?}" count="${3:?}"
  node "$cli" --root "$project" --path "$input" --dry-run --outputFormat json >"$project/dry.json"
  jq -e ".success and .updated == false and (.nativeDeclarations | length) == $count" "$project/dry.json" >/dev/null
  test ! -e "$project/.pastoralistrc"
  node "$cli" --root "$project" --path "$input" --outputFormat json >"$project/result.json"
  jq -e '.success and .unusedOverrideCount == 0' "$project/result.json" >/dev/null
  preserve_native_metadata "$project" "$input"
  reject_native_security "$project" "$input"
  mkdir -p /app/node-only
  ln -sf "$(command -v node)" /app/node-only/node
  env PATH=/app/node-only /app/node-only/node "$cli" --root "$project" --path "$input" --dry-run --outputFormat json >"$project/packaged.json"
  jq -e '.success and .updated == false' "$project/packaged.json" >/dev/null
}

preserve_native_metadata() {
  local project="${1:?}" input="${2:?}"
  jq '(.appendix | keys[0]) as $key | .appendix[$key].ledger = {addedDate:"2026-01-01",reason:"Native compatibility",keep:true}' "$project/.pastoralistrc" >"$project/saved.json"
  cp "$project/saved.json" "$project/.pastoralistrc"
  node "$cli" --root "$project" --path "$input" --outputFormat json >"$project/repeat.json"
  cmp "$project/saved.json" "$project/.pastoralistrc"
  jq -e '.success and .updated == false' "$project/repeat.json" >/dev/null
}

reject_native_security() {
  local project="${1:?}" input="${2:?}"
  if node "$cli" --root "$project" --path "$input" --checkSecurity --outputFormat json >"$project/rejected.json"; then
    return 1
  fi
  jq -e '.success == false' "$project/rejected.json" >/dev/null
  cmp "$project/saved.json" "$project/.pastoralistrc"
}
