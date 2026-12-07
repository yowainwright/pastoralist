import { resolve } from "node:path";
import { getStringField, isRecord } from "../../../utils";
import type { DependencyManifest } from "../../../core/dep-tracker";
import { normalizePythonName, pythonRequirement } from "../utils";

export const readUvManifest = (
  path: string,
  document: Record<string, unknown>,
): DependencyManifest & { version: string } => {
  const project = uvTable(document.project);
  const settings = uvSettings(document);
  if (settings.workspace !== undefined)
    throw new Error("uv workspace tracking is not supported yet; select a standalone project");
  const requirements = uvStrings(project.dependencies).concat(
    groupRequirements(project["optional-dependencies"]),
    groupRequirements(document["dependency-groups"]),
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
  const value = uvSettings(document)["override-dependencies"];
  const requirements = uvStrings(value);
  const entries = requirements.map(pythonRequirement);
  const overrides = Object.fromEntries(entries);
  const hasDuplicates = entries.length !== Object.keys(overrides).length;
  if (hasDuplicates) throw new Error("Multiple uv overrides for one package are not supported yet");
  return overrides;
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
