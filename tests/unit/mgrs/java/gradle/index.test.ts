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
    "constraint[configuration=implementation; platform] org.springframework.boot:spring-boot-dependencies=3.3.4",
    "constraint[configuration=implementation] io.netty:netty-handler=4.1.115.Final",
    "override[configuration=implementation] org.yaml:snakeyaml=2.3",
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
    "override[configuration=implementation] org.slf4j:slf4j-api=2.0.16",
    "override[configuration=implementation] g:range=[1,2[",
    "override[configuration=implementation] io.netty:netty-codec=4.1.115.Final",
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
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "override[configuration=implementation; packaging=zip; classifier=tests] g:a=1",
    "override[configuration=implementation; classifier=sources] g:a=1",
  ]);
  assert.deepEqual(config.overrides, {});
});

test("gradle: Groovy dependency lists retain all strict and ordinary coordinates", (t) => {
  const path = join(gradleDirectory(t), "build.gradle");
  const script = [
    "dependencies {",
    "  implementation project(path: ':lib', configuration: 'default')",
    '  implementation "g:a:1!!", "g:b:2!!"',
    "  testImplementation('g:c:3', 'g:d:4!!')",
    "}",
  ].join("\n");
  writeFileSync(path, script);
  const { config, nativeProject } = loadGradleProject(path);
  assert.deepEqual(config.dependencies, { "g:a": "1", "g:b": "2", "g:c": "3", "g:d": "4" });
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "override[configuration=implementation] g:a=1",
    "override[configuration=implementation] g:b=2",
    "override[configuration=testImplementation] g:d=4",
  ]);
});

test("gradle: quoted Kotlin configurations retain their names and dependency rules", (t) => {
  const path = join(gradleDirectory(t), "build.gradle.kts");
  const script = [
    'val target = "custom"\ndependencies {',
    '  "$target"("g:a:1!!")',
    '  "add"("g:b") { version { strictly("2") } }',
    '  "tools"(platform("g:bom:3"))',
    '  constraints { "tools"("g:c:4") }',
    "}",
  ].join("\n");
  writeFileSync(path, script);
  const { config, nativeProject } = loadGradleProject(path);
  assert.deepEqual(config.dependencies, { "g:a": "1", "g:b": "2" });
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "override[configuration=custom] g:a=1",
    "override[configuration=add] g:b=2",
    "constraint[configuration=tools; platform] g:bom=3",
    "constraint[configuration=tools] g:c=4",
  ]);
});

test("gradle: qualified add calls keep direct usage separate from constraints", (t) => {
  const path = join(gradleDirectory(t), "build.gradle");
  const script = [
    "def scope = 'tools'",
    "dependencies.add 'implementation', 'g:a:1!!'",
    "project.dependencies.add(scope, 'g:b') { version { strictly '2' } }",
    "dependencies.add('runtimeOnly', 'g:c:3')",
    "dependencies.constraints.add('api', 'g:d:4')",
    "dependencies { dependencies.add('api', 'g:e:5!!') }",
  ].join("\n");
  writeFileSync(path, script);
  const { config, nativeProject } = loadGradleProject(path);
  assert.deepEqual(config.dependencies, { "g:a": "1", "g:b": "2", "g:c": "3", "g:e": "5" });
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "override[configuration=implementation] g:a=1",
    "override[configuration=tools] g:b=2",
    "constraint[configuration=api] g:d=4",
    "override[configuration=api] g:e=5",
  ]);
});

test("gradle: unrelated add calls and buildscript dependencies do not affect project usage", (t) => {
  const path = join(gradleDirectory(t), "build.gradle");
  const script = [
    "buildscript { dependencies.add('classpath', 'g:plugin:6!!') }",
    "list.add('api', 'g:unrelated:7!!')",
    "dependencies { constraints.add('api', 'g:a:1') }",
  ].join("\n");
  writeFileSync(path, script);
  const { config, nativeProject } = loadGradleProject(path);
  assert.deepEqual(config.dependencies, {});
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "constraint[configuration=api] g:a=1",
  ]);
});

test("gradle: chained version blocks update the direct dependency and its strict override", (t) => {
  const path = join(gradleDirectory(t), "build.gradle");
  const script = [
    "dependencies {",
    '  implementation("g:a:1").version { strictly("2") }',
    '  testImplementation("g:b:3!!")',
    '    .version { require("4") }',
    "}",
  ].join("\n");
  writeFileSync(path, script);
  const { config, nativeProject } = loadGradleProject(path);
  assert.deepEqual(config.dependencies, { "g:a": "2", "g:b": "4" });
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "override[configuration=implementation] g:a=2",
  ]);
});

test("gradle: Kotlin decodes Unicode escapes only in escaped strings", (t) => {
  const path = join(gradleDirectory(t), "build.gradle.kts");
  writeFileSync(path, 'resolutionStrategy.force("g:a:\\u0031.0", """g:b:\\u0032.0""")');
  const { config } = loadGradleProject(path);
  assert.deepEqual(config.overrides, { "g:a": "1.0", "g:b": "\\u0032.0" });
});

