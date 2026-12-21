import { test, beforeEach, afterEach, type TestContext } from "node:test";
import { mock } from "../unit/setup";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import { action } from "../../src/cli/index";
import { clearConfigCache } from "../../src/config";
import * as packageJSON from "../../src/core/package";
import type { Options } from "../../src/types";

type JavaFixture = (typeof JAVA_FIXTURES)[number];

const TEST_DIR = resolve(import.meta.dirname, ".test-java");
const FIXTURES = resolve("tests/e2e/fixtures");
const JAVA_FIXTURES = ["maven", "gradle", "bazel"] as const;
const BUILD_FILES = { maven: "pom.xml", gradle: "build.gradle.kts", bazel: "MODULE.bazel" };
const BEST_CASE = { enabled: true };
const UNSUPPORTED_OPERATIONS: Options[] = [
  { removeUnused: true },
  { checkSecurity: true },
  { forceSecurityRefactor: true },
  { bestCase: BEST_CASE },
];
const WEB_DEPENDENCIES = { lodash: "^4.17.21" };
const WEB_OVERRIDES = { lodash: "4.17.21" };
const WEB_MANIFEST = {
  name: "web",
  version: "1.0.0",
  dependencies: WEB_DEPENDENCIES,
  overrides: WEB_OVERRIDES,
};

const copyFixture = (name: JavaFixture) => {
  const root = join(TEST_DIR, name);
  cpSync(join(FIXTURES, name), root, { recursive: true });
  const configPath = join(root, ".pastoralistrc");
  const path = BUILD_FILES[name];
  const fixture = { root, configPath, path };
  return fixture;
};

const runWebManifest = async (t: TestContext, root: string) => {
  const manifestPath = join(root, "package.json");
  writeFileSync(manifestPath, JSON.stringify(WEB_MANIFEST, null, 2));
  const result = await runFixture(t, root);
  assert.equal(result.success, true, result.errors.join("\n"));
  const content = readFileSync(manifestPath, "utf8");
  const written = content.replace(/"addedDate": "[^"]+"/g, '"addedDate": "<date>"');
  return written;
};

const runFixture = (t: TestContext, root: string, options: Options = {}) => {
  t.mock.method(process, "exit", () => undefined as never);
  const settings = Object.assign({ root, quiet: true }, options);
  const result = action(settings);
  return result;
};

const findEntry = (configPath: string, name: string) => {
  const appendix = readAppendix(configPath);
  const key = Object.keys(appendix).find((item) => JSON.parse(item)[5] === name);
  assert.ok(key, `missing appendix entry for ${name}`);
  const entry = appendix[key];
  return entry;
};

const readAppendix = (configPath: string) => {
  const config = JSON.parse(readFileSync(configPath, "utf8"));
  const appendix: Record<string, { dependents: Record<string, string>; ecosystem: string }> =
    config.appendix;
  return appendix;
};

beforeEach(() => {
  rmSync(TEST_DIR, { recursive: true, force: true });
  mkdirSync(TEST_DIR, { recursive: true });
  packageJSON.forceClearCache();
  clearConfigCache();
});

afterEach(() => {
  rmSync(TEST_DIR, { recursive: true, force: true });
  mock.restore();
});

JAVA_FIXTURES.forEach((name) => {
  test(`${name}: no Java tracking or writes without --path`, async (t) => {
    const fixture = copyFixture(name);
    const result = await runFixture(t, fixture.root);
    assert.equal(result.success, false);
    assert.match(result.errors.join("\n"), /package\.json/);
    assert.equal(existsSync(fixture.configPath), false);
  });
});

JAVA_FIXTURES.forEach((name) => {
  test(`${name}: tracks Java declarations without package.json and reruns cleanly`, async (t) => {
    const fixture = copyFixture(name);
    const { path } = fixture;
    const first = await runFixture(t, fixture.root, { path });
    assert.equal(first.success, true, first.errors.join("\n"));
    const written = readFileSync(fixture.configPath, "utf8");
    const entries = Object.values(readAppendix(fixture.configPath));
    assert.ok(entries.length > 0);
    assert.ok(entries.every((entry) => entry.ecosystem === "Maven"));
    const second = await runFixture(t, fixture.root, { path });
    assert.equal(second.success, true, second.errors.join("\n"));
    assert.equal(readFileSync(fixture.configPath, "utf8"), written);
    assert.equal(existsSync(join(fixture.root, "package.json")), false);
  });
});

