import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { detectGradleProject, loadGradleProject } from "../../../../../src/mgrs/java/gradle/index";

const FIXTURE = resolve(import.meta.dirname, "../../../../e2e/fixtures/gradle");

const summarize = (declaration: { name: string; value: string; kind: string; scope: string }) =>
  `${declaration.kind}[${declaration.scope}] ${declaration.name}=${declaration.value}`;

test("gradle: reads forces, substitutions, platforms, constraints and strict versions", () => {
  const project = loadGradleProject(join(FIXTURE, "build.gradle.kts"), FIXTURE);
  const { nativeProject } = project;
  assert.equal(nativeProject.manager, "gradle");
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "override[] com.google.guava:guava=33.3.1-jre",
    "source[] commons-logging:commons-logging=module:org.slf4j:jcl-over-slf4j:2.0.16",
    "constraint[platform] org.springframework.boot:spring-boot-dependencies=3.3.4",
    "constraint[] io.netty:netty-handler=4.1.115.Final",
    "override[] org.yaml:snakeyaml=2.3",
  ]);
  assert.equal(nativeProject.packageCount, 2);
  assert.deepEqual(project.config.overrides, { "com.google.guava:guava": "33.3.1-jre" });
  assert.equal(detectGradleProject(FIXTURE), true);
});

test("gradle: reads shorthand strict versions and ext variables", () => {
  const root = mkdtempSync(join(tmpdir(), "gradle-"));
  const script = [
    "ext { okhttp = '4.12.0' }",
    "dependencies {",
    "  implementation 'com.squareup.okhttp3:okhttp:' + okhttp",
    '  implementation "org.slf4j:slf4j-api:2.0.16!!"',
    "  implementation(group: 'io.netty', name: 'netty-codec', version: '4.1.115.Final') { force = true }",
    "}",
  ].join("\n");
  writeFileSync(join(root, "build.gradle"), script);
  const project = loadGradleProject(join(root, "build.gradle"), root);
  assert.deepEqual(project.nativeProject.declarations.map(summarize), [
    "override[] org.slf4j:slf4j-api=2.0.16",
    "override[] io.netty:netty-codec=4.1.115.Final",
  ]);
});
