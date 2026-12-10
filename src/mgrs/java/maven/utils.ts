import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { JAVA_MAX_INCLUDE_DEPTH, MAVEN_MANIFEST_FILENAME } from "../constants";
import type { JavaDeclaration } from "../types";
import { coordinateScope, javaDeclaration, javaRelativePath, mavenName } from "../utils";
import { parseXml, xmlChild, xmlChildren, xmlText, type XmlElement } from "./xml";

export type PomDocument = {
  path: string;
  source: string;
  project: XmlElement;
  properties: Record<string, string>;
};

type PomDependency = {
  name: string;
  version?: string;
  type?: string;
  classifier?: string;
  scope?: string;
};

const MAX_INTERPOLATION_DEPTH = 10;

export const readPomProject = (path: string): XmlElement => {
  const content = readFileSync(path, "utf8");
  const project = parseXml(content);
  if (project.name !== "project") throw new Error(`Expected a Maven <project> in ${path}`);
  return project;
};

export const readPomDocument = (path: string, root: string): PomDocument => {
  const source = javaRelativePath(root, path);
  const project = readPomProject(path);
  const inherited = parentProperties(path, project, root, 0);
  const own = pomProperties(project, inherited);
  const properties = Object.assign({}, inherited, own);
  const absolute = resolve(path);
  const document = { path: absolute, source, project, properties };
  return document;
};

const parentProperties = (
  path: string,
  project: XmlElement,
  root: string,
  depth: number,
): Record<string, string> => {
  const empty: Record<string, string> = {};
  const parent = xmlChild(project, "parent");
  const parentPath = parent && localParentPath(path, parent, root);
  const tooDeep = depth >= JAVA_MAX_INCLUDE_DEPTH;
  const unavailable = !parentPath || tooDeep;
  if (unavailable) return empty;
  const parentProject = readPomProject(parentPath);
  const inherited = parentProperties(parentPath, parentProject, root, depth + 1);
  const own = pomProperties(parentProject, inherited);
  const properties = Object.assign({}, inherited, own);
  return properties;
};

const localParentPath = (path: string, parent: XmlElement, root: string): string | undefined => {
  const declared = xmlChild(parent, "relativePath");
  const relativePath = declared ? declared.text.trim() : "../pom.xml";
  if (!relativePath) return undefined;
  const candidate = pomPath(resolve(dirname(path), relativePath));
  if (!existsSync(candidate)) return undefined;
  const inside = isInsideRoot(root, candidate);
  if (!inside) return undefined;
  const parentId = mavenName(xmlText(parent, "groupId") ?? "", xmlText(parent, "artifactId") ?? "");
  const project = readPomProject(candidate);
  const candidateId = mavenName(pomGroupId(project), xmlText(project, "artifactId") ?? "");
  const matches = parentId === candidateId;
  if (!matches) return undefined;
  return candidate;
};

const isInsideRoot = (root: string, path: string): boolean => {
  try {
    javaRelativePath(root, path);
    return true;
  } catch {
    return false;
  }
};

export const pomPath = (path: string): string => {
  const directory = existsSync(path) && statSync(path).isDirectory();
  if (!directory) return path;
  const manifest = resolve(path, MAVEN_MANIFEST_FILENAME);
  return manifest;
};

const pomGroupId = (project: XmlElement): string => {
  const groupId = xmlText(project, "groupId") ?? xmlText(project, "parent", "groupId") ?? "";
  return groupId;
};

const pomVersion = (project: XmlElement): string => {
  const version = xmlText(project, "version") ?? xmlText(project, "parent", "version") ?? "";
  return version;
};

const pomProperties = (
  project: XmlElement,
  inherited: Record<string, string>,
): Record<string, string> => {
  const declared = xmlChild(project, "properties")?.children ?? [];
  const entries = declared.map((property) => [property.name, property.text.trim()] as const);
  const version = pomVersion(project);
  const groupId = pomGroupId(project);
  const artifactId = xmlText(project, "artifactId") ?? "";
  const parentVersion = xmlText(project, "parent", "version") ?? inherited["project.version"] ?? "";
  const builtIn = {
    "project.version": version,
    "project.groupId": groupId,
    "project.artifactId": artifactId,
    "project.parent.version": parentVersion,
    version,
  };
  const properties = Object.assign(builtIn, Object.fromEntries(entries));
  return properties;
};