const testUnsupportedOperations = (name: JavaFixture) => {
  UNSUPPORTED_OPERATIONS.forEach((operation) => {
    const path = BUILD_FILES[name];
    const options = Object.assign({ path }, operation);
    test(`${name}: rejects ${JSON.stringify(options)} before writes`, async (t) => {
      const fixture = copyFixture(name);
      const result = await runFixture(t, fixture.root, options);
      assert.equal(result.success, false);
      assert.match(result.errors.join("\n"), new RegExp(`${name} supports override tracking only`));
      assert.equal(existsSync(fixture.configPath), false);
    });
  });
};

JAVA_FIXTURES.forEach(testUnsupportedOperations);

test("bazel: names transitive dependents from maven_install.json", async (t) => {
  const fixture = copyFixture("bazel");
  const { path } = fixture;
  const result = await runFixture(t, fixture.root, { path });
  assert.equal(result.success, true, result.errors.join("\n"));
  const jsr305 = findEntry(fixture.configPath, "com.google.code.findbugs:jsr305");
  assert.match(jsr305.dependents.sample, /required by com\.google\.guava:guava/);
  const bom = findEntry(fixture.configPath, "org.springframework.boot:spring-boot-dependencies");
  assert.equal(bom.dependents.sample, "org.springframework.boot:spring-boot-dependencies@3.3.4");
});

test("maven: resolves inherited properties across the reactor", async (t) => {
  const fixture = copyFixture("maven");
  const { path } = fixture;
  const result = await runFixture(t, fixture.root, { path });
  assert.equal(result.success, true, result.errors.join("\n"));
  const entry = findEntry(fixture.configPath, "org.yaml:snakeyaml");
  assert.deepEqual(Object.keys(entry.dependents), ["core"]);
});

const writeMavenReactor = (root: string) => {
  const library = "<groupId>g</groupId><artifactId>a</artifactId>";
  const dependency = `<dependencies><dependency>${library}</dependency></dependencies>`;
  const managed = (version: string) =>
    `<dependencyManagement><dependencies><dependency>${library}<version>${version}</version></dependency></dependencies></dependencyManagement>`;
  const write = (folder: string, id: string, content: string) => {
    const directory = join(root, folder);
    mkdirSync(directory, { recursive: true });
    const pom = `<project><groupId>g</groupId><artifactId>${id}</artifactId><version>1</version>${content}${dependency}</project>`;
    writeFileSync(join(directory, "pom.xml"), pom);
  };
  const modules =
    "<modules><module>child</module><module>sibling</module><module>independent</module></modules>";
  write(".", "root", managed("1") + modules);
  const child = pomParent("root") + managed("2") + "<modules><module>leaf</module></modules>";
  write("child", "child", child);
  write("child/leaf", "leaf", pomParent("child"));
  write("sibling", "sibling", pomParent("root"));
  write("independent", "independent", "");
};

const pomParent = (id: string) =>
  `<parent><groupId>g</groupId><artifactId>${id}</artifactId><version>1</version></parent>`;

test("maven: each consumer uses the nearest management declaration in its parent chain", async (t) => {
  writeMavenReactor(TEST_DIR);
  const result = await runFixture(t, TEST_DIR, { path: "pom.xml" });
  assert.equal(result.success, true, result.errors.join("\n"));
  const appendix = readAppendix(join(TEST_DIR, ".pastoralistrc"));
  const consumers = Object.entries(appendix).map(([key, entry]) => [
    JSON.parse(key)[3],
    entry.dependents,
  ]);
  const root = { root: "g:a@1", sibling: "g:a@1" };
  const child = { child: "g:a@2", leaf: "g:a@2" };
  assert.deepEqual(Object.fromEntries(consumers), { "pom.xml": root, "child/pom.xml": child });
});

test("gradle: subproject overrides stay with their owner", async (t) => {
  const { root, path, configPath } = copyFixture("gradle");
  const result = await runFixture(t, root, { path });
  assert.equal(result.success, true, result.errors.join("\n"));
  const entry = findEntry(configPath, "org.yaml:snakeyaml");
  assert.deepEqual(Object.keys(entry.dependents), ["app"]);
});

