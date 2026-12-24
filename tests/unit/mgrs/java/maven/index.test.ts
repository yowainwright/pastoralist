import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { loadMavenProject } from "../../../../../src/mgrs/java/maven/index";

const pom = readFileSync(resolve("tests/e2e/fixtures/maven/pom.xml"), "utf8");
const child = readFileSync(resolve("tests/e2e/fixtures/maven/child/pom.xml"), "utf8");
const exclusion = "<exclusion><groupId>x</groupId><artifactId>extra</artifactId></exclusion>";
const versionlessFields = ["<scope>runtime</scope>", `<exclusions>${exclusion}</exclusions>`];
const pinnedParent = pom
  .replace("${library.version}", "2")
  .replace(
    /<artifactId>library<\/artifactId>\s*<\/dependency>/,
    "<artifactId>library</artifactId><version>3</version></dependency>",
  );

const load = (t: TestContext, text: string) => {
  const root = workspace(t);
  const path = join(root, "pom.xml");
  writeFileSync(path, text);
  const project = loadMavenProject(path, root);
  return project;
};

const loadChild = (t: TestContext, content = child, parent = pom) => {
  const root = workspace(t);
  mkdirSync(join(root, "child"));
  const path = join(root, "child/pom.xml");
  writeFileSync(join(root, "pom.xml"), parent);
  writeFileSync(path, content);
  const project = loadMavenProject(path, root);
  return project;
};

