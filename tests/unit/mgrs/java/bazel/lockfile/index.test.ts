import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { getDependencyUsage } from "../../../../../../src/core/dep-tracker";
import {
  lockedName,
  readBazelTracking,
  readMavenInstallLock,
} from "../../../../../../src/mgrs/java/bazel/lockfile";

const FIXTURE = resolve("tests/e2e/fixtures/bazel");
const V1 = join(FIXTURE, "v1_install.json");
const V2 = join(FIXTURE, "maven_install.json");
const V3 = join(FIXTURE, "v3_install.json");

const INVALID_LOCKS = [
  ["malformed JSON", "{"],
  ["a non-object", "[]"],
  ["an unknown format", "{}"],
  ["missing tables", '{"version":"2","artifacts":{}}'],
  ["v4", '{"version":"4","artifacts":[],"dependencies":{},"repositories":{}}'],
  [
    "a missing legacy version",
    '{"dependency_tree":{"dependencies":[{"coord":"demo:app:1","directDependencies":[]}]}}',
  ],
  [
    "an unknown legacy version",
    '{"dependency_tree":{"version":"9","dependencies":[{"coord":"demo:app:1","directDependencies":[]}]}}',
  ],
  ["an empty legacy tree", '{"dependency_tree":{"version":"0.1.0","dependencies":[]}}'],
  ["a malformed legacy entry", '{"dependency_tree":{"version":"0.1.0","dependencies":[null]}}'],
  [
    "a legacy entry without dependency information",
    '{"dependency_tree":{"version":"0.1.0","dependencies":[{"coord":"demo:app:1"}]}}',
  ],
  [
    "duplicate coordinates",
    '{"dependency_tree":{"version":"0.1.0","dependencies":[{"coord":"g:a:1","dependencies":[]},{"coord":"g:a:1","dependencies":[]}]}}',
  ],
  [
    "invalid direct edges",
    '{"dependency_tree":{"version":"0.1.0","dependencies":[{"coord":"g:a:1","directDependencies":null}]}}',
  ],
  ["a missing v2 shasums table", lockWithShasums("2")],
  ["a null v3 shasums table", lockWithShasums("3", null)],
  ["an empty v3 shasums table", lockWithShasums("3", {})],
  ["a non-string v2 checksum", lockWithShasums("2", { jar: false })],
  ["a blank v3 checksum", lockWithShasums("3", { jar: " " })],
  ["an invalid classifier", lockWithShasums("3", { jar: "0", "jar:tests": "1" })],
  [
    "a blank artifact version",
    '{"version":"3","artifacts":{"demo:app":{"version":" ","shasums":{"jar":"0"}}},"dependencies":{},"repositories":{}}',
  ],
  [
    "a classifier in an artifact key",
    '{"version":"2","artifacts":{"demo:app:jar:tests":{"version":"1","shasums":{"jar":"0"}}},"dependencies":{},"repositories":{}}',
  ],
  [
    "a malformed coordinate",
    '{"version":"2","artifacts":{"bad":{}},"dependencies":{},"repositories":{}}',
  ],
  [
    "a malformed dependency list",
    '{"version":"3","artifacts":{},"dependencies":{"g:a":[false]},"repositories":{}}',
  ],
] as const;

function lockWithShasums(version: "2" | "3", shasums?: unknown) {
  const artifact = { version: "1", shasums };
  const artifacts = { "demo:app": artifact };
  const dependencies = {};
  const repositories = {};
  const content = JSON.stringify({ version, artifacts, dependencies, repositories });
  return content;
}

