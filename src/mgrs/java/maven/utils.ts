import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { JAVA_MAX_INCLUDE_DEPTH, MAVEN_MANIFEST_FILENAME } from "../constants";
import type { JavaDeclaration } from "../types";
import {
  coordinateScope,
  javaDeclaration,
  javaRelativePath,
  joinScopes,
  mavenName,
} from "../utils";
import { parseXml, xmlChild, xmlChildren, xmlText, type XmlElement } from "./xml";

export type PomModule = { path: string; scope: string };

type PomContext = PomModule & {
  source: string;
  project: XmlElement;
  properties: Record<string, string>;
};

export type PomDocument = PomContext & {
  declarations: JavaDeclaration[];
  management: Record<string, JavaDeclaration>;
};

type PomDependency = {
  name: string;
  version?: string;
  type?: string;
  classifier?: string;
  scope?: string;
};

const MAX_INTERPOLATION_DEPTH = 10;

export const readPomDocument = (
  { path, scope }: PomModule,
  root: string,
  depth = 0,
): PomDocument => {
  const source = javaRelativePath(root, path);
  const project = readPomProject(path);
  const parent = xmlChild(project, "parent");
  const parentPath = parent && localParentPath(path, parent, root);
  const ancestor = readParentDocument(parentPath, root, depth);
  const inherited = ancestor?.properties ?? {};
  const own = pomProperties(project, inherited);
  const properties = Object.assign({}, inherited, own);
  const context = { path, scope, source, project, properties };
  const declarations = pomScopes(context).flatMap((item) => managementDeclarations(item));
  const local = Object.fromEntries(declarations.map(managementEntry));
  const management = Object.assign({}, ancestor?.management, local);
  const document = Object.assign(context, { declarations, management });
  return document;
};

export const pomDependencies = (document: PomDocument): Record<string, string> => {
  const dependencies = xmlChildren(xmlChild(document.project, "dependencies"), "dependency");
  const entries = dependencies.map((dependency) => {
    const entry = readPomDependency(dependency, document.properties);
    const { name, version, type: packaging, classifier } = entry;
    const scope = coordinateScope({ packaging, classifier }, document.scope);
    const key = mavenManagementKey(name, scope, "override");
    const resolved = version ?? document.management[key]?.value ?? "*";
    const pair = [name, resolved] as const;
    return pair;
  });
  const result = Object.fromEntries(entries);
  return result;
};

export const mavenManagementKey = (
  name: string,
  scope: string,
  kind: JavaDeclaration["kind"],
): string => {
  const key = JSON.stringify([name, scope, kind]);
  return key;
};

export const pomModules = (document: PomDocument): PomModule[] => {
  const modules = pomScopes(document).flatMap((scope) => scopedModules(scope));
  return modules;
};

export const pomIdentity = (document: PomDocument) => {
  const name = xmlText(document.project, "artifactId") ?? "root";
  const version = interpolatePom(pomVersion(document.project), document.properties);
  const identity = { name, version };
  return identity;
};

const managementEntry = (declaration: JavaDeclaration) => {
  const { name, scope, kind } = declaration;
  const key = mavenManagementKey(name, scope, kind);
  const entry = [key, declaration] as const;
  return entry;
};

const readParentDocument = (path: string | undefined, root: string, depth: number) => {
  const unavailable = !path || depth >= JAVA_MAX_INCLUDE_DEPTH;
  if (unavailable) return undefined;
  const parent = readPomDocument({ path, scope: "" }, root, depth + 1);
  return parent;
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

const readPomProject = (path: string): XmlElement => {
  const content = readFileSync(path, "utf8");
  const project = parseXml(content);
  if (project.name !== "project") throw new Error(`Expected a Maven <project> in ${path}`);
  return project;
};

const isInsideRoot = (root: string, path: string): boolean => {
  try {
    javaRelativePath(root, path);
    return true;
  } catch {
    return false;
  }
};

const pomPath = (path: string): string => {
  const candidate = String(path);
  const directory = existsSync(candidate) && statSync(candidate).isDirectory();
  if (!directory) return path;
  const manifest = resolve(path, MAVEN_MANIFEST_FILENAME);
  return manifest;
};

const pomProperties = (
  project: XmlElement,
  inherited: Record<string, string>,
): Record<string, string> => {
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
  const properties = Object.assign(builtIn, declaredProperties(project));
  return properties;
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

const pomScopes = (document: PomContext): PomContext[] => {
  const profiles = xmlChildren(xmlChild(document.project, "profiles"), "profile");
  const scoped = profiles.map((profile) => {
    const id = xmlText(profile, "id") ?? "default";
    const scope = joinScopes(document.scope, `profile:${id}`);
    const properties = Object.assign({}, document.properties, declaredProperties(profile));
    const scopedDocument = Object.assign({}, document, { project: profile, properties, scope });
    return scopedDocument;
  });
  const scopes = [document].concat(scoped);
  return scopes;
};

const managementDeclarations = (document: PomContext): JavaDeclaration[] => {
  const managed = xmlChild(document.project, "dependencyManagement", "dependencies");
  const entries = xmlChildren(managed, "dependency").map((dependency) =>
    readPomDependency(dependency, document.properties),
  );
  const versioned = entries.filter((entry) => Boolean(entry.version));
  const declarations = versioned.map((entry) => managementDeclaration(document, entry));
  return declarations;
};

const managementDeclaration = (document: PomContext, entry: PomDependency): JavaDeclaration => {
  const bom = entry.scope === "import";
  const kind: JavaDeclaration["kind"] = bom ? "constraint" : "override";
  const packaging = bom ? undefined : entry.type;
  const { name, classifier } = entry;
  const scope = coordinateScope({ packaging, classifier }, document.scope);
  const value = entry.version ?? "";
  const { source } = document;
  const declaration = javaDeclaration({ name, value, kind, source, scope });
  return declaration;
};

const scopedModules = (document: PomContext): PomModule[] => {
  const modules = xmlChildren(xmlChild(document.project, "modules"), "module");
  const directory = dirname(document.path);
  const paths = modules.map((module) => {
    const declared = interpolatePom(module.text.trim(), document.properties);
    const path = pomPath(resolve(directory, declared));
    if (!existsSync(path)) throw new Error(`Maven module not found: ${declared}`);
    const { scope } = document;
    const child = { path, scope };
    return child;
  });
  return paths;
};

const pomVersion = (project: XmlElement): string => {
  const version = xmlText(project, "version") ?? xmlText(project, "parent", "version") ?? "";
  return version;
};

const interpolatePom = (value: string, properties: Record<string, string>, depth = 0): string => {
  const references = /\$\{([^}]+)\}/g;
  const replaced = value.replace(references, (match, name: string) => properties[name] ?? match);
  const unchanged = replaced === value;
  const exhausted = depth >= MAX_INTERPOLATION_DEPTH;
  const settled = unchanged || exhausted;
  if (settled) return replaced;
  const interpolated: string = interpolatePom(replaced, properties, depth + 1);
  return interpolated;
};

const pomGroupId = (project: XmlElement): string => {
  const groupId = xmlText(project, "groupId") ?? xmlText(project, "parent", "groupId") ?? "";
  return groupId;
};

const declaredProperties = (project: XmlElement): Record<string, string> => {
  const declared = xmlChild(project, "properties")?.children ?? [];
  const entries = declared.map((property) => [property.name, property.text.trim()] as const);
  const properties = Object.fromEntries(entries);
  return properties;
};