const writeBazelRepositories = (root: string, path: string) => {
  const module = [
    'module(name = "sample")',
    'maven = use_extension("@rules_jvm_external//:extensions.bzl", "maven")',
    'maven.install(artifacts = ["g:a:1"], lock_file = "//:one.json")',
    'maven.override(coordinates = "g:c", target = "//:local")',
    'maven.install(name = "test", artifacts = ["g:b:1"], lock_file = "//:two.json")',
    'maven.override(name = "test", coordinates = "g:c", target = "//:test")',
  ].join("\n");
  writeFileSync(join(root, path), module);
  writeFileSync(
    join(root, "one.json"),
    '{"version":"2","artifacts":{"g:a":{},"g:c":{}},"dependencies":{"g:a":["g:c"]}}',
  );
  writeFileSync(
    join(root, "two.json"),
    '{"version":"3","artifacts":{"g:b":{},"g:c":{}},"dependencies":{"g:b":["g:c"]}}',
  );
};

test("bazel: separate repositories keep different transitive parents for the same coordinate", async (t) => {
  const { root, path, configPath } = copyFixture("bazel");
  writeBazelRepositories(root, path);
  const result = await runFixture(t, root, { path });
  assert.equal(result.success, true, result.errors.join("\n"));
  const labels = Object.values(readAppendix(configPath)).map((entry) => entry.dependents.sample);
  assert.deepEqual(labels, ["g:c (required by g:a)", "g:c (required by g:b)"]);
});

test("java: package.json wins over Java build files when --path is omitted", async (t) => {
  const control = join(TEST_DIR, "web-only");
  mkdirSync(control);
  const expected = await runWebManifest(t, control);
  JAVA_FIXTURES.forEach((name) => copyFixture(name));
  const maven = await runWebManifest(t, join(TEST_DIR, "maven"));
  const gradle = await runWebManifest(t, join(TEST_DIR, "gradle"));
  const bazel = await runWebManifest(t, join(TEST_DIR, "bazel"));
  const outputs = [maven, gradle, bazel];
  assert.deepEqual(outputs, [expected, expected, expected]);
  assert.match(expected, /"lodash@4.17.21"/);
  const javaConfigs = JAVA_FIXTURES.filter((name) =>
    existsSync(join(TEST_DIR, name, ".pastoralistrc")),
  );
  assert.deepEqual(javaConfigs, []);
});

test("java: npm runs share the appendix with Java records written via --path", async (t) => {
  const fixture = copyFixture("maven");
  const java = await runFixture(t, fixture.root, { path: "pom.xml" });
  assert.equal(java.success, true, java.errors.join("\n"));
  const javaKeys = Object.keys(readAppendix(fixture.configPath));
  await runWebManifest(t, fixture.root);
  const appendix = readAppendix(fixture.configPath);
  assert.deepEqual(Object.keys(appendix), javaKeys.concat("lodash@4.17.21"));
  assert.equal(appendix["lodash@4.17.21"].ecosystem, "npm");
});

test("java: uv remains the default even alongside a malformed POM", async (t) => {
  const fixture = copyFixture("maven");
  writeFileSync(join(fixture.root, "pom.xml"), "<project>");
  cpSync(join(FIXTURES, "uv", "pyproject.toml"), join(fixture.root, "pyproject.toml"));
  cpSync(join(FIXTURES, "uv", "uv.lock"), join(fixture.root, "uv.lock"));
  const result = await runFixture(t, fixture.root);
  assert.equal(result.success, true, result.errors.join("\n"));
  assert.equal(result.appliedOverrides?.urllib3, "==2.8.0");
  const appendix = readAppendix(fixture.configPath);
  assert.ok(Object.values(appendix).every((entry) => entry.ecosystem === "PyPI"));
});

test("java: selects the Java build with --path in a mixed repository", async (t) => {
  const fixture = copyFixture("gradle");
  writeFileSync(join(fixture.root, "package.json"), '{"name":"web","version":"1.0.0"}');
  const result = await runFixture(t, fixture.root, { path: "build.gradle.kts" });
  assert.equal(result.success, true, result.errors.join("\n"));
  const entry = findEntry(fixture.configPath, "com.google.guava:guava");
  assert.equal(entry.ecosystem, "Maven");
});
