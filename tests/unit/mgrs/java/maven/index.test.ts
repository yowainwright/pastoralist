import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { detectMavenProject, loadMavenProject } from "../../../../../src/mgrs/java/maven/index";

const FIXTURE = resolve(import.meta.dirname, "../../../../e2e/fixtures/maven");

const summarize = (declaration: { name: string; value: string; kind: string; source: string }) =>
  `${declaration.kind} ${declaration.source} ${declaration.name}=${declaration.value}`;

test("maven: reads dependencyManagement across the reactor with inherited properties", () => {
  const project = loadMavenProject(join(FIXTURE, "pom.xml"), FIXTURE);
  const { nativeProject, config } = project;
  assert.equal(nativeProject.manager, "maven");
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "override pom.xml com.fasterxml.jackson.core:jackson-databind=2.17.2",
    "constraint pom.xml org.springframework.boot:spring-boot-dependencies=3.3.4",
    "override core/pom.xml org.yaml:snakeyaml=2.17.2",
  ]);
  assert.deepEqual(nativeProject.sources, ["pom.xml", "core/pom.xml"]);
  assert.equal(nativeProject.manifests.length, 2);
  assert.deepEqual(config.overrides, { "com.fasterxml.jackson.core:jackson-databind": "2.17.2" });
  assert.equal(detectMavenProject(FIXTURE), true);
});

test("maven: scopes profile-managed versions and keeps unresolved properties verbatim", () => {
  const root = mkdtempSync(join(tmpdir(), "maven-"));
  const managed =
    "<dependencyManagement><dependencies><dependency><groupId>g</groupId><artifactId>a</artifactId><version>${missing}</version></dependency></dependencies></dependencyManagement>";
  const profile = `<profiles><profile><id>ci</id>${managed.replace("${missing}", "1.0")}</profile></profiles>`;
  writeFileSync(
    join(root, "pom.xml"),
    `<project><groupId>g</groupId><artifactId>root</artifactId><version>1</version>${profile}</project>`,
  );
  const project = loadMavenProject(join(root, "pom.xml"), root);
  const [declaration] = project.nativeProject.declarations;
  assert.equal(declaration.scope, "profile:ci");
  assert.deepEqual(project.config.overrides, {});
  mkdirSync(join(root, "bad"));
  writeFileSync(join(root, "bad", "pom.xml"), `<project>${managed}</project>`);
  const external = loadMavenProject(join(root, "bad", "pom.xml"), root);
  assert.equal(external.nativeProject.declarations[0].value, "${missing}");
});
