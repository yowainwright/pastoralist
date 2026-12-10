import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { readPixiSnapshot } from "../../../../../../src/mgrs/py/pixi/lockfile";

test("pixi: native lock snapshots keep environment and ecosystem identity", () => {
  const path = resolve("tests/e2e/fixtures/pixi/pixi.lock");
  const snapshot = readPixiSnapshot(path);
  const first = snapshot.scopes["environment:conflict-a; platform:linux-64"];
  const second = snapshot.scopes["environment:conflict-b; platform:linux-64"];
  assert.match(first.find((entry) => entry.pypi)?.pypi ?? "", /numpy-1\.21\.0/);
  assert.match(second.find((entry) => entry.pypi)?.pypi ?? "", /numpy-2\.0\.0/);
  assert.equal(second.filter((entry) => entry.pypi).length, 1);
  assert.ok(first.some((entry) => entry.conda));
});