export const interpolatePom = (
  value: string,
  properties: Record<string, string>,
  depth = 0,
): string => {
  const references = /\$\{([^}]+)\}/g;
  const replaced = value.replace(references, (match, name: string) => properties[name] ?? match);
  const unchanged = replaced === value;
  const exhausted = depth >= MAX_INTERPOLATION_DEPTH;
  const settled = unchanged || exhausted;
  if (settled) return replaced;
  const interpolated: string = interpolatePom(replaced, properties, depth + 1);
  return interpolated;
};

const readPomDependency = (dependency: XmlElement, properties: Record<string, string>) => {
  const field = (name: string): string | undefined => {
    const text = xmlText(dependency, name);
    if (text === undefined) return undefined;
    const value = interpolatePom(text, properties);
    return value;
  };
  const group = field("groupId");
  const artifact = field("artifactId");
  const missing = !group || !artifact;
  if (missing) throw new Error("Maven dependencies require groupId and artifactId");
  const name = mavenName(group, artifact);
  const version = field("version");
  const type = field("type");
  const classifier = field("classifier");
  const scope = field("scope");
  const result: PomDependency = { name, version, type, classifier, scope };
  return result;
};

export const pomDependencies = (document: PomDocument): Record<string, string> => {
  const managed = managedVersions(document);
  const dependencies = xmlChildren(xmlChild(document.project, "dependencies"), "dependency");
  const entries = dependencies.map((dependency) => {
    const { name, version } = readPomDependency(dependency, document.properties);
    const resolved = version ?? managed[name] ?? "*";
    const entry = [name, resolved] as const;
    return entry;
  });
  const result = Object.fromEntries(entries);
  return result;
};

const managedVersions = (document: PomDocument): Record<string, string> => {
  const declarations = pomDeclarations(document).filter((item) => item.kind === "override");
  const entries = declarations.map(({ name, value }) => [name, value] as const);
  const versions = Object.fromEntries(entries);
  return versions;
};

export const pomDeclarations = (document: PomDocument): JavaDeclaration[] => {
  const root = managementDeclarations(document, document.project, "");
  const profiles = xmlChildren(xmlChild(document.project, "profiles"), "profile");
  const scoped = profiles.flatMap((profile) => {
    const id = xmlText(profile, "id") ?? "default";
    const declarations = managementDeclarations(document, profile, `profile:${id}`);
    return declarations;
  });
  const declarations = root.concat(scoped);
  return declarations;
};

const managementDeclarations = (
  document: PomDocument,
  container: XmlElement,
  context: string,
): JavaDeclaration[] => {
  const managed = xmlChild(container, "dependencyManagement", "dependencies");
  const entries = xmlChildren(managed, "dependency").map((dependency) =>
    readPomDependency(dependency, document.properties),
  );
  const versioned = entries.filter((entry) => Boolean(entry.version));
  const declarations = versioned.map((entry) => managementDeclaration(document, entry, context));
  return declarations;
};

const managementDeclaration = (
  document: PomDocument,
  entry: PomDependency,
  context: string,
): JavaDeclaration => {
  const bom = entry.scope === "import";
  const kind: JavaDeclaration["kind"] = bom ? "constraint" : "override";
  const packaging = bom ? undefined : entry.type;
  const { name, classifier } = entry;
  const scope = coordinateScope({ packaging, classifier }, context);
  const value = entry.version ?? "";
  const { source } = document;
  const declaration = javaDeclaration({ name, value, kind, source, scope });
  return declaration;
};

export const pomModules = (document: PomDocument): string[] => {
  const modules = xmlChildren(xmlChild(document.project, "modules"), "module");
  const directory = dirname(document.path);
  const paths = modules.map((module) => {
    const declared = module.text.trim();
    const path = pomPath(resolve(directory, declared));
    if (!existsSync(path)) throw new Error(`Maven module not found: ${declared}`);
    return path;
  });
  return paths;
};

export const pomIdentity = (document: PomDocument) => {
  const name = xmlText(document.project, "artifactId") ?? "root";
  const version = interpolatePom(pomVersion(document.project), document.properties);
  const identity = { name, version };
  return identity;
};