test("gradle: strict constraints keep their target without adding a direct dependency", (t) => {
  const path = join(gradleDirectory(t), "build.gradle");
  const script = [
    "dependencies {",
    "  implementation 'g:a:1!!'",
    "  constraints {",
    "    testImplementation('g:a') { version { strictly '1' } }",
    "    add('custom', 'g:a:2!!')",
    "  } }",
  ].join("\n");
  writeFileSync(path, script);
  const { nativeProject, config } = loadGradleProject(path);
  assert.deepEqual(config.overrides, {});
  assert.deepEqual(config.dependencies, { "g:a": "1" });
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "override[configuration=implementation] g:a=1",
    "override[configuration=testImplementation] g:a=1",
    "override[configuration=custom] g:a=2",
  ]);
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
    "override[configuration=implementation] g:c=1.0",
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

test("gradle: property escapes and continuations resolve to the complete version", (t) => {
  const root = gradleDirectory(t);
  const path = join(root, "build.gradle");
  const properties = [
    "# ignored\\",
    "v=\\u0031.0",
    "patch : 2.\\",
    "  3.\\",
    "\t4",
    "n\\u0061me 5.6",
    "other=path\\\\",
    "last=7",
  ].join("\r\n");
  writeFileSync(join(root, "gradle.properties"), properties);
  writeFileSync(path, 'resolutionStrategy.force("g:a:$v", "g:b:$patch", "g:c:$name", "g:d:$last")');
  const { config } = loadGradleProject(path);
  assert.deepEqual(config.overrides, { "g:a": "1.0", "g:b": "2.3.4", "g:c": "5.6", "g:d": "7" });
});

test("gradle: a malformed Unicode property cannot supply a partial version", (t) => {
  const root = gradleDirectory(t);
  const path = join(root, "build.gradle");
  writeFileSync(join(root, "gradle.properties"), "v=\\u00xz.0");
  writeFileSync(path, 'resolutionStrategy.force("g:a:$v")');
  assert.throws(() => loadGradleProject(path), /Gradle propert/);
});

test("gradle: the final strict setting and force flag determine each override", (t) => {
  const path = join(gradleDirectory(t), "build.gradle.kts");
  const script = [
    "dependencies {",
    '  implementation("g:a") { version { strictly("1"); strictly("2") } }',
    '  implementation("g:b:3") { force = true; force = false }',
    '  implementation("g:c:4") { isForce = false; isForce = true }',
    '  implementation("g:d:5!!") { version { strictly("6") } }',
    "}",
  ].join("\n");
  writeFileSync(path, script);
  const { config, nativeProject } = loadGradleProject(path);
  assert.deepEqual(config.dependencies, { "g:a": "2", "g:b": "3", "g:c": "4", "g:d": "6" });
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "override[configuration=implementation] g:a=2",
    "override[configuration=implementation] g:c=4",
    "override[configuration=implementation] g:d=6",
  ]);
});

test("gradle: require replaces strictly and a later strictly restores the override", (t) => {
  const path = join(gradleDirectory(t), "build.gradle.kts");
  const script = [
    "dependencies {",
    '  implementation("g:a") { version { strictly("1"); require("2") } }',
    '  implementation("g:b") { version { require("3"); strictly("4") } }',
    '  implementation("g:c:5!!") { version { require("6") } }',
    '  constraints { testImplementation("g:d") { version { require("7") } } }',
    "}",
  ].join("\n");
  writeFileSync(path, script);
  const { config, nativeProject } = loadGradleProject(path);
  assert.deepEqual(config.dependencies, { "g:a": "2", "g:b": "4", "g:c": "6" });
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "override[configuration=implementation] g:b=4",
    "constraint[configuration=testImplementation] g:d=7",
  ]);
});

test("gradle: rejectAll in a name, comment or string does not reset a version", (t) => {
  const path = join(gradleDirectory(t), "build.gradle");
  const script = [
    "configurations { rejectAll }",
    "dependencies {",
    "  rejectAll('g:a:1!!') { because('rejectAll()') }",
    "  implementation('g:b') { version { strictly '2' /* rejectAll() */ } }",
    "}",
  ].join("\n");
  writeFileSync(path, script);
  const { config } = loadGradleProject(path);
  assert.deepEqual(config.dependencies, { "g:a": "1", "g:b": "2" });
});

test("gradle: a configuration named version is not a version setter", (t) => {
  const path = join(gradleDirectory(t), "build.gradle");
  writeFileSync(path, "configurations { version }\ndependencies { version('g:a:1!!') }");
  const { nativeProject } = loadGradleProject(path);
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "override[configuration=version] g:a=1",
  ]);
});

