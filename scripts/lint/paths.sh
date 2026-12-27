#!/bin/sh
set -eu

main() {
  tools=$(jiti scripts/lint/tools.ts paths)
  find tests/unit app/tests/unit app/src -type f -name '*.test.ts' \
    -exec "$tools/fs-lint" check -- {} +
  find scripts -type f -name '*.mjs' \
    -exec "$tools/fs-lint" check -- {} +
}

main "$@"
