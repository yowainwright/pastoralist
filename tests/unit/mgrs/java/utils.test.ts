import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  coordinateScope,
  isJavaInput,
  javaInputManager,
  javaOverrides,
  javaDeclaration,
  javaRelativePath,
  parseMavenCoordinate,
} from "../../../../src/mgrs/java/utils";

test("java: maps build files to their manager", () => {
  assert.equal(javaInputManager("/repo/pom.xml"), "maven");
  assert.equal(javaInputManager("/repo/build.gradle.kts"), "gradle");
  assert.equal(javaInputManager("/repo/settings.gradle"), "gradle");
  assert.equal(javaInputManager("/repo/MODULE.bazel"), "bazel");
  assert.equal(javaInputManager("/repo/WORKSPACE.bazel"), "bazel");
  assert.equal(javaInputManager("/repo/third_party/maven.bzl"), "bazel");
  assert.equal(javaInputManager("/repo/package.json"), undefined);
  assert.equal(isJavaInput("/repo/pyproject.toml"), false);
});

const COORDINATE_CASES: Array<[string, Record<string, string>]> = [
  ["com.google.guava:guava", { group: "com.google.guava", artifact: "guava", version: "" }],
  [
    "junit:junit:4.13.2@pom",
    { group: "junit", artifact: "junit", version: "4.13.2", packaging: "pom" },
  ],
  ["g:a:jar:1.0", { group: "g", artifact: "a", version: "1.0", packaging: "jar" }],
  ["g:a:1.0:sources", { group: "g", artifact: "a", version: "1.0", classifier: "sources" }],
  [
    "g:a:jar:tests:1.0",
    { group: "g", artifact: "a", version: "1.0", packaging: "jar", classifier: "tests" },
  ],
];

test("java: parses rules_jvm_external coordinate forms", () => {
  COORDINATE_CASES.forEach(([input, expected]) => {
    assert.deepEqual(parseMavenCoordinate(input), expected);
  });
  assert.throws(() => parseMavenCoordinate("guava"), /Unsupported Maven coordinate/);
  assert.throws(() => parseMavenCoordinate("g::1.0"), /Unsupported Maven coordinate/);
});

test("java: scopes non-default packaging and classifiers", () => {
  const coordinate = parseMavenCoordinate("g:a:pom:tests:1.0");
  assert.equal(coordinateScope(coordinate), "packaging=pom; classifier=tests");
  assert.equal(coordinateScope(parseMavenCoordinate("g:a:jar:1.0"), "dev"), "dev");
});

test("java: overrides keep the first scope-less override per name", () => {
  const first = javaDeclaration({
    name: "g:a",
    value: "1.0",
    kind: "override",
    source: "pom.xml",
    scope: "",
  });
  const second = Object.assign({}, first, { value: "2.0" });
  const scoped = Object.assign({}, first, { name: "g:b", scope: "profile:ci" });
  const kind = "constraint" as const;
  const constraint = Object.assign({}, first, { name: "g:c", kind });
  const overrides = javaOverrides([first, second, scoped, constraint], "pom.xml");
  assert.deepEqual(overrides, { "g:a": "1.0" });
});

test("java: rejects paths outside the project root", () => {
  const root = mkdtempSync(join(tmpdir(), "java-utils-"));
  mkdirSync(join(root, "app"));
  writeFileSync(join(root, "app", "pom.xml"), "<project/>");
  assert.equal(javaRelativePath(root, join(root, "app", "pom.xml")), "app/pom.xml");
  assert.throws(() => javaRelativePath(join(root, "app"), root), /escapes/);
});