test("gradle: project versions and named dependency versions remain independent", (t) => {
  const path = join(gradleDirectory(t), "build.gradle.kts");
  const script = [
    'version = "1"',
    "dependencies {",
    '  implementation(group = "g", name = "a", version = "2") {',
    '    version { strictly("3") }',
    '    because("setVersion")',
    "  }",
    "}",
  ].join("\n");
  writeFileSync(path, script);
  const { config, nativeProject } = loadGradleProject(path);
  assert.deepEqual(config.dependencies, { "g:a": "3" });
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "override[configuration=implementation] g:a=3",
  ]);
});

test("gradle: Groovy force statements respect a later false flag", (t) => {
  const path = join(gradleDirectory(t), "build.gradle");
  const script = [
    "dependencies {",
    "  implementation('g:a:1') { force true; force false }",
    "  implementation('g:b:2') { force = true; setForce(false) }",
    "  implementation('g:c:3') { force false; force true }",
    "  implementation('g:d') { version { strictly '1'; strictly '2' } }",
    "}",
  ].join("\n");
  writeFileSync(path, script);
  const { nativeProject } = loadGradleProject(path);
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "override[configuration=implementation] g:c=3",
    "override[configuration=implementation] g:d=2",
  ]);
});

test("gradle: a chained force applies to the final version and configuration", (t) => {
  const path = join(gradleDirectory(t), "build.gradle");
  const script = [
    "dependencies {",
    "  implementation('g:a:1').setForce(true)",
    "  testImplementation('g:b:2') { force = true }.setForce(false)",
    "  add('tools', 'g:c:3') { version { require '4' } }",
    "    .force = true",
    "  api('g:d:5!!').setForce(false)",
    "}",
  ].join("\n");
  writeFileSync(path, script);
  const { config, nativeProject } = loadGradleProject(path);
  assert.deepEqual(config.dependencies, { "g:a": "1", "g:b": "2", "g:c": "4", "g:d": "5" });
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "override[configuration=implementation] g:a=1",
    "override[configuration=tools] g:c=4",
    "override[configuration=api] g:d=5",
  ]);
});

test("gradle: unrelated dependency options do not change force tracking", (t) => {
  const path = join(gradleDirectory(t), "build.gradle");
  const script = [
    "dependencies {",
    "  implementation('g:a:1!!').exclude(group: 'old')",
    "  implementation('g:b:2').transitive = false",
    "  implementation('g:c:3').because('setForce(true)')",
    "}",
  ].join("\n");
  writeFileSync(path, script);
  const { nativeProject } = loadGradleProject(path);
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "override[configuration=implementation] g:a=1",
  ]);
});

test("gradle: Kotlin chained force properties keep their target", (t) => {
  const path = join(gradleDirectory(t), "build.gradle.kts");
  const script = [
    "dependencies {",
    '  "tools"("g:a:1") {}.isForce = true',
    '  "testTools"("g:b:2") {}.isForce = false',
    "}",
  ].join("\n");
  writeFileSync(path, script);
  const { nativeProject } = loadGradleProject(path);
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "override[configuration=tools] g:a=1",
  ]);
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

test("gradle: substitutions with the same replacement keep distinct requested versions", (t) => {
  const path = join(gradleDirectory(t), "build.gradle.kts");
  const script = [
    'configurations.named("runtimeClasspath") { resolutionStrategy.dependencySubstitution {',
    '  substitute(module("g:a:1")).using(module("g:b:3"))',
    '  substitute(module("g:a:2")).using(module("g:b:3"))',
    '  substitute(module("g:a")).using(module("g:b:3"))',
    "} }",
  ].join("\n");
  writeFileSync(path, script);
  const { nativeProject } = loadGradleProject(path);
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "source[configuration=runtimeClasspath; requestedVersion=1] g:a=module:g:b:3",
    "source[configuration=runtimeClasspath; requestedVersion=2] g:a=module:g:b:3",
    "source[configuration=runtimeClasspath] g:a=module:g:b:3",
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
    "constraint[configuration=implementation; enforced-platform] g:bom=3",
  ]);
  assert.deepEqual(config.dependencies, {});
});

test("gradle: Kotlin ignores nested comments in settings and builds", (t) => {
  const root = gradleDirectory(t);
  const settings = join(root, "settings.gradle.kts");
  writeFileSync(settings, '/* outer /* inner */ include(":missing") */');
  const script = [
    'apply(plugin = "java")',
    'val markers = "/*"',
    '/* outer /* inner */ configurations.all { resolutionStrategy.force("g:a:2") } */',
    '/* /* /* deep */ */ apply(from = "unused.gradle.kts") */',
    'resolutionStrategy.force("g:active:1")',
  ].join("\n");
  const path = join(root, "build.gradle.kts");
  writeFileSync(path, script);
  assert.deepEqual(loadGradleProject(settings).config.overrides, { "g:active": "1" });
  writeFileSync(path, "/* outer /* inner */");
  assert.throws(() => loadGradleProject(path), /Unclosed Gradle comment/);
});

