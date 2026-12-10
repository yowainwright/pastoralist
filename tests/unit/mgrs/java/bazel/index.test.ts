import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  detectBazelProject,
  loadBazelProject,
  resolveBazelInput,
} from "../../../../../src/mgrs/java/bazel/index";

const FIXTURE = resolve(import.meta.dirname, "../../../../e2e/fixtures/bazel");

const summarize = (declaration: { name: string; value: string; kind: string; scope: string }) =>
  `${declaration.kind}[${declaration.scope}] ${declaration.name}=${declaration.value}`;

test("bazel: reads bzlmod maven extension tags with loaded constants", () => {
  const project = loadBazelProject(join(FIXTURE, "MODULE.bazel"), FIXTURE);
  const { nativeProject } = project;
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "pin[] com.google.guava:guava=33.3.1-jre",
    "pin[] com.fasterxml.jackson.core:jackson-databind=2.17.2",
    "override[] com.fasterxml.jackson.core:jackson-core=2.17.2",
    "constraint[] org.springframework.boot:spring-boot-dependencies=3.3.4",
    "source[] com.google.code.findbugs:jsr305=@//third_party:jsr305",
  ]);
  assert.deepEqual(nativeProject.sources, ["MODULE.bazel", "third_party/versions.bzl"]);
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

const WORKSPACE_LINES = [
  'load("@rules_jvm_external//:defs.bzl", "maven_install")',
  'load("@rules_jvm_external//:specs.bzl", "maven")',
  "maven_install(",
  '    name = "deps",',
  '    artifacts = ["junit:junit:4.13.2", maven.artifact("g", "a", "1.0", force_version = True)],',
  '    override_targets = {"g:b": "@//third_party:b"},',
  ")",
];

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

test("bazel: requires rules_jvm_external evidence before claiming a workspace", () => {
  const root = mkdtempSync(join(tmpdir(), "bazel-"));
  writeFileSync(join(root, "MODULE.bazel"), 'bazel_dep(name = "rules_js", version = "2.0.0")\n');
  assert.equal(detectBazelProject(root), false);
  mkdirSync(join(root, "workspace"));
  assert.equal(detectBazelProject(root), false);
  assert.equal(resolveBazelInput(root), join(root, "MODULE.bazel"));
  assert.equal(detectBazelProject(FIXTURE), true);
});
