import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { loadGradleProject } from "../../../../../src/mgrs/java/gradle/index";

const FIXTURE = resolve("tests/e2e/fixtures/gradle");

const gradleDirectory = (t: TestContext) => {
  const root = mkdtempSync(join(tmpdir(), "gradle-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
};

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

test("gradle: reads shorthand strict versions and ext variables", (t) => {
  const root = gradleDirectory(t);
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

test("gradle: named artifacts retain classifier and extension like string coordinates", (t) => {
  const root = gradleDirectory(t);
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
  assert.deepEqual(records, [qualified, "override[classifier=sources] g:a=1"]);
  assert.deepEqual(config.overrides, {});
});

test("gradle: selecting settings and the root build yields the same overrides", () => {
  const settings = loadGradleProject(join(FIXTURE, "settings.gradle.kts"));
  const build = loadGradleProject(join(FIXTURE, "build.gradle.kts"));
  assert.deepEqual(settings.config.overrides, build.config.overrides);
});

test("gradle: mismatched delimiters reject an incomplete build", (t) => {
  const root = gradleDirectory(t);
  const path = join(root, "build.gradle");
  writeFileSync(path, "dependencies { implementation('g:a:1' ] }");
  assert.throws(() => loadGradleProject(path), /Unbalanced Gradle/);
});

test("gradle: resolves Kotlin variables and concatenation without partial versions", (t) => {
  const root = gradleDirectory(t);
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

test("gradle: shares root ext properties with child constraints and keeps local variables local", (t) => {
  const root = gradleDirectory(t);
  const path = join(root, "build.gradle");
  mkdirSync(join(root, "app"));
  writeFileSync(join(root, "settings.gradle"), "include ':app'");
  writeFileSync(path, "ext { libVersion = '1.0' }\ndef localVersion = '9.0'");
  const script = [
    "dependencies { constraints {",
    "  implementation group: 'g', name: 'a', version: '2.0'",
    '  implementation "g:b:$libVersion"',
    "  implementation group: 'g', name: 'c', version: libVersion",
    "} }",
  ].join("\n");
  writeFileSync(join(root, "app/build.gradle"), script);
  const { nativeProject } = loadGradleProject(path, root);
  const values = nativeProject.declarations.map((item) => item.value);
  assert.deepEqual(values, ["2.0", "1.0", "1.0"]);
  writeFileSync(join(root, "app/build.gradle"), 'resolutionStrategy.force("g:d:$localVersion")');
  assert.throws(() => loadGradleProject(path), /Unresolved Gradle/);
});

test("gradle: settings include implicit parents and retain logical names after remapping", (t) => {
  const root = gradleDirectory(t);
  const settings = join(root, "settings.gradle");
  writeFileSync(settings, "include ':lib:api'\nproject(':lib:api').projectDir = file('custom')");
  mkdirSync(join(root, "lib"));
  mkdirSync(join(root, "custom"));
  writeFileSync(join(root, "lib/build.gradle"), "resolutionStrategy.force 'g:parent:1'");
  writeFileSync(join(root, "custom/build.gradle.kts"), 'resolutionStrategy.force("g:child:2")');
  const { nativeProject, config } = loadGradleProject(settings);
  assert.deepEqual(config.overrides, {});
  assert.deepEqual(
    nativeProject.declarations.map((item) => item.source),
    ["lib/build.gradle", "custom/build.gradle.kts"],
  );
  assert.deepEqual(
    nativeProject.manifests?.map((item) => item.name),
    ["lib", "lib:api"],
  );
});

test("gradle: substitution selectors belong to the same rule", (t) => {
  const root = gradleDirectory(t);
  const path = join(root, "build.gradle");
  const script = [
    "configurations.all { resolutionStrategy.dependencySubstitution {",
    '  substitute(project(":api")).using(module("g:api:1"))',
    "  substitute module('g:impl') using project(':impl')",
    "} }",
  ].join("\n");
  writeFileSync(path, script);
  const { nativeProject } = loadGradleProject(path);
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "source[] project::api=module:g:api:1",
    "source[] g:impl=project::impl",
  ]);
});

test("gradle: rejects project files outside the selected root", (t) => {
  const root = gradleDirectory(t);
  const child = join(root, "app");
  mkdirSync(child);
  writeFileSync(join(root, "gradle.properties"), "v=2");
  symlinkSync(join(root, "gradle.properties"), join(child, "gradle.properties"));
  const path = join(child, "build.gradle");
  writeFileSync(path, 'resolutionStrategy.force("g:a:$v")');
  assert.throws(() => loadGradleProject(path), /outside/);
});

test("gradle: ignores commented declarations and tracks enforced platforms once", (t) => {
  const path = join(gradleDirectory(t), "build.gradle.kts");
  const script = [
    '// resolutionStrategy.force("g:unused:2")',
    '/* dependencies { implementation("g:old:1!!") } */',
    'dependencies { implementation(enforcedPlatform("g:bom:3")) }',
  ].join("\n");
  writeFileSync(path, script);
  const { nativeProject, config } = loadGradleProject(path);
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "constraint[enforced-platform] g:bom=3",
  ]);
  assert.deepEqual(config.dependencies, {});
});

test("gradle: cross-project rules cannot be recorded as root declarations", (t) => {
  const path = join(gradleDirectory(t), "build.gradle");
  writeFileSync(path, "subprojects { configurations.all { resolutionStrategy.force 'g:a:2' } }");
  assert.throws(() => loadGradleProject(path), /cross-project/);
});

[
  'val v = "1".replace("1", "2")\nresolutionStrategy.force("g:a:$v")',
  "def v = '1'\nresolutionStrategy.force 'g:a:' + v.replace('1', '2')",
  'dependencies { implementation("g:a") { version { strictly("") } } }',
  'resolutionStrategy.force("g:a:" + unknown)',
  'resolutionStrategy.force("g:a:2", providers.gradleProperty("v").get())',
  'dependencies { implementation("g:a") { version { strictly(missing) } } }',
  "dependencies { constraints { implementation group: 'g', name: 'a', version: missing } }",
  'dependencies { implementation(platform("g:bom:$missing")) }',
  "resolutionStrategy.force(\"g:a:${project.findProperty('v')}\")",
].forEach((script) => {
  test(`gradle: rejects incomplete expressions in ${script}`, (t) => {
    const root = gradleDirectory(t);
    const path = join(root, "build.gradle");
    writeFileSync(path, script);
    assert.throws(() => loadGradleProject(path), /Unresolved Gradle/);
  });
});
