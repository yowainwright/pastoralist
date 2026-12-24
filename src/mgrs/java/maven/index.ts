import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import type { MavenDeclaration, NativeProject } from "../../types";
import { parseXml, xmlChild, xmlText, type XmlElement } from "./xml";

type Properties = Record<string, string>;
type Pom = { project: XmlElement; source: string };
type Model = { files: Pom[]; properties: Properties };
type DependencyFields = {
  group: string;
  artifact: string;
  type: string;
  classifier: string;
  scope: string;
  version?: string;
  source: string;
};
type Dependency = {
  name: string;
  scope: string;
  version?: string;
  imported: boolean;
  source: string;
};

const MAX_PARENT_DEPTH = 50;
const UNSUPPORTED = ["modules", "subprojects", "profiles"];

export const loadMavenProject = (path: string, root: string) => {
  const model = readModel(path, realpathSync(root), []);
  const { properties } = model;
  const name = interpolate(properties["project.artifactId"], properties);
  const version = interpolate(properties["project.version"], properties);
  const managed = dependencyIndex(model, true);
  const dependencies = directDependencies(model, managed);
  const declarations = managedDependencies(managed, dependencies, properties);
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

const readModel = (path: string, root: string, stack: string[]): Model => {
  const actual = realpathSync(path);
  const local = relative(root, actual);
  const escapes = local === ".." || local.startsWith(`..${sep}`);
  if (escapes) throw new Error("Maven input escapes the selected project root");
  if (stack.includes(actual)) throw new Error("Maven parent cycle");
  if (stack.length > MAX_PARENT_DEPTH) throw new Error("Maven parent chain too deep");
  const project = readProject(actual, stack.length > 0);
  const parent = xmlChild(project, "parent");
  const ancestor = parent && readParent(parent, actual, root, stack.concat(actual));
  const properties = projectProperties(project, ancestor?.properties);
  const source = relative(dirname(stack[0] ?? actual), actual)
    .split(sep)
    .join("/");
  const inherited = ancestor?.files ?? [];
  const files = inherited.concat({ project, source });
  const model = { files, properties };
  return model;
};

const readProject = (path: string, inherited: boolean) => {
  const project = parseXml(readFileSync(path, "utf8"));
  if (project.name !== "project") throw new Error("Expected a Maven <project>");
  const model = xmlText(project, "modelVersion");
  if (model !== "4.0.0") throw new Error("Only Maven modelVersion 4.0.0 is supported");
  const features = inherited ? ["profiles", "subprojects"] : UNSUPPORTED;
  const unsupported = features.find((name) => xmlChild(project, name));
  if (unsupported) throw new Error(`Single-POM tracking does not support <${unsupported}>`);
  const invalidParent = inherited && xmlText(project, "packaging") !== "pom";
  if (invalidParent) throw new Error("Maven parent packaging must be pom");
  return project;
};

const readParent = (parent: XmlElement, path: string, root: string, stack: string[]): Model => {
  const target = xmlText(parent, "relativePath") ?? "../pom.xml";
  if (!target) throw new Error("Local Maven parent lookup is disabled by relativePath");
  if (isAbsolute(target)) throw new Error("Maven parent relativePath must be relative");
  const candidate = resolve(dirname(path), target);
  if (!existsSync(candidate)) throw new Error(`Missing local Maven parent: ${target}`);
  const directory = statSync(candidate).isDirectory();
  const manifest = directory ? resolve(candidate, "pom.xml") : candidate;
  const ancestor = readModel(manifest, root, stack);
  const { files } = ancestor;
  const properties = parentProperties(ancestor.properties, parent);
  const model = { files, properties };
  return model;
};

const parentProperties = (properties: Properties, parent: XmlElement): Properties => {
  const coordinates = ["groupId", "artifactId", "version"].map((field) => {
    const expression = properties[`project.${field}`];
    const resolved = interpolate(expression, properties);
    const isVersion = field === "version";
    const coordinate = isVersion ? expression : resolved;
    const matches = resolved && xmlText(parent, field) === coordinate;
    if (!matches) throw new Error(`Maven parent ${field} does not match local POM`);
    const entry: [string, string] = [`project.parent.${field}`, coordinate];
    return entry;
  });
  const fields = Object.entries(properties).concat(coordinates);
  const inherited = Object.fromEntries(fields);
  return inherited;
};

const projectProperties = (project: XmlElement, inherited: Properties = {}): Properties => {
  const elements = xmlChild(project, "properties")?.children ?? [];
  const entries = elements.map((field): [string, string] => [field.name, field.text.trim()]);
  const groupId = xmlText(project, "groupId") ?? inherited["project.parent.groupId"];
  const artifactId = xmlText(project, "artifactId");
  const version = xmlText(project, "version") ?? inherited["project.parent.version"];
  const missingName = !groupId || !artifactId;
  const missing = missingName || !version;
  if (missing) throw new Error("Maven projects require groupId, artifactId and version");
  const builtins = {
    "project.groupId": groupId,
    "project.artifactId": artifactId,
    "project.version": version,
    version,
  };
  const fields = Object.entries(inherited).concat(entries);
  const properties = Object.assign(Object.fromEntries(fields), builtins);
  return properties;
};

const directDependencies = (model: Model, managed: ReadonlyMap<string, Dependency>) => {
  const direct = dependencyIndex(model, false);
  const entries = Array.from(direct, ([key, dependency]) => {
    const management = managed.get(key);
    const inherited = management?.imported ? undefined : management?.version;
    const version = dependency.version ?? inherited ?? "";
    const value = interpolate(version, model.properties);
    const emptyVersion = dependency.version !== undefined && !value;
    if (emptyVersion) throw new Error(`Empty dependency version for ${dependency.name}`);
    const entry = [key, value] as const;
    return entry;
  });
  const dependencies = Object.fromEntries(entries);
  return dependencies;
};

const managedDependencies = (
  managed: ReadonlyMap<string, Dependency>,
  dependencies: Record<string, string>,
  properties: Properties,
): MavenDeclaration[] => {
  const tracked = Array.from(managed).filter(([key, dependency]) =>
    tracksVersion(dependency, dependencies[key]),
  );
  const declarations = tracked.map(([, dependency]) => managedDeclaration(dependency, properties));
  return declarations;
};

const tracksVersion = (dependency: Dependency, direct: string | undefined): boolean => {
  const declared = dependency.version !== undefined || dependency.imported;
  const required = declared || direct === "";
  return required;
};

const managedDeclaration = (dependency: Dependency, properties: Properties): MavenDeclaration => {
  const { name, version, imported, scope, source } = dependency;
  const value = version && interpolate(version, properties);
  if (!value) throw new Error(`Missing managed version for ${name}`);
  const kind = imported ? "constraint" : "override";
  const declaration: MavenDeclaration = { name, value, kind, source, scope, ecosystem: "Maven" };
  return declaration;
};

const dependencyIndex = (model: Model, managed: boolean) => {
  const entries = model.files.flatMap((file) => fileDependencies(file, managed));
  const nearestByRawKey = new Map(entries);
  const selected = new Map<string, Dependency>();
  entries.forEach(([rawKey, fields]) => {
    if (nearestByRawKey.get(rawKey) !== fields) return;
    const dependency = resolveDependency(fields, model.properties);
    const key = mavenDependencyKey(dependency.name, dependency.scope);
    const inherited = selected.get(key);
    const fromAncestor = inherited && inherited.source !== dependency.source;
    const keepParentDirect = !managed && fromAncestor;
    if (keepParentDirect) return;
    const effective = managed ? inheritManagedVersion(dependency, inherited) : dependency;
    selected.set(key, effective);
  });
  return selected;
};

const inheritManagedVersion = (child: Dependency, parent?: Dependency) => {
  const declared = child.version !== undefined || child.imported;
  if (declared) return child;
  const suppliesVersion = parent?.version !== undefined && !parent.imported;
  if (!suppliesVersion) return child;
  const { version, source } = parent;
  const inherited = Object.assign({}, child, { version, source });
  return inherited;
};

const fileDependencies = (file: Pom, managed: boolean) => {
  const { project, source } = file;
  const parent = managed ? xmlChild(project, "dependencyManagement") : project;
  const elements = dependencyElements(parent);
  const dependencies = elements.map((element) => readDependency(element, source));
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

const readDependency = (element: XmlElement, source: string) => {
  const group = xmlText(element, "groupId") ?? "";
  const artifact = xmlText(element, "artifactId") ?? "";
  const type = xmlText(element, "type") ?? "jar";
  const classifier = xmlText(element, "classifier") ?? "";
  const scope = xmlText(element, "scope") ?? "";
  const version = xmlText(element, "version");
  const rawKey = `${group}:${artifact}:${type}:${classifier}`;
  const fields = { group, artifact, type, classifier, scope, version, source };
  const entry = [rawKey, fields] as const;
  return entry;
};

const resolveDependency = (fields: DependencyFields, properties: Properties): Dependency => {
  const { version, source } = fields;
  const group = interpolate(fields.group, properties);
  const artifact = interpolate(fields.artifact, properties);
  const missing = !group || !artifact;
  if (missing) throw new Error("Maven dependencies require groupId and artifactId");
  const name = `${group}:${artifact}`;
  const type = interpolate(fields.type, properties);
  const imported = interpolate(fields.scope, properties) === "import";
  const invalidImport = imported && type !== "pom";
  if (invalidImport) throw new Error(`Maven import ${name} requires type pom`);
  const scope = dependencyScope(type, interpolate(fields.classifier, properties));
  const dependency = { name, version, scope, imported, source };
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
  const input = "pom.xml";
  const sources = [input];
  const dependents = {};
  const usage = { dependents, complete: false };
  const tracking = { [path]: usage };
  const project: NativeProject = {
    manager: "maven",
    root,
    input,
    declarations,
    sources,
    tracking,
    packageCount: 0,
  };
  return project;
};
