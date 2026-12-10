import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  detectJavaManagers,
  javaInputRoot,
  loadJavaProject,
  resolveJavaInput,
} from "../../../../src/mgrs/java/index";

const FIXTURES = resolve(import.meta.dirname, "../../../e2e/fixtures");

test("java: detects each build tool and resolves its input", () => {
  assert.deepEqual(detectJavaManagers(join(FIXTURES, "maven")), ["maven"]);
  assert.deepEqual(detectJavaManagers(join(FIXTURES, "gradle")), ["gradle"]);
  assert.deepEqual(detectJavaManagers(join(FIXTURES, "bazel")), ["bazel"]);
  assert.equal(resolveJavaInput(join(FIXTURES, "maven")), join(FIXTURES, "maven", "pom.xml"));
  assert.equal(resolveJavaInput(join(FIXTURES, "uv")), undefined);
});

test("java: refuses to guess between several Java build tools", () => {
  const root = mkdtempSync(join(tmpdir(), "java-"));
  writeFileSync(join(root, "pom.xml"), "<project/>");
  writeFileSync(join(root, "build.gradle"), "");
  assert.throws(() => resolveJavaInput(root), /--path/);
});

test("java: loads by file type and roots Bazel inputs at the workspace", () => {
  const bazel = join(FIXTURES, "bazel");
  const versions = join(bazel, "third_party", "versions.bzl");
  assert.equal(javaInputRoot(versions), bazel);
  assert.equal(javaInputRoot(join(FIXTURES, "maven", "pom.xml")), join(FIXTURES, "maven"));
  const project = loadJavaProject(join(bazel, "MODULE.bazel"), bazel);
  assert.equal(project.nativeProject.manager, "bazel");
  assert.throws(() => loadJavaProject(join(FIXTURES, "uv", "pyproject.toml")), /Unsupported/);
});
