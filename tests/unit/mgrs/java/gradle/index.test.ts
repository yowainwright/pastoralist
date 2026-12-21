import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { loadGradleProject } from "../../../../../src/mgrs/java/gradle/index";

const FIXTURE = resolve("tests/e2e/fixtures/gradle");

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
});

test("gradle: reads shorthand strict versions and ext variables", () => {
  const root = mkdtempSync(join(tmpdir(), "gradle-"));
  const script = [
    "ext { okhttp = '4.12.0' }",
    "dependencies {",
    "  implementation 'com.squareup.okhttp3:okhttp:' + okhttp",
    '  implementation "org.slf4j:slf4j-api:2.0.16!!"',
    '  implementation "g:range:[1,2[!!1.5"',
    "  implementation(group: 'io.netty', name: 'netty-codec', version: '4.1.115.Final') { force = true }",
    "}",
  ].join("\n");
  writeFileSync(join(root, "build.gradle"), script);
  const project = loadGradleProject(join(root, "build.gradle"), root);
  assert.equal(project.config.dependencies["com.squareup.okhttp3:okhttp"], "4.12.0");
  assert.deepEqual(project.nativeProject.declarations.map(summarize), [
    "override[] org.slf4j:slf4j-api=2.0.16",
    "override[] g:range=[1,2[",
    "override[] io.netty:netty-codec=4.1.115.Final",
  ]);
});

test("gradle: named artifacts retain classifier and extension like string coordinates", () => {
  const root = mkdtempSync(join(tmpdir(), "gradle-"));
  const path = join(root, "build.gradle");
  const script = [
    "def kind = 'tests'",
    "dependencies {",
    "  implementation(group: 'g', name: 'a', version: '1', classifier: kind, ext: 'zip') { force = true }",
    "  implementation(group: 'g', name: 'a', classifier: 'sources') { version { strictly '1' } }",
    "  implementation('g:a:1:tests@zip') { force = true }",
    "}",
  ].join("\n");
  writeFileSync(path, script);
  const { config, nativeProject } = loadGradleProject(path);
  const qualified = "override[packaging=zip; classifier=tests] g:a=1";
  const records = nativeProject.declarations.map(summarize);
  assert.deepEqual(records, [qualified, "override[classifier=sources] g:a=1", qualified]);
  assert.deepEqual(config.overrides, {});
});

test("gradle: selecting settings and the root build yields the same overrides", () => {
  const settings = loadGradleProject(join(FIXTURE, "settings.gradle.kts"));
  const build = loadGradleProject(join(FIXTURE, "build.gradle.kts"));
  assert.deepEqual(settings.config.overrides, build.config.overrides);
});

test("gradle: mismatched delimiters reject an incomplete build", () => {
  const root = mkdtempSync(join(tmpdir(), "gradle-"));
  const path = join(root, "build.gradle");
  writeFileSync(path, "dependencies { implementation('g:a:1' ] }");
  assert.throws(() => loadGradleProject(path), /Unbalanced Gradle/);
});

test("gradle: resolves Kotlin variables and concatenation without partial versions", () => {
  const root = mkdtempSync(join(tmpdir(), "gradle-"));
  const path = join(root, "build.gradle.kts");
  const script = [
    'val v = "1.0"',
    'configurations.all { resolutionStrategy.force("g:a:" + v, "g:b:2.0") }',
    'dependencies { implementation("g:c") { version { strictly(v) } } }',
    "val label = project.version.toString()",
  ].join("\n");
  writeFileSync(path, script);
  const { nativeProject } = loadGradleProject(path, root);
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "override[] g:a=1.0",
    "override[] g:b=2.0",
    "override[] g:c=1.0",
  ]);
});

test("gradle: shares root ext properties with child constraints and keeps local variables local", () => {
  const root = mkdtempSync(join(tmpdir(), "gradle-"));
  const path = join(root, "build.gradle");
  mkdirSync(join(root, "app"));
  writeFileSync(join(root, "settings.gradle"), "include ':app'");
  writeFileSync(path, "ext { libVersion = '1.0' }\ndef localVersion = '9.0'");
  const script = [
    "dependencies { constraints {",
    "  implementation group: 'g', name: 'a', version: '2.0'",
    '  implementation "g:b:$libVersion"',
    "  implementation group: 'g', name: 'c', version: libVersion",
    '  implementation "g:d:$localVersion"',
    "} }",
  ].join("\n");
  writeFileSync(join(root, "app/build.gradle"), script);
  const { nativeProject } = loadGradleProject(path, root);
  const values = nativeProject.declarations.map((item) => item.value);
  assert.deepEqual(values, ["2.0", "1.0", "1.0", "$localVersion"]);
});
