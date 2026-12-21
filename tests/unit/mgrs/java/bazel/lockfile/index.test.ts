import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  lockedName,
  readMavenInstallLock,
} from "../../../../../../src/mgrs/java/bazel/lockfile/index";

const FIXTURE = resolve("tests/e2e/fixtures/bazel/maven_install.json");

test("bazel lockfile: reads v2 artifacts and dependency edges", () => {
  const lock = readMavenInstallLock(FIXTURE);
  assert.equal(lock.count, 5);
  assert.deepEqual(lock.packages["com.google.guava:guava"].dependencies, [
    "com.google.code.findbugs:jsr305",
  ]);
  assert.deepEqual(lock.ids["com.google.guava:guava"], ["com.google.guava:guava"]);
});

test("bazel lockfile: reads v1 dependency trees", () => {
  const root = mkdtempSync(join(tmpdir(), "bazel-lock-"));
  const path = join(root, "maven_install.json");
  const parentDependencies = ["g:b:2.0"];
  const leafDependencies: string[] = [];
  const dependencies = [
    { coord: "g:a:1.0", directDependencies: parentDependencies },
    { coord: "g:b:2.0", directDependencies: leafDependencies },
  ];
  const tree = { dependencies };
  const document = { dependency_tree: tree };
  writeFileSync(path, JSON.stringify(document));
  const lock = readMavenInstallLock(path);
  assert.equal(lock.count, 2);
  const parent = lock.ids["g:a"][0];
  assert.equal(lockedName(parent), "g:a");
  assert.equal(lock.packages[parent].dependencies.length, 1);
});

test("bazel lockfile: rejects unknown formats", () => {
  const root = mkdtempSync(join(tmpdir(), "bazel-lock-"));
  const path = join(root, "maven_install.json");
  const document = { hello: "world" };
  writeFileSync(path, JSON.stringify(document));
  assert.throws(() => readMavenInstallLock(path));
  writeFileSync(path, '{"version":"4","artifacts":{}}');
  assert.throws(() => readMavenInstallLock(path));
});