test("gradle: plugin declarations and Groovy block comments remain supported", (t) => {
  const path = join(gradleDirectory(t), "build.gradle");
  const script = [
    'plugins { id "some.plugin" version "1" apply false }',
    "apply plugin: 'java'",
    "pluginManager.apply('java')",
    "/* /* */ resolutionStrategy.force 'g:active:1'",
  ].join("\n");
  writeFileSync(path, script);
  assert.deepEqual(loadGradleProject(path).config.overrides, { "g:active": "1" });
});

[
  ["settings.gradle", "apply from: 'extra.gradle'"],
  ["build.gradle.kts", 'apply(from = "extra.gradle.kts")'],
  ["build.gradle", "apply(plugin: 'java', from: 'extra.gradle')"],
  ["build.gradle", "project.apply { from file('extra.gradle') }"],
  ["build.gradle.kts", 'apply(mapOf("from" to "extra.gradle.kts"))'],
].forEach(([file, script]) => {
  test("gradle: rejects applied scripts in " + script, (t) => {
    const root = gradleDirectory(t);
    const path = join(root, file);
    writeFileSync(join(root, "build.gradle"), "");
    writeFileSync(path, script);
    assert.throws(() => loadGradleProject(path), /Unsupported Gradle script/);
  });
});

test("gradle: platform blocks use the final version without adding direct usage", (t) => {
  const path = join(gradleDirectory(t), "build.gradle.kts");
  const script = [
    'val pin = "3"',
    "dependencies {",
    '  implementation(platform("g:bom:1") { version { strictly("2") } })',
    '  add("tools", enforcedPlatform("g:tools") { version { strictly("1"); require(pin) } })',
    '  api(platform("g:other:4!!"))',
    "}",
  ].join("\n");
  writeFileSync(path, script);
  const { nativeProject, config } = loadGradleProject(path);
  assert.deepEqual(config.dependencies, {});
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "constraint[configuration=implementation; platform] g:bom=2",
    "constraint[configuration=tools; enforced-platform] g:tools=3",
    "constraint[configuration=api; platform] g:other=4",
  ]);
});

test("gradle: Groovy platform commands honor configured versions", (t) => {
  const path = join(gradleDirectory(t), "build.gradle");
  const script = "implementation enforcedPlatform('g:bom:1') { version { require '2' } }";
  writeFileSync(path, "dependencies { " + script + " }");
  const { nativeProject } = loadGradleProject(path);
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "constraint[configuration=implementation; enforced-platform] g:bom=2",
  ]);
});

test("gradle: the same platform in two configurations keeps both declarations", (t) => {
  const path = join(gradleDirectory(t), "build.gradle.kts");
  const script = [
    'val target = "testImplementation"',
    "dependencies {",
    '  implementation(platform("g:bom:2"))',
    '  add(target, platform("g:bom:2"))',
    "}",
  ].join("\n");
  writeFileSync(path, script);
  const { nativeProject, config } = loadGradleProject(path);
  assert.deepEqual(config.dependencies, {});
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "constraint[configuration=implementation; platform] g:bom=2",
    "constraint[configuration=testImplementation; platform] g:bom=2",
  ]);
});

test("gradle: cross-project rules cannot be recorded as root declarations", (t) => {
  const path = join(gradleDirectory(t), "build.gradle");
  writeFileSync(path, "subprojects { configurations.all { resolutionStrategy.force 'g:a:2' } }");
  assert.throws(() => loadGradleProject(path), /cross-project/);
  writeFileSync(path, "project(':app').dependencies { implementation 'g:a:1!!' }");
  assert.throws(() => loadGradleProject(path), /cross-project/);
});

