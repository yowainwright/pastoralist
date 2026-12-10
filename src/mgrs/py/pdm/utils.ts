import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { validRange } from "@renovatebot/pep440";
import type { DependencyManifest } from "../../../core/dep-tracker";
import { getStringField, isRecord } from "../../../utils";
import {
  normalizePythonName,
  pythonRequirement,
  pythonGroups,
  sanitizePythonValue,
} from "../utils";
import { PDM_LOCK_FILENAME } from "./constants";

export const declaresPdm = (document: Record<string, unknown>): boolean => {
  const resolution = pdmTable(pdmSettings(document).resolution);
  const declared = resolution.overrides !== undefined;
  return declared;
};

export const readPdmManifest = (path: string, document: Record<string, unknown>) => {
  const project = pdmTable(document.project);
  const settings = pdmSettings(document);
  const requirements = pdmStrings(project.dependencies).concat(
    groupRequirements(project["optional-dependencies"]),
    pythonGroups(document["dependency-groups"]),
    groupRequirements(settings["dev-dependencies"]),
  );
  const dependencies = Object.fromEntries(
    requirements.flatMap((requirement) => dependencyEntry(requirement)),
  );
  const name = normalizePythonName(getStringField(project, "name") ?? "root");
  const version = getStringField(project, "version") ?? "";
  const manifestPath = resolve(path);
  const manifest: DependencyManifest = { path: manifestPath, name, dependencies };
  const lockfile = selectedLockfile(path, settings);
  const result = { manifest, version, requirements, lockfile };
  return result;
};

export const readPdmOverrides = (document: Record<string, unknown>): Record<string, string> => {
  const resolution = pdmTable(pdmSettings(document).resolution);
  const values = pdmTable(resolution.overrides);
  const entries = Object.entries(values).map(overrideEntry);
  const overrides = Object.fromEntries(entries);
  const hasDuplicates = entries.length !== Object.keys(overrides).length;
  if (hasDuplicates) throw new Error("Multiple PDM overrides for one normalized package name");
  return overrides;
};

export const pdmRequirement = (requirement: string): [string, string] | undefined => {
  try {
    const entry = pythonRequirement(requirement);
    return entry;
  } catch {
    return undefined;
  }
};

export const pdmOverrideSpecifier = (value: string): string | undefined => {
  const input = value.trim();
  if (URL.canParse(input)) {
    const source = `@ ${input}`;
    return source;
  }
  if (validRange(input)) return input;
  const pinned = `==${input}`;
  if (validRange(pinned)) return pinned;
  return undefined;
};

export const pdmStrings = (value: unknown): string[] => {
  const empty: string[] = [];
  if (value === undefined) return empty;
  const valid = Array.isArray(value) && value.every((item) => typeof item === "string");
  if (!valid) throw new Error("Expected a list of requirement strings in the PDM project");
  return value;
};

export const pdmSettings = (document: Record<string, unknown>) => {
  const tool = pdmTable(document.tool);
  const settings = pdmTable(tool.pdm);
  return settings;
};

export const pdmTable = (value: unknown): Record<string, unknown> => {
  const empty: Record<string, unknown> = {};
  if (value === undefined) return empty;
  const table = isRecord(value) && !(value instanceof Date);
  if (table) return value;
  throw new Error("Expected a TOML table in the PDM project");
};

const dependencyEntry = (requirement: string): Array<[string, string]> => {
  const entry = pdmRequirement(requirement);
  const entries = entry ? [entry] : [];
  return entries;
};

const overrideEntry = ([name, value]: [string, unknown]): [string, string] => {
  const validName = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/i.test(name);
  const isString = typeof value === "string";
  const validType = validName && isString;
  if (!validType) throw new Error(`Unsupported PDM override: ${name}`);
  const specifier = pdmOverrideSpecifier(value);
  if (specifier === undefined) throw new Error(`Unsupported PDM override value for ${name}`);
  const normalized = normalizePythonName(name);
  const safe = sanitizePythonValue(value);
  const entry: [string, string] = [normalized, safe];
  return entry;
};

const groupRequirements = (value: unknown): string[] => {
  const groups = pdmTable(value);
  const requirements = Object.values(groups).flatMap((group) => pdmStrings(group));
  return requirements;
};

const selectedLockfile = (path: string, settings: Record<string, unknown>): string => {
  const root = dirname(path);
  const native = resolve(root, PDM_LOCK_FILENAME);
  const format = pdmTable(settings.lock).format;
  if (format !== "pylock") return native;
  const pylock = resolve(root, "pylock.toml");
  if (existsSync(pylock)) return pylock;
  return native;
};
