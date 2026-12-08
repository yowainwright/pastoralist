import { resolve } from "node:path";
import { getStringField, isRecord } from "../../../utils";
import type { DependencyManifest } from "../../../core/dep-tracker";
import {
  assertPythonSource,
  normalizePythonName,
  pythonRequirement,
  pythonGroups,
  sanitizePythonValue,
  pythonMarkerScope,
  serializePythonSource,
} from "../utils";
import type { PythonDeclaration, PythonDeclarationKind } from "../types";

const UV_SOURCE_FIELDS = new Set([
  "path",
  "git",
  "url",
  "index",
  "workspace",
  "branch",
  "tag",
  "rev",
  "subdirectory",
  "editable",
  "package",
  "marker",
  "extra",
  "group",
]);

export const readUvManifest = (
  path: string,
  document: Record<string, unknown>,
): DependencyManifest & { version: string } => {
  const project = uvTable(document.project);
  const settings = uvSettings(document);
  const requirements = uvStrings(project.dependencies).concat(
    groupRequirements(project["optional-dependencies"]),
    pythonGroups(document["dependency-groups"]),
    uvStrings(settings["dev-dependencies"]),
  );
  const dependencies = Object.fromEntries(requirements.map(pythonRequirement));
  const name = normalizePythonName(getStringField(project, "name") ?? "root");
  const version = getStringField(project, "version") ?? "";
  const manifestPath = resolve(path);
  const manifest = { path: manifestPath, name, version, dependencies };
  return manifest;
};

export const readUvOverrides = (document: Record<string, unknown>): Record<string, string> => {
  const declarations = readUvDeclarations(document, "pyproject.toml");
  const global = declarations.filter((item) => item.kind === "override" && item.scope === "");
  const entries = global.map(({ name, value }) => [name, value]);
  const overrides = Object.fromEntries(entries);
  const hasDuplicates = entries.length !== Object.keys(overrides).length;
  if (hasDuplicates) throw new Error("Multiple uv overrides for one package are not supported yet");
  return overrides;
};

export const readUvDeclarations = (
  document: Record<string, unknown>,
  source: string,
): PythonDeclaration[] => {
  const settings = uvSettings(document);
  const overrides = uvStrings(settings["override-dependencies"]);
  const constraints = uvStrings(settings["constraint-dependencies"]);
  const entries = overrides.map((value) => uvRequirementDeclaration(value, "override", source));
  const constrained = constraints.map((value) =>
    uvRequirementDeclaration(value, "constraint", source),
  );
  const sources = readUvSources(document, source);
  const declarations = entries.concat(constrained, sources);
  assertUvDeclarationScopes(declarations);
  return declarations;
};

export const readUvSources = (
  document: Record<string, unknown>,
  source: string,
): PythonDeclaration[] => {
  const settings = uvSettings(document);
  const sources = Object.entries(uvTable(settings.sources)).flatMap(([name, value]) =>
    uvSourceDeclarations(name, value, source),
  );
  assertUvDeclarationScopes(sources);
  return sources;
};

export const uvSettings = (document: Record<string, unknown>): Record<string, unknown> => {
  const tool = uvTable(document.tool);
  const settings = uvTable(tool.uv);
  return settings;
};

export const uvStrings = (value: unknown): string[] => {
  const empty: string[] = [];
  if (value === undefined) return empty;
  const valid = Array.isArray(value) && value.every((item) => typeof item === "string");
  if (!valid)
    throw new Error(
      "Expected a list of global requirement strings in the uv project; scoped overrides are not supported yet",
    );
  return value;
};

export const uvTable = (value: unknown): Record<string, unknown> => {
  const empty: Record<string, unknown> = {};
  if (value === undefined) return empty;
  if (isRecord(value)) return value;
  throw new Error("Expected a TOML table in the uv project");
};

const assertUvDeclarationScopes = (declarations: PythonDeclaration[]): void => {
  const identities = declarations.map(({ kind, name, scope }) =>
    JSON.stringify([kind, name, scope]),
  );
  if (new Set(identities).size !== identities.length)
    throw new Error("Multiple uv overrides with ambiguous scope are not supported yet");
};

const uvRequirementDeclaration = (
  requirement: string,
  kind: PythonDeclarationKind,
  source: string,
): PythonDeclaration => {
  const [name, specifier] = pythonRequirement(requirement);
  const value = sanitizePythonValue(specifier);
  const scope = pythonMarkerScope(requirement);
  const ecosystem = "PyPI";
  const declaration: PythonDeclaration = { name, value, kind, source, scope, ecosystem };
  return declaration;
};

const uvSourceDeclarations = (
  rawName: string,
  input: unknown,
  source: string,
): PythonDeclaration[] => {
  const values = Array.isArray(input) ? input : [input];
  const name = normalizePythonName(rawName);
  const declarations = values.map((entry) => uvSourceDeclaration(name, entry, source));
  return declarations;
};

const uvSourceDeclaration = (name: string, input: unknown, source: string): PythonDeclaration => {
  const settings = uvTable(input);
  assertPythonSource(settings, UV_SOURCE_FIELDS, "uv");
  const value = serializePythonSource(settings);
  const scope = uvSourceScope(settings);
  const declaration: PythonDeclaration = {
    name,
    value,
    kind: "source",
    source,
    scope,
    ecosystem: "PyPI",
  };
  return declaration;
};

const dependencyGroupStrings = (group: unknown): string[] => {
  if (!Array.isArray(group)) throw new Error("Expected a uv dependency group list");
  const strings = group.filter((entry) => typeof entry === "string");
  return strings;
};

const groupRequirements = (value: unknown): string[] => {
  const groups = uvTable(value);
  const requirements = Object.values(groups).flatMap(dependencyGroupStrings);
  return requirements;
};

const uvSourceScope = (settings: Record<string, unknown>): string => {
  const fields = ["marker", "extra", "group"];
  const entries = fields
    .filter((field) => settings[field] !== undefined)
    .map((field) => [field, settings[field]]);
  if (entries.length === 0) return "";
  const selectors = Object.fromEntries(entries);
  const scope = serializePythonSource(selectors);
  return scope;
};
