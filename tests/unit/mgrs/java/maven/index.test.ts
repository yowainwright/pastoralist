import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { loadMavenProject } from "../../../../../src/mgrs/java/maven/index";

const pom = readFileSync(resolve("tests/e2e/fixtures/maven/pom.xml"), "utf8");

const load = (t: TestContext, text: string) => {
  const root = mkdtempSync(join(tmpdir(), "maven-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, "pom.xml");
  writeFileSync(path, text);
  const project = loadMavenProject(path, root);
  return project;
};

test("maven: reads only project dependency management and expands local properties", (t) => {
  const version = "${project.version}-SNAPSHOT";
  const changed = pom.replace("2.1", version);
  const plugin =
    "<build><plugins><plugin><dependencies><dependency/></dependencies></plugin></plugins></build>";
  const { config, nativeProject } = load(t, changed.replace("</project>", plugin + "</project>"));
  assert.deepEqual(config.overrides, { "org.example:library": "1.0-SNAPSHOT" });
  assert.deepEqual(config.dependencies, { "org.example:library": "" });
  assert.equal(nativeProject.declarations?.length, 2);
  const bom = nativeProject.declarations?.[1];
  assert.equal(bom?.kind, "constraint");
  assert.equal(bom?.name, "org.example:platform");
  assert.equal(bom?.scope, "packaging=pom");
});

test("maven: a managed pom without import scope is an override", (t) => {
  const { nativeProject } = load(t, pom.replace("<scope>import</scope>", ""));
  assert.equal(nativeProject.declarations?.[1].kind, "override");
});

test("maven: rejects unresolvable or incomplete declarations", (t) => {
  assert.throws(() => load(t, pom.replace("2.1", "${missing}")), /Unknown Maven property/);
  assert.throws(() => load(t, pom.replace("2.1", "${library.version}")), /Unresolved/);
  assert.throws(() => load(t, pom.replace("2.1", "${broken")), /Unresolved/);
  assert.throws(() => load(t, pom.replace("<version>3.0</version>", "")), /managed version/);
  assert.throws(() => load(t, pom.replace("<type>pom</type>", "")), /requires type pom/);
  assert.throws(() => load(t, pom.replace("<artifactId>platform</artifactId>", "")), /artifactId/);
});

test("maven: rejects duplicate dependency sections and malformed managed lists", (t) => {
  const duplicate = pom.replace("</project>", "<dependencyManagement/></project>");
  assert.throws(() => load(t, duplicate), /Duplicate/);
  const malformed = pom.replace("<dependencies>", "<dependencies><invalid/>");
  assert.throws(() => load(t, malformed), /dependencies/);
});

test("maven: rejects unsupported models and multi-POM features", (t) => {
  assert.throws(() => load(t, "<model/>"), /project/);
  assert.throws(() => load(t, pom.replace("4.0.0</model", "4.1.0</model")), /modelVersion/);
  assert.throws(() => load(t, pom.replace("<version>1.0</version>", "")), /version/);
  ["parent", "profiles", "modules", "subprojects"].forEach((tag) => {
    const content = pom.replace("</project>", `<${tag}/></project>`);
    assert.throws(() => load(t, content), /Single-POM/);
  });
});

test("maven: rejects an input outside the selected root", () => {
  const path = resolve("tests/e2e/fixtures/maven/pom.xml");
  assert.throws(() => loadMavenProject(path, resolve("src")), /escapes/);
});