const workspace = (t: TestContext) => {
  const root = mkdtempSync(join(tmpdir(), "maven-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
};

const reference = (path: string) => {
  const content = child.replace("</parent>", `<relativePath>${path}</relativePath></parent>`);
  return content;
};

test("maven: resolves inherited dependencies and BOMs with the child's properties", (t) => {
  const { config, nativeProject } = loadChild(t);
  assert.equal(config.name, "child");
  assert.equal(config.version, "1.0");
  assert.deepEqual(config.overrides, { "org.example:library": "2.2" });
  assert.deepEqual(config.dependencies, { "org.example:library": "2.2" });
  assert.equal(nativeProject.declarations?.[0].source, "../pom.xml");
  assert.equal(nativeProject.declarations?.[1].kind, "constraint");
});

test("maven: inherits parent properties and checks all three parent coordinates", (t) => {
  const content = child.replace("<library.version>2.2</library.version>", "");
  const { config } = loadChild(t, content);
  assert.equal(config.overrides["org.example:library"], "2.1");
  ["org.example", "service", "1.0"].forEach((part) => {
    const wrong = child.replace(`>${part}<`, ">wrong<");
    assert.throws(() => loadChild(t, wrong), /parent.*match/i);
  });
});

test("maven: resolves shared CI-friendly versions when matching a local parent", (t) => {
  const shared = "${revision}${changelist}";
  const properties = "<revision>1.0</revision><changelist>-SNAPSHOT</changelist>";
  const parent = pom
    .replace(">1.0<", `>${shared}<`)
    .replace("<properties>", "<properties>" + properties);
  const selected = child.replace(">1.0<", `>${shared}<`);
  const { config } = loadChild(t, selected, parent);
  assert.equal(config.version, "1.0-SNAPSHOT");
  const wrong = selected.replace(shared, "${revision}-other");
  assert.throws(() => loadChild(t, wrong, parent), /parent version/);
  const unrelated = selected.replace(shared, "${project.version}");
  assert.throws(() => loadChild(t, unrelated, parent), /parent version/);
  assert.throws(
    () => loadChild(t, selected, parent.replace(shared, "1.0-SNAPSHOT")),
    /parent version/,
  );
});

test("maven: the child resolves a shared revision after local parent matching", (t) => {
  const version = "<version>${revision}</version>";
  const shared = pom.replace("<version>1.0</version>", version);
  const parent = shared.replace("<properties>", "<properties><revision>1.0</revision>");
  const selected = child.replace("<version>1.0</version>", version);
  assert.equal(loadChild(t, selected, parent).config.version, "1.0");
  const local = selected.replace("<properties>", "<properties><revision>1.1</revision>");
  assert.equal(loadChild(t, local, parent).config.version, "1.1");
});

const managedLibrary = (group: string, fields: string) => {
  const coordinates = `<groupId>${group}</groupId><artifactId>library</artifactId>`;
  const library = `<dependency>${coordinates}${fields}</dependency>`;
  const section = `<dependencyManagement><dependencies>${library}</dependencies></dependencyManagement>`;
  const content = child.replace("</project>", section + "</project>");
  return content;
};

test("maven: a scope-only management entry replaces the parent's identical coordinates", (t) => {
  const content = managedLibrary("org.example", "<scope>runtime</scope>");
  const parent = pom.split("</dependencyManagement>")[0] + "</dependencyManagement></project>";
  const { config, nativeProject } = loadChild(t, content, parent);
  assert.deepEqual(config.overrides, {});
  assert.equal(nativeProject.declarations?.length, 1);
  assert.equal(nativeProject.declarations?.[0].kind, "constraint");
  assert.throws(() => loadChild(t, content), /Missing managed version/);
});

test("maven: management matching after interpolation inherits the parent's version and source", (t) => {
  versionlessFields.forEach((fields) => {
    const content = managedLibrary("${project.groupId}", fields);
    const { config, nativeProject } = loadChild(t, content);
    assert.deepEqual(config.dependencies, { "org.example:library": "2.2" });
    assert.deepEqual(config.overrides, { "org.example:library": "2.2" });
    const [library] = nativeProject.declarations!;
    assert.equal(library.name, "org.example:library");
    assert.equal(library.source, "../pom.xml");
  });
});

test("maven: identical group expressions shadow the parent before interpolation", (t) => {
  const group = "${project.groupId}";
  const parent = pom.replace(
    /<dependency>\s*<groupId>org\.example/,
    `<dependency><groupId>${group}`,
  );
  const content = managedLibrary(group, "<scope>runtime</scope>");
  assert.throws(() => loadChild(t, content, parent), /Missing managed version/);
});

test("maven: a child management version wins when coordinates match after interpolation", (t) => {
  const content = managedLibrary("${project.groupId}", "<version>4.1</version>");
  const { config, nativeProject } = loadChild(t, content);
  assert.deepEqual(config.dependencies, { "org.example:library": "4.1" });
  const library = nativeProject.declarations?.find((item) => item.name === "org.example:library");
  assert.equal(library?.source, "pom.xml");
});

const withLibrary = (metadata: string, group = "org.example") => {
  const coordinates = `<groupId>${group}</groupId><artifactId>library</artifactId>`;
  const dependency = `<dependency>${coordinates}${metadata}</dependency>`;
  const content = child.replace(
    "</project>",
    `<dependencies>${dependency}</dependencies></project>`,
  );
  return content;
};

test("maven: direct dependencies with scope or exclusions inherit the managed version", (t) => {
  versionlessFields.forEach((fields) => {
    const { config, nativeProject } = loadChild(t, withLibrary(fields));
    assert.equal(config.dependencies["org.example:library"], "2.2");
    assert.equal(config.overrides["org.example:library"], "2.2");
    assert.equal(nativeProject.declarations?.[0].source, "../pom.xml");
  });
});

test("maven: redeclaring identical direct coordinates replaces the parent's explicit version", (t) => {
  const inherited = loadChild(t, child, pinnedParent);
  assert.equal(inherited.config.dependencies["org.example:library"], "3");
  versionlessFields.forEach((fields) => {
    const { config } = loadChild(t, withLibrary(fields), pinnedParent);
    assert.equal(config.dependencies["org.example:library"], "2");
  });
});

test("maven: direct coordinates matching only after interpolation retain the parent version", (t) => {
  versionlessFields.forEach((fields) => {
    const local = withLibrary(fields, "${project.groupId}");
    const { config } = loadChild(t, local, pinnedParent);
    assert.deepEqual(config.dependencies, { "org.example:library": "3" });
    assert.deepEqual(config.overrides, { "org.example:library": "2" });
  });
});

test("maven: Maven 4 keeps the parent's direct entry when distinct coordinates expand to one key", (t) => {
  const local = withLibrary("<version>4</version>", "${project.groupId}");
  const pinned = loadChild(t, local, pinnedParent);
  assert.equal(pinned.config.dependencies["org.example:library"], "3");
  const managed = loadChild(t, local);
  assert.equal(managed.config.dependencies["org.example:library"], "2.2");
});

test("maven: an explicit child version wins over inherited management", (t) => {
  const local = withLibrary("<version>3.1</version><scope>runtime</scope>");
  const { config } = loadChild(t, local);
  assert.equal(config.dependencies["org.example:library"], "3.1");
  assert.equal(config.overrides["org.example:library"], "2.2");
});

test("maven: an empty child version cannot use inherited management", (t) => {
  const local = withLibrary("<version/><scope>runtime</scope>");
  assert.throws(() => loadChild(t, local), /Empty dependency version for org.example:library/);
});

test("maven: a classified dependency cannot inherit the default jar version", (t) => {
  const local = withLibrary("<classifier>tests</classifier>");
  const { config } = loadChild(t, local);
  assert.equal(config.dependencies["org.example:library:classifier=tests"], "");
  assert.equal(config.dependencies["org.example:library"], "2.2");
});

test("maven: a BOM import never supplies a direct dependency version", (t) => {
  const local = withLibrary("<type>pom</type>").replace(">library<", ">platform<");
  const { config } = loadChild(t, local);
  assert.equal(config.dependencies["org.example:platform:packaging=pom"], "");
});

test("maven: disabled, unavailable and cyclic parents fail offline", (t) => {
  assert.throws(() => loadChild(t, reference("")), /disabled/);
  assert.throws(() => loadChild(t, reference("missing.xml")), /missing.xml/);
  assert.throws(() => loadChild(t, reference("pom.xml")), /cycle/);
  assert.throws(() => loadChild(t, reference(resolve("pom.xml"))), /must be relative/);
  assert.throws(() => loadChild(t, child, pom.replace(">pom<", ">jar<")), /packaging/);
});

test("maven: child management shadows only matching type and classifier", (t) => {
  const elements = ["", "<classifier>tests</classifier>"].map(
    (classifier) =>
      `<dependency><groupId>org.example</groupId><artifactId>library</artifactId>${classifier}<version>4</version></dependency>`,
  );
  const management = `<dependencyManagement><dependencies>${elements.join("")}</dependencies></dependencyManagement>`;
  const local = reference("..").replace("</project>", management + "</project>");
  const { nativeProject } = loadChild(t, local);
  const declarations = nativeProject.declarations ?? [];
  assert.equal(declarations.length, 3);
  const overrides = declarations.filter((item) => item.kind === "override");
  const values = overrides.map(({ scope, source, value }) => [scope, source, value]);
  assert.deepEqual(values, [
    ["", "pom.xml", "4"],
    ["classifier=tests", "pom.xml", "4"],
  ]);
});

test("maven: a parent chain keeps version expressions until the selected child is known", (t) => {
  const root = workspace(t);
  const base = pom.replace(
    "<properties>",
    "<modules><module>unused</module></modules><properties>",
  );
  writeFileSync(join(root, "base.xml"), base);
  const middle = reference("base.xml").replace(
    "</project>",
    "<packaging>pom</packaging></project>",
  );
  writeFileSync(join(root, "middle.xml"), middle);
  const leaf = reference("middle.xml").replace(">child<", ">leaf<").replace(">service<", ">child<");
  const path = join(root, "pom.xml");
  writeFileSync(path, leaf.replace("2.2", "${project.parent.version}-leaf"));
  const { config } = loadMavenProject(path, root);
  assert.equal(config.overrides["org.example:library"], "1.0-leaf");
});

const withModules = (project: string, ...paths: string[]) => {
  const modules = paths.map((path) => `<module>${path}</module>`).join("");
  const content = project.replace("</project>", `<modules>${modules}</modules></project>`);
  return content;
};

test("maven: nested modules resolve from their own POM and use only declared parents", (t) => {
  const root = workspace(t);
  const path = join(root, "pom.xml");
  const base = pom.replace("<properties>", "<properties><part>middle</part>");
  const middle = child.replace("</project>", "<packaging>pom</packaging></project>");
  const leaf = pom.replace(">service<", ">leaf<").replace("2.1", "4.2");
  mkdirSync(join(root, "middle/leaf"), { recursive: true });
  writeFileSync(path, withModules(base, "${part}"));
  writeFileSync(join(root, "middle/pom.xml"), withModules(middle, "leaf/pom.xml"));
  writeFileSync(join(root, "middle/leaf/pom.xml"), leaf);
  const { nativeProject } = loadMavenProject(path, root);
  assert.deepEqual(nativeProject.sources, ["pom.xml", "middle/pom.xml", "middle/leaf/pom.xml"]);
  const overrides = nativeProject.declarations!.filter((entry) => entry.kind === "override");
  const versions = overrides.map(({ source, value }) => [source, value]);
  assert.deepEqual(versions, [
    ["pom.xml", "2.1"],
    ["pom.xml", "2.2"],
    ["middle/leaf/pom.xml", "4.2"],
  ]);
});

test("maven: module traversal rejects cycles and duplicate physical POMs", (t) => {
  const root = workspace(t);
  const path = join(root, "pom.xml");
  const nested = pom.replace(">service<", ">part<");
  mkdirSync(join(root, "part"));
  writeFileSync(path, withModules(pom, "part"));
  writeFileSync(join(root, "part/pom.xml"), withModules(nested, ".."));
  assert.throws(() => loadMavenProject(path, root), /module cycle/);
  writeFileSync(join(root, "part/pom.xml"), nested);
  writeFileSync(path, withModules(pom, "part", "./part/pom.xml"));
  assert.throws(() => loadMavenProject(path, root), /Duplicate Maven module/);
});

test("maven: module traversal rejects duplicate project coordinates", (t) => {
  const root = workspace(t);
  const path = join(root, "pom.xml");
  mkdirSync(join(root, "other"));
  writeFileSync(path, withModules(pom, "other"));
  writeFileSync(join(root, "other/pom.xml"), pom);
  assert.throws(() => loadMavenProject(path, root), /Duplicate Maven project/);
});

test("maven: parent paths and module symlinks cannot escape the root", (t) => {
  const base = workspace(t);
  const root = join(base, "selected");
  const path = join(root, "pom.xml");
  mkdirSync(root);
  writeFileSync(join(base, "pom.xml"), pom);
  symlinkSync(base, join(root, "linked"), "dir");
  ["..", "linked"].forEach((target) => {
    writeFileSync(path, withModules(pom, target));
    assert.throws(() => loadMavenProject(path, root), /escapes/);
  });
});

test("maven: empty module lists are valid and malformed module lists fail closed", (t) => {
  const empty = load(t, withModules(pom));
  assert.deepEqual(empty.nativeProject.sources, ["pom.xml"]);
  assert.throws(() => load(t, withModules(pom, "")), /relative path/);
  assert.throws(() => load(t, withModules(pom, resolve("child"))), /relative path/);
  assert.throws(() => load(t, withModules(pom, "${missing}")), /Unknown Maven property/);
  assert.throws(() => load(t, withModules(pom.replace(">pom<", ">jar<"), "child")), /packaging/);
  const invalid = withModules(pom, "child").replaceAll("module>", "other>");
  assert.throws(() => load(t, invalid), /modules list/);
});

test("maven: a parent symlink cannot leave the selected root", (t) => {
  const root = workspace(t);
  mkdirSync(join(root, "child"));
  const path = join(root, "child/pom.xml");
  writeFileSync(path, child);
  symlinkSync(resolve("tests/e2e/fixtures/maven/pom.xml"), join(root, "pom.xml"));
  assert.throws(() => loadMavenProject(path, root), /escapes/);
});

test("maven: reads only project dependency management and expands local properties", (t) => {
  const version = "${project.version}-SNAPSHOT";
  const changed = pom.replace("2.1", version);
  const plugin =
    "<build><plugins><plugin><dependencies><dependency/></dependencies></plugin></plugins></build>";
  const { config, nativeProject } = load(t, changed.replace("</project>", plugin + "</project>"));
  assert.deepEqual(config.overrides, { "org.example:library": "1.0-SNAPSHOT" });
  assert.deepEqual(config.dependencies, { "org.example:library": "1.0-SNAPSHOT" });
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

test("maven: rejects unsupported models, profiles and subprojects", (t) => {
  assert.throws(() => load(t, "<model/>"), /project/);
  assert.throws(() => load(t, pom.replace("4.0.0</model", "4.1.0</model")), /modelVersion/);
  assert.throws(() => load(t, pom.replace("<version>1.0</version>", "")), /version/);
  ["profiles", "subprojects"].forEach((tag) => {
    const content = pom.replace("</project>", `<${tag}/></project>`);
    assert.throws(() => load(t, content), /does not support/);
  });
});

test("maven: rejects an input outside the selected root", () => {
  const path = resolve("tests/e2e/fixtures/maven/pom.xml");
  assert.throws(() => loadMavenProject(path, resolve("src")), /escapes/);
});
