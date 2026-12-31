#!/bin/sh
set -eu

verify_tarball() {
  actual=$(node --input-type=module -e '
    import { createHash } from "node:crypto";
    import { readFileSync } from "node:fs";
    const bytes = readFileSync(process.argv[1]);
    const digest = createHash("sha512").update(bytes).digest("base64");
    process.stdout.write("sha512-" + digest);
  ' -- candidate.tgz)
  if [ "$actual" != "$integrity" ]; then
    printf '%s\n' 'npm tarball integrity mismatch' >&2
    return 1
  fi
}

write_lockfile() {
  printf '%s\n' '{"private":true,"dependencies":{"pastoralist":"file:candidate.tgz"}}' >package.json
  jq -n --slurpfile manifest package.json --arg version "$version" --arg integrity "$integrity" '{
    lockfileVersion: 3,
    packages: {
      "": { dependencies: $manifest[0].dependencies },
      "node_modules/pastoralist": {
        version: $version,
        resolved: $manifest[0].dependencies.pastoralist,
        integrity: $integrity,
        bin: { pastoralist: "dist/index.js" }
      }
    }
  }' >package-lock.json
}

main() {
  tarball="${1:?npm tarball path is required}"
  version="${2:?package version is required}"
  integrity="${3:?package integrity is required}"
  smoke_dir=$(mktemp -d "$PWD/.npm-uv-smoke.XXXXXX")
  trap 'rm -rf "$smoke_dir"' EXIT
  cp "$tarball" "$smoke_dir/candidate.tgz"
  cd "$smoke_dir"
  verify_tarball
  write_lockfile
  npm ci --offline --ignore-scripts --no-audit --no-fund
  PASTORALIST_CLI="$smoke_dir/node_modules/.bin/pastoralist" bash /app/test.sh
}

main "$@"