[
  'val v = "1".replace("1", "2")\nresolutionStrategy.force("g:a:$v")',
  'def v = "10" - "0"\nresolutionStrategy.force("g:a:$v")',
  'resolutionStrategy.force("g:a:\\u001")',
  'resolutionStrategy.force("g:a:\\061")',
  "resolutionStrategy.force 'g:a:10' - '0'",
  'resolutionStrategy.force "g:a:1-SNAPSHOT" - "-SNAPSHOT"',
  'dependencies { implementation "g:a:1!!", "g:b:$missing" }',
  'dependencies { implementation(providers.gradleProperty("module").get() + ":1!!") }',
  'dependencies { implementation "g:a:1!!", "invalid" }',
  "dependencies { implementation project(':lib'), 'g:b:2!!' }",
  'dependencies { implementation(libs.a, "g:b:2!!") }',
  'dependencies.add("implementation", missing)',
  'dependencies.add(missing, "g:a:1!!")',
  'dependencies.add("implementation", "g:a:1!!", "g:b:2!!")',
  'dependencies { implementation(platform("g:bom:1"), "g:b:2!!") }',
  'dependencies { implementation "g:a:%s!!" % "1" }',
  'dependencies { implementation("g:a:1!!").version { require(missing) } }',
  'dependencies { implementation("g:a:1!!").version(provider) }',
  'def v = "%s" % "1"\nresolutionStrategy.force("g:a:$v")',
  'dependencies { implementation("g:a") { version { strictly("1"); require(missing) } } }',
  "def v = '1'\nresolutionStrategy.force 'g:a:' + v.replace('1', '2')",
  'dependencies { implementation("g:a") { version { strictly("") } } }',
  'resolutionStrategy.force("g:a:" + unknown)',
  'resolutionStrategy.force("g:a:2", providers.gradleProperty("v").get())',
  'dependencies { implementation("g:a") { version { strictly(missing) } } }',
  'dependencies { implementation("g:a") { version { strictly("1"); strictly(missing) } } }',
  'dependencies { implementation("g:a:1") { force = true; force = enabled } }',
  'dependencies { implementation("g:a:1") { isForce = true && enabled } }',
  'dependencies { implementation("g:a:1").setForce(enabled) }',
  'dependencies { implementation("g:a:1").force = true && enabled }',
  "dependencies { implementation(libs.dep).setForce(true) }",
  'dependencies { implementation("g:a:1").setForce(true, false) }',
  "dependencies { constraints { implementation group: 'g', name: 'a', version: missing } }",
  'dependencies { implementation(platform("g:bom:$missing")) }',
  'dependencies { implementation(platform("g:bom:1", "g:extra:2")) }',
  'dependencies { implementation(platform("g:bom:1") { version { strictly(missing) } }) }',
  "resolutionStrategy.force(\"g:a:${project.findProperty('v')}\")",
].forEach((script) => {
  test(`gradle: rejects incomplete expressions in ${script}`, (t) => {
    const root = gradleDirectory(t);
    const path = join(root, "build.gradle");
    writeFileSync(path, script);
    assert.throws(() => loadGradleProject(path), /Unresolved Gradle/);
  });
});

test("gradle: only unescaped Groovy templates interpolate, exactly once", (t) => {
  const path = join(gradleDirectory(t), "build.gradle");
  const script = [
    "def v = '2'; def literal = 'g:stored:$v'",
    "resolutionStrategy.force 'g:single:$v'",
    "resolutionStrategy.force '''g:triple:$v'''",
    'resolutionStrategy.force("g:escaped:\\$v", "g:expanded:$v", literal)',
    'dependencies { implementation("g:unicode:\\u0031.0!!") }',
  ].join("\n");
  writeFileSync(path, script);
  const { config } = loadGradleProject(path);
  assert.deepEqual(config.overrides, {
    "g:single": "$v",
    "g:triple": "$v",
    "g:escaped": "$v",
    "g:expanded": "2",
    "g:stored": "$v",
  });
  assert.deepEqual(config.dependencies, { "g:unicode": "1.0" });
});

test("gradle: resolves each force at the assignment visible at that point", (t) => {
  const path = join(gradleDirectory(t), "build.gradle.kts");
  const script = [
    'var v = "1"',
    'resolutionStrategy.force("g:before:$v")',
    'v = "2"',
    'resolutionStrategy.force("g:after:$v")',
  ].join("\n");
  writeFileSync(path, script);
  const { config } = loadGradleProject(path);
  assert.deepEqual(config.overrides, { "g:before": "1", "g:after": "2" });
});

test("gradle: a saved coordinate keeps the version it was built with", (t) => {
  const path = join(gradleDirectory(t), "build.gradle.kts");
  const script = [
    'var v = "1"',
    'val saved = "g:before:$v"',
    'v = "2"',
    'if (v == "2") { println(v) }',
    'resolutionStrategy.force(saved, "g:after:$v")',
  ].join("\n");
  writeFileSync(path, script);
  const { config } = loadGradleProject(path);
  assert.deepEqual(config.overrides, { "g:before": "1", "g:after": "2" });
});

test("gradle: project.ext writes update only the current project's inherited value", (t) => {
  const root = gradleDirectory(t);
  const path = join(root, "build.gradle");
  mkdirSync(join(root, "app"));
  writeFileSync(join(root, "settings.gradle"), "include ':app'");
  const force = 'resolutionStrategy.force("g:a:$v")';
  writeFileSync(path, "project.ext.v = '1'\n" + force);
  writeFileSync(join(root, "app/build.gradle"), "project.ext { v = '2' }\n" + force);
  const { config, nativeProject } = loadGradleProject(path);
  assert.deepEqual(config.overrides, { "g:a": "1" });
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "override[] g:a=1",
    "override[] g:a=2",
  ]);
});

[
  "project(':app').ext.v = '2'",
  "project(':app').ext { v = '2' }",
  "project(':app').project.ext.v = '2'",
  "project(':app') { ext.v = '2' }",
  "subprojects { ext { v = '2' } }",
  "rootProject.ext.v = '2'",
].forEach((change) => {
  test("gradle: rejects cross-project property writes through " + change, (t) => {
    const path = join(gradleDirectory(t), "build.gradle");
    const script = ["ext.v = '1'", change, 'resolutionStrategy.force("g:a:$v")'].join("\n");
    writeFileSync(path, script);
    assert.throws(() => loadGradleProject(path), /cross-project/);
  });
});

