import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, relative, resolve, sep, win32 } from "node:path";
import { homedir } from "node:os";
import { parse, TomlError } from "smol-toml";
import { sync } from "../../utils/glob";
import { isRecord } from "../../utils";
import type { Options } from "../../types";
import type { PythonDeclaration, PythonManager, PythonProject } from "./types";
import type { EcosystemDeclaration, NativeManager } from "../types";

const PYTHON_DIRECT_REFERENCE = /^((?:\[[^\]]+\])?\s*@\s*)(\S+)([\s\S]*)$/;
const PYTHON_URLS = /(["'])([a-z][a-z0-9+.-]*):\/\/[^\s<>]*?\1|[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi;

export const isPythonInput = (path: string): boolean => {
  const filename = win32.basename(path);
  const extension = /(?:\.toml|\.txt|\.in|\.ya?ml|condarc)$/.test(filename);
  const supported = extension || filename === "Pipfile" || isCondaPinFile(path);
  return supported;
};

export const isCondaPinFile = (path: string): boolean => {
  const filename = win32.basename(path);
  const directory = win32.basename(win32.dirname(path));
  const pinFile = filename === "pinned" && directory === "conda-meta";
  return pinFile;
};

export const pythonDeclarationKey = (
  manager: NativeManager,
  declaration: EcosystemDeclaration,
): string => {
  const { ecosystem, kind, source, scope, name, value } = declaration;
  const legacyManager = manager === "uv" || manager === "pdm";
  const legacySource = source === "pyproject.toml" && scope === "";
  const legacy = legacyManager && legacySource && kind === "override";
  const legacyKey = `${name}@${value}`;
  if (legacy) return legacyKey;
  const key = JSON.stringify([manager, ecosystem, kind, source, scope, name, value]);
  return key;
};

export const readPythonToml = (path: string): Record<string, unknown> => {
  const content = readFileSync(path, "utf8");
  const document = parse(content);
  return document;
};

export const pythonMarkerScope = (requirement: string): string => {
  const [, specifier] = pythonRequirement(requirement);
  const direct = /^(?:\[[^\]]+\])?\s*@/.test(specifier);
  const reference = PYTHON_DIRECT_REFERENCE.exec(specifier);
  const tail = reference ? reference[3].trim() : specifier;
  const validReference = !direct || reference !== null;
  const emptyTail = tail === "";
  const markerTail = tail.startsWith(";");
  const validTail = !direct || emptyTail || markerTail;
  const valid = validReference && validTail;
  if (!valid) throw new Error("Unsupported Python requirement marker");
  const marker = tail.indexOf(";");
  if (marker < 0) return "";
  const scope = sanitizePythonValue(tail.slice(marker + 1).trim());
  return scope;
};

export const pythonRequirement = (requirement: string): [string, string] => {
  const match = /^([a-z0-9](?:[a-z0-9._-]*[a-z0-9])?)(?=[\s[<>=!~@;(]|$)([\s\S]*)$/i.exec(
    requirement.trim(),
  );
  if (!match) throw new Error("Unsupported Python requirement; expected a named requirement");
  const name = normalizePythonName(match[1]);
  const specifier = match[2].trim() || "*";
  const entry: [string, string] = [name, specifier];
  return entry;
};

export const assertPythonTrackingOptions = (options: Options): void => {
  const bestCaseEnabled = options.bestCase?.enabled === true;
  const operations = [
    options.checkSecurity,
    options.forceSecurityRefactor,
    options.removeUnused,
    bestCaseEnabled,
  ];
  const unsupported = operations.some(Boolean);
  if (!unsupported) return;
  const manager = options.nativeProject?.manager ?? "uv";
  throw new Error(
    `${manager} supports override tracking only; security checks, fixes, and removal are not supported yet`,
  );
};

export const normalizePythonName = (name: string): string =>
  name.toLowerCase().replace(/[-_.]+/g, "-");

export const pythonGroups = (value: unknown): string[] => {
  const empty: string[] = [];
  if (value === undefined) return empty;
  if (!isRecord(value)) throw new Error("Expected Python dependency groups");
  const entries = Object.entries(value).map(([name, group]) => [normalizePythonName(name), group]);
  const groups = Object.fromEntries(entries);
  if (entries.length !== Object.keys(groups).length)
    throw new Error("Ambiguous dependency group names");
  const requirements = Object.keys(groups).flatMap((name) => expandPythonGroup(name, groups, []));
  return requirements;
};

export const pythonWorkspacePath = (
  path: string,
  manager: "uv" | "pdm",
  directory = dirname(dirname(path)),
): string => {
  const candidate = resolve(directory, "pyproject.toml");
  const boundary = directory === homedir() || dirname(directory) === directory;
  if (boundary) return path;
  if (existsSync(candidate)) {
    const workspace = readAncestorWorkspace(candidate, manager);
    const members = workspace ? pythonWorkspaceMembers(candidate, workspace) : [];
    if (members.includes(path)) return candidate;
  }
  const parent = dirname(directory);
  const ancestor = pythonWorkspacePath(path, manager, parent);
  return ancestor;
};

export const pythonWorkspaceMembers = (path: string, workspace: unknown): string[] => {
  const standalone = [path];
  if (workspace === undefined) return standalone;
  if (!isRecord(workspace)) throw new Error("Expected a Python workspace table");
  const members = pythonStringList(workspace.members);
  const excludes = pythonStringList(workspace.exclude);
  const root = dirname(path);
  const patterns = members.map((member) => `${member}/pyproject.toml`);
  const ignore = excludes.map((member) => `${member}/pyproject.toml`);
  const paths = sync(patterns, { cwd: root, ignore, absolute: true });
  paths.forEach((member) => pythonRelativePath(root, member));
  const manifests = [path].concat(paths);
  return manifests;
};

export const pythonStringList = (value: unknown): string[] => {
  const empty: string[] = [];
  if (value === undefined) return empty;
  const valid = Array.isArray(value) && value.every((item) => typeof item === "string");
  if (!valid) throw new Error("Expected a list of Python requirement strings");
  return value;
};

export const sanitizePythonValue = (value: string): string => {
  const reference =
    PYTHON_DIRECT_REFERENCE.exec(value) ??
    /^(\s*)([a-z][a-z0-9+.-]*:\/\/[^\s<>]+)([\s\S]*)$/i.exec(value);
  if (reference) {
    const [, prefix, source, tail] = reference;
    const safeSource = sanitizePythonUrl(source);
    const suffix = tail.replace(PYTHON_URLS, sanitizePythonUrlMatch);
    const sanitized = prefix + safeSource + suffix;
    return sanitized;
  }
  const sanitized = value.replace(PYTHON_URLS, sanitizePythonUrlMatch);
  return sanitized;
};

export const serializePythonSource = (value: unknown): string => {
  const sorted = sortPythonSource(value);
  const serialized = JSON.stringify(sorted);
  return serialized;
};

export const assertPythonSource = (
  source: Record<string, unknown>,
  fields: Set<string>,
  manager: "uv" | "pixi" | "hatch",
): void => {
  const validFields = Object.entries(source).every(
    ([key, value]) => fields.has(key) && validPythonSourceField(key, value),
  );
  const primary = ["path", "git", "url", "index", "workspace"];
  const selected = primary.filter((key) => Object.hasOwn(source, key));
  const hasVersion = manager === "pixi" && typeof source.version === "string";
  const versionOnly = hasVersion && selected.length === 0;
  const validPrimary = selected.length === 1 || versionOnly;
  const invalid = !validFields || !validPrimary;
  if (invalid) throw new Error("Unsupported Python source shape");
  assertPythonSourceOptions(source, hasVersion, manager);
};

export const createPythonProject = (
  path: string,
  manager: PythonManager,
  declarations: PythonDeclaration[],
  root = dirname(path),
): PythonProject => {
  const dependents = {};
  const evidence = { dependents, complete: false };
  const tracking = { [path]: evidence };
  const source = pythonRelativePath(root, path);
  const origins = declarations.map((declaration) => declaration.source);
  const sources = Array.from(new Set([source].concat(origins)));
  const nativeProject = { manager, declarations, tracking, packageCount: 0, root, sources };
  const overrides = {};
  const config = { name: "root", version: "", overrides };
  const project = { config, nativeProject };
  return project;
};

export const pythonRelativePath = (root: string, path: string): string => {
  const local = relative(realpathSync(root), realpathSync(path));
  const escapes = local === ".." || local.startsWith(`..${sep}`);
  if (escapes) throw new Error("Python input escapes the selected project root");
  const normalized = local.split(sep).join("/");
  return normalized;
};

const sanitizePythonUrlMatch = (source: string): string => {
  const quoted = source.startsWith('"') || source.startsWith("'");
  const delimiter = quoted ? source[0] : "";
  const urlSource = quoted ? source.slice(1, -1) : source;
  const url = sanitizePythonUrl(urlSource);
  const sanitized = delimiter + url + delimiter;
  return sanitized;
};

const sanitizePythonUrl = (source: string): string => {
  const absolute = /^[a-z][a-z0-9+.-]*:\/\//i.test(source);
  if (!absolute) {
    const sanitized = source.replace(PYTHON_URLS, sanitizePythonUrlMatch);
    return sanitized;
  }
  const url = new URL(source);
  url.username = "";
  url.password = "";
  url.search = "";
  const sanitized = url.toString();
  return sanitized;
};

const expandPythonGroupEntry = (
  entry: unknown,
  groups: Record<string, unknown>,
  parents: string[],
): string[] => {
  if (typeof entry === "string") {
    const literal = [entry];
    return literal;
  }
  const include = isRecord(entry) && Object.keys(entry).length === 1 && entry["include-group"];
  if (typeof include !== "string") throw new Error("Unsupported dependency group entry");
  const target = normalizePythonName(include);
  const nested = expandPythonGroup(target, groups, parents);
  return nested;
};

const expandPythonGroup = (
  name: string,
  groups: Record<string, unknown>,
  stack: string[],
): string[] => {
  if (stack.includes(name))
    throw new Error(`Dependency group cycle: ${stack.concat(name).join(" -> ")}`);
  const group = groups[name];
  if (!Array.isArray(group)) throw new Error(`Missing or invalid dependency group: ${name}`);
  const parents = stack.concat(name);
  const requirements = group.flatMap((entry) => expandPythonGroupEntry(entry, groups, parents));
  return requirements;
};

const validPythonSourceField = (key: string, value: unknown): boolean => {
  const workspace = value === true;
  const booleanField = key === "editable" || key === "package";
  if (key === "workspace") return workspace;
  if (booleanField) {
    const valid = typeof value === "boolean";
    return valid;
  }
  if (key === "extras") {
    const valid =
      Array.isArray(value) && value.every((item) => typeof item === "string" && item.length > 0);
    return valid;
  }
  const valid = typeof value === "string" && value.trim().length > 0;
  return valid;
};

const assertPythonSourceOptions = (
  source: Record<string, unknown>,
  hasVersion: boolean,
  manager: "uv" | "pixi" | "hatch",
): void => {
  const references = [source.branch, source.tag, source.rev].filter((value) => value !== undefined);
  const missingGit = references.length > 0 && !source.git;
  const invalidRevision = references.length > 1 || missingGit;
  const archive = Boolean(source.git || source.url);
  const local = Boolean(source.path || source.workspace);
  const direct = Boolean(source.path || archive);
  const supportsSubdirectory = supportsPythonSubdirectory(source, manager);
  const invalidSubdirectory = source.subdirectory !== undefined && !supportsSubdirectory;
  const invalidEditable = source.editable !== undefined && !local;
  const invalidVersion = hasVersion && direct;
  const invalid = [invalidRevision, invalidSubdirectory, invalidEditable, invalidVersion].some(
    Boolean,
  );
  if (invalid) throw new Error("Conflicting Python source fields");
};

const supportsPythonSubdirectory = (
  source: Record<string, unknown>,
  manager: "uv" | "pixi" | "hatch",
): boolean => {
  const hatchPath = manager === "hatch" && Boolean(source.path);
  const supported = Boolean(source.git || source.url) || hatchPath;
  return supported;
};

const sortPythonSource = (value: unknown): unknown => {
  if (typeof value === "string") {
    const safe = sanitizePythonValue(value);
    return safe;
  }
  if (typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    const items = value.map(sortPythonSource);
    return items;
  }
  if (!isRecord(value)) throw new Error("Unsupported Python source value");
  const entries = Object.keys(value)
    .toSorted()
    .map((key) => [key, sortPythonSource(value[key])]);
  const sorted = Object.fromEntries(entries);
  return sorted;
};

const readAncestorWorkspace = (path: string, manager: "uv" | "pdm"): unknown => {
  try {
    const document = readPythonToml(path);
    const settings = isRecord(document.tool) && document.tool[manager];
    const workspace = isRecord(settings) && settings.workspace;
    return workspace;
  } catch (error) {
    if (error instanceof TomlError) return undefined;
    throw error;
  }
};
