import { readFileSync, realpathSync } from "node:fs";
import { dirname, relative, sep } from "node:path";
import type { MavenDeclaration, NativeProject } from "../../types";
import { parseXml, xmlChild, xmlText, type XmlElement } from "./xml";

type Properties = Record<string, string>;
type Dependency = { name: string; scope: string; version?: string; imported: boolean };

const UNSUPPORTED = ["parent", "modules", "subprojects", "profiles"];

export const loadMavenProject = (path: string, root: string) => {
  const project = readProject(path, root);
  const properties = projectProperties(project);
  const name = interpolate(properties["project.artifactId"], properties);
  const version = interpolate(properties["project.version"], properties);
  const declarations = managedDependencies(project, properties);
  const dependencies = directDependencies(project, properties);
  const global = declarations.filter((item) => item.kind === "override" && !item.scope);
  const overrides = Object.fromEntries(global.map((item) => [item.name, item.value]));
  const config = { name, version, dependencies, overrides };
  const nativeProject = mavenProject(path, declarations);
  const appendixEcosystem = "Maven" as const;
  const result = { config, nativeProject, appendixEcosystem };
  return result;
};

export const mavenDependencyKey = (name: string, scope: string): string => {
  const key = scope ? `${name}:${scope}` : name;
  return key;
};

const readProject = (path: string, root: string) => {
  const local = relative(realpathSync(root), realpathSync(path));
  const escapes = local === ".." || local.startsWith(`..${sep}`);
  if (escapes) throw new Error("Maven input escapes the selected project root");
  const project = parseXml(readFileSync(path, "utf8"));
  if (project.name !== "project") throw new Error("Expected a Maven <project>");
  const model = xmlText(project, "modelVersion");
  if (model !== "4.0.0") throw new Error("Only Maven modelVersion 4.0.0 is supported");
  const unsupported = UNSUPPORTED.find((name) => xmlChild(project, name));
  if (unsupported) throw new Error(`Single-POM tracking does not support <${unsupported}>`);
  return project;
};

const projectProperties = (project: XmlElement): Properties => {
  const elements = xmlChild(project, "properties")?.children ?? [];
  const entries = elements.map((field) => [field.name, field.text.trim()]);
  const groupId = xmlText(project, "groupId");
  const artifactId = xmlText(project, "artifactId");
  const version = xmlText(project, "version");
  const missingName = !groupId || !artifactId;
  const missing = missingName || !version;
  if (missing) throw new Error("Maven projects require groupId, artifactId and version");
  const builtins = {
    "project.groupId": groupId,
    "project.artifactId": artifactId,
    "project.version": version,
    version,
  };
  const properties = Object.assign(Object.fromEntries(entries), builtins);
  return properties;
};

const managedDependencies = (project: XmlElement, properties: Properties): MavenDeclaration[] => {
  const managed = xmlChild(project, "dependencyManagement");
  const elements = dependencyElements(managed);
  const declarations = elements.map((element) => {
    const dependency = readDependency(element, properties);
    const { name, version: value, imported, scope } = dependency;
    if (!value) throw new Error(`Missing managed version for ${name}`);
    const kind = imported ? "constraint" : "override";
    const declaration: MavenDeclaration = {
      name,
      value,
      kind,
      source: "pom.xml",
      scope,
      ecosystem: "Maven",
    };
    return declaration;
  });
  return declarations;
};

const directDependencies = (project: XmlElement, properties: Properties) => {
  const elements = dependencyElements(project);
  const entries = elements.map((element) => {
    const { name, scope, version } = readDependency(element, properties);
    const key = mavenDependencyKey(name, scope);
    const entry = [key, version ?? ""] as const;
    return entry;
  });
  const dependencies = Object.fromEntries(entries);
  return dependencies;
};

const dependencyElements = (parent: XmlElement | undefined): XmlElement[] => {
  const list = xmlChild(parent, "dependencies");
  const elements = list?.children ?? [];
  const unexpected = elements.some((element) => element.name !== "dependency");
  const invalid = unexpected || list?.text.trim();
  if (invalid) throw new Error("Invalid Maven dependencies list");
  return elements;
};

const readDependency = (element: XmlElement, properties: Properties): Dependency => {
  const field = (key: string) => {
    const text = xmlText(element, key);
    const value = text && interpolate(text, properties);
    return value;
  };
  const group = field("groupId");
  const artifact = field("artifactId");
  const missing = !group || !artifact;
  if (missing) throw new Error("Maven dependencies require groupId and artifactId");
  const name = `${group}:${artifact}`;
  const version = field("version");
  const type = field("type") ?? "jar";
  const imported = field("scope") === "import";
  const invalidImport = imported && type !== "pom";
  if (invalidImport) throw new Error(`Maven import ${name} requires type pom`);
  const scope = dependencyScope(type, field("classifier"));
  const dependency = { name, version, scope, imported };
  return dependency;
};

const dependencyScope = (type: string, classifier?: string) => {
  const packaging = type !== "jar" && `packaging=${type}`;
  const classified = classifier && `classifier=${classifier}`;
  const scope = [packaging, classified].filter(Boolean).join("; ");
  return scope;
};

const interpolate = (text: string, properties: Properties, depth = 0): string => {
  if (!text.includes("${")) return text;
  if (depth >= 10) throw new Error("Unresolved Maven property chain");
  let length = text.length;
  const resolved = text.replace(/\$\{([^}]+)\}/g, (match, key: string) => {
    if (!Object.hasOwn(properties, key)) throw new Error(`Unknown Maven property: ${key}`);
    const value = properties[key];
    length += value.length - match.length;
    if (length > 8192) throw new Error("Maven property expansion too long");
    return value;
  });
  if (resolved === text) throw new Error(`Unresolved Maven property in ${text}`);
  const result = interpolate(resolved, properties, depth + 1);
  return result;
};

const mavenProject = (path: string, declarations: MavenDeclaration[]): NativeProject => {
  const root = dirname(path);
  const sources = ["pom.xml"];
  const dependents = {};
  const usage = { dependents, complete: false };
  const tracking = { [path]: usage };
  const project: NativeProject = {
    manager: "maven",
    root,
    declarations,
    sources,
    tracking,
    packageCount: 0,
  };
  return project;
};