test("gradle: later extension assignments cannot rewrite earlier constraints", (t) => {
  const path = join(gradleDirectory(t), "build.gradle");
  const script = [
    "ext.v = '1'",
    'dependencies { constraints { implementation "g:before:$v" } }',
    "ext { v = '2' }",
    'dependencies { constraints { implementation "g:after:$v" } }',
  ].join("\n");
  writeFileSync(path, script);
  const { nativeProject } = loadGradleProject(path);
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "constraint[configuration=implementation] g:before=1",
    "constraint[configuration=implementation] g:after=2",
  ]);
});

[
  'v = findProperty("other")',
  'v += ".1"',
  'if (enabled) { v = "2" }',
  'if (enabled) v = "2"',
].forEach((change) => {
  test(`gradle: rejects stale versions after ${change}`, (t) => {
    const path = join(gradleDirectory(t), "build.gradle");
    writeFileSync(path, `def v = "1"\n${change}\nresolutionStrategy.force("g:a:$v")`);
    assert.throws(() => loadGradleProject(path), /Unresolved Gradle/);
  });
});

test("gradle: buildscript classpath and forces stay outside the project graph", (t) => {
  const path = join(gradleDirectory(t), "build.gradle");
  const script = [
    "buildscript {",
    "  ext.v = '2'",
    "  dependencies { classpath 'g:a:1' }",
    "  configurations.all { resolutionStrategy.force 'g:plugin:3' }",
    "}",
    'configurations.all { resolutionStrategy.force "g:a:$v" }',
  ].join("\n");
  writeFileSync(path, script);
  const { config } = loadGradleProject(path);
  assert.deepEqual(config.overrides, { "g:a": "2" });
  assert.deepEqual(config.dependencies, {});
});

test("gradle: configure(subprojects) cannot assign a child force to the root", (t) => {
  const path = join(gradleDirectory(t), "build.gradle");
  const rule = "configurations.all { resolutionStrategy.force 'g:a:2' }";
  writeFileSync(path, `configure(subprojects) { ${rule} }`);
  assert.throws(() => loadGradleProject(path), /cross-project/);
});

test("gradle: a local configuration provider can configure its own force", (t) => {
  const path = join(gradleDirectory(t), "build.gradle.kts");
  const rule =
    'configurations.named("compileClasspath").configure { resolutionStrategy.force("g:a:2") }';
  writeFileSync(path, rule);
  const { config, nativeProject } = loadGradleProject(path);
  assert.deepEqual(config.overrides, {});
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "override[configuration=compileClasspath] g:a=2",
  ]);
});

test("gradle: configuration selectors retain distinct forces alongside a global rule", (t) => {
  const path = join(gradleDirectory(t), "build.gradle");
  const script = [
    "configurations.configureEach { resolutionStrategy.force 'g:a:3' }",
    "configurations.compileClasspath.resolutionStrategy.force 'g:a:1'",
    "configurations.testRuntimeClasspath { resolutionStrategy { force 'g:a:2' } }",
    "configurations.getByName('runtimeClasspath').resolutionStrategy { force 'g:a:1' }",
    "configurations { custom { resolutionStrategy.force 'g:a:1' } }",
  ].join("\n");
  writeFileSync(path, script);
  const { config, nativeProject } = loadGradleProject(path);
  assert.deepEqual(config.overrides, { "g:a": "3" });
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "override[] g:a=3",
    "override[configuration=compileClasspath] g:a=1",
    "override[configuration=testRuntimeClasspath] g:a=2",
    "override[configuration=runtimeClasspath] g:a=1",
    "override[configuration=custom] g:a=1",
  ]);
});

test("gradle: indexed and provider selectors keep artifact details in their scope", (t) => {
  const path = join(gradleDirectory(t), "build.gradle.kts");
  const script = [
    'configurations["compileClasspath"].resolutionStrategy.force("g:a:2:tests@zip")',
    'configurations.named("runtimeClasspath").get().resolutionStrategy.force("g:a:2:tests@zip")',
  ].join("\n");
  writeFileSync(path, script);
  const { config, nativeProject } = loadGradleProject(path);
  assert.deepEqual(config.overrides, {});
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "override[configuration=compileClasspath; packaging=zip; classifier=tests] g:a=2",
    "override[configuration=runtimeClasspath; packaging=zip; classifier=tests] g:a=2",
  ]);
});