const writeLock = (t: TestContext, content: string) => {
  const directory = mkdtempSync(join(tmpdir(), "bazel-lock-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "maven_install.json");
  writeFileSync(path, content);
  return path;
};

test("bazel lockfile: v1 retains full coordinates and prefers direct edges", () => {
  const lock = readMavenInstallLock(V1);
  assert.equal(lock.count, 3);
  const [id] = lock.ids["demo:app"];
  assert.equal(id, "demo:app:1.0");
  assert.deepEqual(lock.packages[id].dependencies, ["demo:lib:jar:tests:2.0"]);
  assert.equal(lockedName("demo:lib:jar:tests:2.0"), "demo:lib");
});

test("bazel lockfile: v2 counts artifacts including leaves", () => {
  const lock = readMavenInstallLock(V2);
  const guava = "com.google.guava:guava";
  const jsr305 = "com.google.code.findbugs:jsr305";
  assert.equal(lock.count, 5);
  assert.deepEqual(lock.ids[guava], [guava]);
  assert.deepEqual(lock.packages[guava].dependencies, [jsr305]);
  assert.deepEqual(lock.packages[jsr305].dependencies, []);
});

test("bazel lockfile: v1 selects the binary jar alongside sources", (t) => {
  const path = writeLock(
    t,
    `{
    "dependency_tree": { "version": "0.1.0", "dependencies": [
      { "coord": "demo:lib:jar:sources:1", "directDependencies": [] },
      { "coord": "demo:lib:1", "dependencies": ["demo:child:2"] },
      { "coord": "demo:child:2", "directDependencies": [] }
    ] }
  }`,
  );
  const { tracking } = readBazelTracking(path, ["demo:lib"]);
  assert.equal(tracking.complete, true);
  assert.deepEqual(tracking.dependents["demo:child"], ["demo:lib"]);
});

test("bazel lockfile: ambiguous v1 versions leave usage unknown", (t) => {
  const path = writeLock(
    t,
    `{
    "dependency_tree": { "version": "0.1.0", "dependencies": [
      { "coord": "demo:lib:1", "directDependencies": [] },
      { "coord": "demo:lib:2", "directDependencies": [] }
    ] }
  }`,
  );
  const { tracking } = readBazelTracking(path, ["demo:lib"]);
  assert.equal(tracking.complete, false);
  assert.deepEqual(tracking.missingReferences, ["demo:lib"]);
});

test("bazel lockfile: a classifier alone cannot stand in for the default jar", (t) => {
  const path = writeLock(
    t,
    `{
    "version": "2",
    "artifacts": { "demo:lib": { "version": "1", "shasums": { "tests": "0" } } },
    "dependencies": {}, "repositories": {}
  }`,
  );
  const { tracking } = readBazelTracking(path, ["demo:lib"]);
  assert.equal(tracking.complete, false);
  assert.deepEqual(tracking.missingReferences, ["demo:lib"]);
});

test("bazel lockfile: v3 keeps classifier edges separate from the default jar", () => {
  const lock = readMavenInstallLock(V3);
  assert.equal(lock.count, 3);
  assert.deepEqual(lock.ids["demo:lib"], ["demo:lib", "demo:lib:jar:tests"]);
  assert.deepEqual(lock.packages["demo:lib"].dependencies, []);
  assert.deepEqual(lock.packages["demo:lib:jar:tests"].dependencies, ["demo:shared"]);
});

test("bazel lockfile: each repository has its own parents for a shared artifact", () => {
  const first = readBazelTracking(V1, ["demo:app"]);
  const second = readBazelTracking(V3, ["demo:client"]);
  assert.equal(first.tracking.complete, true);
  assert.equal(second.tracking.complete, true);
  assert.deepEqual(first.tracking.dependents["demo:shared"], ["demo:app"]);
  assert.deepEqual(second.tracking.dependents["demo:shared"], ["demo:client"]);
});

test("bazel lockfile: a dependency key cannot stand in for a missing artifact", (t) => {
  const path = writeLock(
    t,
    `{
    "version": "3",
    "artifacts": { "demo:app": { "version": "1", "shasums": { "jar": null } } },
    "dependencies": { "demo:app": ["demo:absent"], "demo:absent": [] },
    "repositories": {}
  }`,
  );
  const { tracking, packageCount } = readBazelTracking(path, ["demo:app"]);
  assert.equal(packageCount, 1);
  assert.equal(tracking.complete, false);
  assert.deepEqual(tracking.missingReferences, ["demo:absent"]);
  assert.deepEqual(tracking.dependents["demo:app"], ["demo:app"]);
  assert.equal(tracking.dependents["demo:absent"], undefined);
});

test("bazel lockfile: a missing named file never falls back to maven_install.json", () => {
  const lockfile = join(FIXTURE, "missing_install.json");
  const { tracking, packageCount } = readBazelTracking(lockfile, ["com.google.guava:guava"]);
  assert.equal(packageCount, 0);
  assert.equal(tracking.complete, false);
  assert.deepEqual(tracking.diagnostic, { lockfile, reason: "missing-lockfile" });
  assert.deepEqual(tracking.dependents["com.google.guava:guava"], ["com.google.guava:guava"]);
});

test("bazel lockfile: distinguishes unreadable paths from missing files", () => {
  const { tracking } = readBazelTracking(FIXTURE, []);
  assert.equal(tracking.complete, false);
  assert.deepEqual(tracking.diagnostic, { lockfile: FIXTURE, reason: "unreadable-lockfile" });
});

INVALID_LOCKS.forEach(([name, data]) => {
  test(`bazel lockfile: reports ${name} and preserves direct declarations`, (t) => {
    const lockfile = writeLock(t, data);
    assert.throws(() => readMavenInstallLock(lockfile));
    const { tracking, packageCount } = readBazelTracking(lockfile, ["demo:app"]);
    assert.equal(packageCount, 0);
    assert.equal(tracking.complete, false);
    assert.deepEqual(tracking.diagnostic, { lockfile, reason: "invalid-or-unsupported-lockfile" });
    assert.deepEqual(tracking.dependents["demo:app"], ["demo:app"]);
    assert.equal(getDependencyUsage("demo:other", tracking), "unknown");
  });
});
