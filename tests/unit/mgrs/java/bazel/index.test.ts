import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { loadBazelProject } from "../../../../../src/mgrs/java/bazel/index";

const FIXTURE = resolve("tests/e2e/fixtures/bazel");

const WORKSPACE_LINES = [
  'load("@rules_jvm_external//:defs.bzl", "maven_install")',
  'load("@rules_jvm_external//:specs.bzl", "maven")',
  "maven_install(",
  '    name = "deps",',
  '    artifacts = ["junit:junit:4.13.2", maven.artifact("g", "a", "1.0", force_version = True)],',
  '    override_targets = {"g:b": "@//third_party:b"},',
  ")",
];

const summarize = (declaration: { name: string; value: string; kind: string; scope: string }) =>
  `${declaration.kind}[${declaration.scope}] ${declaration.name}=${declaration.value}`;

test("bazel: reads bzlmod maven extension tags with local constants", () => {
  const project = loadBazelProject(join(FIXTURE, "MODULE.bazel"), FIXTURE);
  const { nativeProject } = project;
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "pin[] com.google.guava:guava=33.3.1-jre",
    "pin[] com.fasterxml.jackson.core:jackson-databind=2.18.12",
    "override[] com.fasterxml.jackson.core:jackson-core=2.18.11",
    "constraint[] org.springframework.boot:spring-boot-dependencies=3.3.4",
    "source[] com.google.code.findbugs:jsr305=@//third_party:jsr305",
  ]);
  assert.deepEqual(nativeProject.sources, ["MODULE.bazel"]);
  assert.equal(nativeProject.packageCount, 5);
});

test("bazel: tracks transitive dependents from maven_install.json", () => {
  const project = loadBazelProject(join(FIXTURE, "MODULE.bazel"), FIXTURE);
  const tracking = Object.values(project.nativeProject.tracking)[0];
  assert.equal(tracking.complete, true);
  assert.deepEqual(tracking.dependents["com.google.code.findbugs:jsr305"], [
    "com.google.guava:guava",
  ]);
  assert.deepEqual(tracking.dependents["com.fasterxml.jackson.core:jackson-core"], [
    "com.fasterxml.jackson.core:jackson-core",
    "com.fasterxml.jackson.core:jackson-databind",
  ]);
});

test("bazel: reads WORKSPACE maven_install and reports a missing lockfile", () => {
  const root = mkdtempSync(join(tmpdir(), "bazel-"));
  writeFileSync(join(root, "WORKSPACE"), WORKSPACE_LINES.join("\n"));
  const project = loadBazelProject(join(root, "WORKSPACE"), root);
  assert.deepEqual(project.nativeProject.declarations.map(summarize), [
    "override[repository:deps] g:a=1.0",
    "source[repository:deps] g:b=@//third_party:b",
  ]);
  const tracking = Object.values(project.nativeProject.tracking)[0];
  assert.equal(tracking.complete, false);
  assert.equal(tracking.diagnostic?.reason, "missing-lockfile");
});

test("bazel: loading a constant ignores inactive macros and invoking a macro reports unsupported usage", () => {
  const root = mkdtempSync(join(tmpdir(), "bazel-"));
  const path = join(root, "WORKSPACE");
  const library = [
    'load("@rules_jvm_external//:defs.bzl", "maven_install")',
    'VERSION = "1.0"',
    "def unused():",
    '    maven_install(artifacts = ["g:test:2.0"], version_conflict_policy = "pinned")',
  ].join("\n");
  writeFileSync(join(root, "versions.bzl"), library);
  const workspace = [
    'load(":versions.bzl", "VERSION", "unused")',
    'maven_install(artifacts = ["g:prod:" + VERSION], version_conflict_policy = "pinned")',
  ].join("\n");
  writeFileSync(path, workspace);
  const project = loadBazelProject(path, root);
  assert.deepEqual(project.nativeProject.declarations.map(summarize), ["pin[] g:prod=1.0"]);
  writeFileSync(path, workspace + "\nunused()");
  assert.throws(() => loadBazelProject(path, root), /macro.*unused/);
});