[
  "if (false) { configurations.all { resolutionStrategy.force 'g:a:2' } }",
  "if (enabled) resolutionStrategy.force('g:a:2')",
  "def unused() { dependencies { implementation 'g:a:2!!' } }",
  'fun unused() { configurations.all { resolutionStrategy.force("g:a:2") } }',
  "def unused = { resolutionStrategy.force 'g:a:2' }",
  'fun unused() = configurations.all { resolutionStrategy.force("g:a:2") }',
  "false && configurations.all { resolutionStrategy.force 'g:a:2' }",
  "if (flag) project.configurations.all { resolutionStrategy.force 'g:a:2' }",
  "if (flag) project.ext.v = '2'",
  "if (flag) ext { v = '2' }",
  "configurations.all { if (flag) resolutionStrategy.force 'g:a:2' }",
  'val selected = configurations.named("runtimeClasspath").get(); selected.resolutionStrategy.force("g:a:2")',
  "dependencies { if (flag) implementation(platform('g:bom:1')) }",
  "if (flag) dependencies.add('api', 'g:a:1!!')",
  "if (flag) project.dependencies.add('api', 'g:a:1!!')",
  "subprojects { dependencies.add('api', 'g:a:1!!') }",
  "project(':app').dependencies.add('api', 'g:a:1!!')",
  "dependencies.add('api', 'g:a:1!!') { setVersion('2') }",
  "dependencies.add('api', 'g:a:1!!').setVersion('2')",
  "dependencies { implementation(platform('g:bom:1') { version { if (flag) strictly '2' } }) }",
  "dependencies { implementation(enforcedPlatform('g:bom:1') { version { rejectAll() } }) }",
  "dependencies { implementation(platform('g:bom:1') { version { strictly '2' } } + other) }",
  "dependencies { implementation('g:a:1') { if (flag) { force = true } } }",
  "dependencies { implementation('g:a:1') { force = true; if (flag) force = false } }",
  "dependencies { implementation('g:a:1') { setVersion('2'); force = true } }",
  "dependencies { implementation('g:a:1') { force = true; version = '2' } }",
  "dependencies { implementation('g:a:1!!') { setVersion target } }",
  "dependencies { implementation('g:a:1!!') { version target } }",
  "dependencies { implementation('g:a:1!!').setVersion('2') }",
  "dependencies { implementation('g:a:1').exclude(group: 'old').setForce(true) }",
  "dependencies { implementation('g:a:1')?.setForce(true) }",
  "dependencies { constraints { implementation('g:a:1') { setVersion('2') } } }",
  "dependencies { implementation('g:a:1!!') { version(provider) } }",
  "dependencies { implementation('g:a:1!!').version { rejectAll() } }",
  "dependencies { implementation('g:a:1') { version { rejectAll() }; force = true } }",
  "dependencies { constraints { implementation('g:a:1') { version { rejectAll() } } } }",
  "dependencies { implementation('g:a:1!!') { version { if (flag) rejectAll() } } }",
  "dependencies { implementation('g:a') { version { strictly '1'; if (flag) { require '2' } } } }",
  "configurations.all { resolutionStrategy { force 'g:a:1'; forcedModules = ['g:a:2'] } }",
  "configurations.all { resolutionStrategy.force 'g:a:1'; resolutionStrategy.setForcedModules() }",
  "dependencies { implementation('g:a') { version { if (flag) { strictly('2') } } } }",
  "configurations.named(target) { resolutionStrategy.force 'g:a:1' }",
].forEach((script) => {
  test(`gradle: refuses to assume the effect of ${script}`, (t) => {
    const path = join(gradleDirectory(t), "build.gradle");
    writeFileSync(path, script);
    assert.throws(() => loadGradleProject(path), /Unsupported Gradle/);
  });
});

[
  "if (false) { include ':app' }",
  "if (enabled) include(':app')",
  "if (enabled) settings.include(':app')",
  'fun unused() = include(":app")',
  "def unused = { include ':app' }",
  "if (enabled) project(':app').projectDir = file('alternate')",
  "def unused() { project(':app').projectDir = file('alternate') }",
  "if (enabled) project(':app').setProjectDir(file('alternate'))",
  "if (false) { rootProject.name = 'wrong' }",
].forEach((statement) => {
  test(`gradle: rejects conditional or deferred settings in ${statement}`, (t) => {
    const root = gradleDirectory(t);
    const settings = join(root, "settings.gradle");
    const build = join(root, "build.gradle");
    writeFileSync(build, "");
    writeFileSync(settings, statement);
    assert.throws(() => loadGradleProject(settings), /Unsupported Gradle/);
    assert.throws(() => loadGradleProject(build), /Unsupported Gradle/);
  });
});

[
  'rootProject.name = "prefix" + "suffix"',
  'rootProject.name = "prefix".uppercase()',
  'rootProject.name = "prefix$missing"',
  'project(":app").projectDir = file("modules")\n  .resolve("app")',
  'project(":app").projectDir = file("modules") / "app"',
  'project(":app").projectDir = file("modules") resolve "app"',
].forEach((statement) => {
  test("gradle: rejects a partial settings value in " + statement, (t) => {
    const root = gradleDirectory(t);
    const path = join(root, "settings.gradle.kts");
    writeFileSync(join(root, "build.gradle.kts"), "");
    writeFileSync(path, statement);
    assert.throws(() => loadGradleProject(path), /Gradle/);
  });
});

