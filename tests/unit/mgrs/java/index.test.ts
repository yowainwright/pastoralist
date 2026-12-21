import { test } from "node:test";
import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { javaInputRoot, loadJavaProject } from "../../../../src/mgrs/java/index";

const FIXTURES = resolve("tests/e2e/fixtures");

test("java: loads by file type and roots Bazel inputs at the workspace", () => {
  const bazel = join(FIXTURES, "bazel");
  const versions = join(bazel, "third_party", "versions.bzl");
  assert.equal(javaInputRoot(versions), bazel);
  assert.equal(javaInputRoot(join(FIXTURES, "maven", "pom.xml")), join(FIXTURES, "maven"));
  const project = loadJavaProject(join(bazel, "MODULE.bazel"), bazel);
  assert.equal(project.nativeProject.manager, "bazel");
  assert.throws(() => loadJavaProject(join(FIXTURES, "uv", "pyproject.toml")), /Unsupported/);
});
