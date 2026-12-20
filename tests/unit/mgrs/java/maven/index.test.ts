import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { loadMavenProject } from "../../../../../src/mgrs/java/maven/index";

const FIXTURE = resolve("tests/e2e/fixtures/maven");

const summarize = (declaration: { name: string; value: string; kind: string; source: string }) =>
  `${declaration.kind} ${declaration.source} ${declaration.name}=${declaration.value}`;

test("maven: reads dependencyManagement across the reactor with inherited properties", () => {
  const project = loadMavenProject(join(FIXTURE, "pom.xml"), FIXTURE);
  const { nativeProject, config } = project;
  assert.equal(nativeProject.manager, "maven");
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "override pom.xml com.fasterxml.jackson.core:jackson-databind=2.18.11",
    "constraint pom.xml org.springframework.boot:spring-boot-dependencies=3.3.4",
    "override core/pom.xml org.yaml:snakeyaml=2.3",
  ]);
  assert.deepEqual(nativeProject.sources, ["pom.xml", "core/pom.xml"]);
  assert.equal(nativeProject.manifests.length, 2);
  assert.deepEqual(config.overrides, { "com.fasterxml.jackson.core:jackson-databind": "2.18.11" });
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

const writeProfileReactor = () => {
  const root = mkdtempSync(join(tmpdir(), "maven-"));
  const path = join(root, "pom.xml");
  const managed =
    "<dependencyManagement><dependencies><dependency><groupId>g</groupId><artifactId>a</artifactId><version>${lib.version}</version></dependency></dependencies></dependencyManagement>";
  const base = "<properties><lib.version>1</lib.version></properties>";
  const profile = "<properties><lib.version>2</lib.version></properties>";
  const modules = "<modules><module>extra</module></modules>";
  const profiles = `<profiles><profile><id>ci</id>${profile}${managed}${modules}</profile></profiles>`;
  const direct =
    "<dependencies><dependency><groupId>g</groupId><artifactId>a</artifactId></dependency></dependencies>";
  writeFileSync(path, `<project>${base}${managed}${direct}${profiles}</project>`);
  mkdirSync(join(root, "extra"));
  writeFileSync(join(root, "extra/pom.xml"), `<project>${base}${managed}</project>`);
  return path;
};

test("maven: profile properties and modules stay scoped to their profile", () => {
  const path = writeProfileReactor();
  const { nativeProject, config } = loadMavenProject(path);
  const records = nativeProject.declarations.map(({ source, scope, value }) => [
    source,
    scope,
    value,
  ]);
  assert.deepEqual(records, [
    ["pom.xml", "", "1"],
    ["pom.xml", "profile:ci", "2"],
    ["extra/pom.xml", "profile:ci", "1"],
  ]);
  assert.equal(config.dependencies["g:a"], "1");
});