test("gradle: custom root and child build filenames prevent scanning stale defaults", (t) => {
  const root = gradleDirectory(t);
  const build = join(root, "build.gradle");
  const settings = join(root, "settings.gradle");
  mkdirSync(join(root, "app"));
  writeFileSync(build, "resolutionStrategy.force 'g:a:1'");
  writeFileSync(join(root, "app/build.gradle"), "resolutionStrategy.force 'g:b:2'");
  const changes = [
    "rootProject.buildFileName = 'custom.gradle'",
    "project(':app').buildFileName = customName",
    "project(':app').setBuildFileName('child.gradle')",
  ];
  changes.forEach((change) => {
    writeFileSync(settings, `include ':app'\n${change}`);
    assert.throws(() => loadGradleProject(settings), /buildFileName/);
    assert.throws(() => loadGradleProject(build), /buildFileName/);
  });
});

test("gradle: nested projects inherit their nearest parent's extensions without leaking to siblings", (t) => {
  const root = gradleDirectory(t);
  const settings = join(root, "settings.gradle");
  writeFileSync(
    settings,
    "include ':lib:api', ':other'\nproject(':lib:api').projectDir = file('custom')",
  );
  writeFileSync(join(root, "build.gradle"), "ext.v = '1'");
  mkdirSync(join(root, "lib"));
  writeFileSync(join(root, "lib/build.gradle"), "ext.v = '2'");
  mkdirSync(join(root, "custom"));
  mkdirSync(join(root, "other"));
  writeFileSync(join(root, "custom/build.gradle"), 'resolutionStrategy.force("g:api:$v")');
  writeFileSync(join(root, "other/build.gradle"), 'resolutionStrategy.force("g:other:$v")');
  const { nativeProject } = loadGradleProject(settings);
  assert.deepEqual(nativeProject.declarations.map(summarize), [
    "override[] g:api=2",
    "override[] g:other=1",
  ]);
});

test("gradle: remapping a parent only affects children included after the mapping", (t) => {
  const root = gradleDirectory(t);
  const path = join(root, "settings.gradle.kts");
  const script = [
    'include(":lib:api")',
    'project(":lib").projectDir = file("custom")',
    'include(":lib:impl", ":lib:api")',
  ].join("\n");
  writeFileSync(path, script);
  const folders = ["lib/api", "custom/api", "custom/impl"];
  folders.forEach((dir) => {
    mkdirSync(join(root, dir), { recursive: true });
    writeFileSync(join(root, dir, "build.gradle"), 'resolutionStrategy.force("g:a:$v")');
  });
  writeFileSync(join(root, "custom/build.gradle"), "ext.v = '2'");
  const { nativeProject } = loadGradleProject(path);
  const sources = nativeProject.declarations.map((item) => item.source);
  assert.deepEqual(sources, ["lib/api/build.gradle", "custom/impl/build.gradle"]);
});

test("gradle: a remapped project needs no directory for its implicit parent", (t) => {
  const root = gradleDirectory(t);
  const settings = join(root, "settings.gradle");
  writeFileSync(settings, "include ':lib:api'\nproject(':lib:api').projectDir = file('custom')");
  mkdirSync(join(root, "custom"));
  writeFileSync(join(root, "custom/build.gradle.kts"), 'resolutionStrategy.force("g:api:2")');
  const { nativeProject } = loadGradleProject(settings);
  assert.deepEqual(
    nativeProject.manifests?.map((item) => item.name),
    ["lib:api"],
  );
  assert.deepEqual(nativeProject.declarations.map(summarize), ["override[] g:api=2"]);
});

test("gradle: a missing explicitly included directory still stops the scan", (t) => {
  const root = gradleDirectory(t);
  const settings = join(root, "settings.gradle");
  writeFileSync(
    settings,
    "include ':lib', ':lib:api'\nproject(':lib:api').projectDir = file('custom')",
  );
  mkdirSync(join(root, "custom"));
  writeFileSync(join(root, "custom/build.gradle"), "resolutionStrategy.force 'g:api:1'");
  assert.throws(() => loadGradleProject(settings), /ENOENT/);
});

test("gradle: remapped directories outside the selected root still stop the scan", (t) => {
  const root = gradleDirectory(t);
  const settings = join(root, "settings.gradle");
  writeFileSync(settings, "include ':lib:api'\nproject(':lib:api').projectDir = file('custom')");
  const outside = gradleDirectory(t);
  symlinkSync(outside, join(root, "custom"), "dir");
  writeFileSync(join(outside, "build.gradle"), "resolutionStrategy.force 'g:api:1'");
  assert.throws(() => loadGradleProject(settings), /outside/);
});
