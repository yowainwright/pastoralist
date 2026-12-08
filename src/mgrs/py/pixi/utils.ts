import type { PythonDeclaration } from "../types";
import { isRecord } from "../../../utils";
import {
  assertPythonSource,
  normalizePythonName,
  pythonStringList,
  sanitizePythonValue,
  serializePythonSource,
} from "../utils";

const PIXI_OVERRIDE_FIELDS = new Set([
  "version",
  "index",
  "path",
  "editable",
  "git",
  "branch",
  "tag",
  "rev",
  "subdirectory",
  "url",
  "extras",
]);

export const readPixiDeclarations = (
  document: Record<string, unknown>,
  source: string,
): PythonDeclaration[] => {
  const nested = pixiTable(pixiTable(document.tool).pixi);
  const standalone = source !== "pyproject.toml";
  const settings = standalone ? document : nested;
  const features: string[] = [];
  const environments = Object.assign({ default: features }, pixiTable(settings.environments));
  const workspace = pixiTable(settings.workspace ?? settings.project);
  const platforms = pixiPlatforms(workspace.platforms);
  const all = [""];
  const targeted = platforms.length > 0;
  const targets = targeted ? platforms : all;
  const context = { settings, source, targets };
  const declarations = Object.entries(environments).flatMap((entry) =>
    pixiEnvironment(entry, context),
  );
  return declarations;
};

export const pixiTable = (value: unknown): Record<string, unknown> => {
  const empty = {};
  if (value === undefined) return empty;
  if (!isRecord(value)) throw new Error("Expected a Pixi table");
  return value;
};

const pixiPlatforms = (value: unknown): string[] => {
  const empty: string[] = [];
  if (value === undefined) return empty;
  if (!Array.isArray(value)) throw new Error("Expected a list of Pixi platforms");
  const platforms = value.map(pixiPlatformName);
  return platforms;
};

const pixiPlatformName = (value: unknown): string => {
  if (typeof value === "string") return value;
  const platform = pixiTable(value);
  const name = platform.name;
  const valid = typeof name === "string" && name.trim().length > 0;
  if (!valid) throw new Error("Pixi platform tables require an explicit name");
  return name;
};

const pixiEnvironment = (
  [environment, value]: [string, unknown],
  context: { settings: Record<string, unknown>; source: string; targets: string[] },
): PythonDeclaration[] => {
  const { settings, source, targets } = context;
  const features = selectedPixiFeatures(settings, value);
  const overrides = features.reduce<Record<string, unknown>>(mergePixiFeature, {});
  const workspace = pixiTable(settings.workspace ?? settings.project);
  const effective = mergePixiFeature(overrides, workspace);
  const restrictions = features.map((feature) => feature.platforms);
  const platforms = targets.filter((platform) => matchesPixiPlatform(platform, restrictions));
  const declarations = platforms.flatMap((platform) =>
    pixiDeclarations(effective, { source, environment, platform }),
  );
  return declarations;
};

const matchesPixiPlatform = (platform: string, restrictions: unknown[]): boolean => {
  const matches = restrictions.every((restriction) => {
    if (restriction === undefined) return true;
    const supported = pythonStringList(restriction).includes(platform);
    return supported;
  });
  return matches;
};

const selectedPixiFeatures = (
  settings: Record<string, unknown>,
  environment: unknown,
): Record<string, unknown>[] => {
  const configuration = Array.isArray(environment)
    ? { features: environment }
    : pixiTable(environment);
  const features = pythonStringList(configuration.features);
  const definitions = pixiTable(settings.feature);
  const selected = features.map((name) => {
    if (!Object.hasOwn(definitions, name)) throw new Error(`Unknown Pixi feature: ${name}`);
    const feature = pixiTable(definitions[name]);
    return feature;
  });
  const includeDefault = configuration["no-default-feature"] !== true;
  const defaults = includeDefault ? [settings] : [];
  const ordered = [configuration].concat(selected, defaults);
  return ordered;
};

const mergePixiFeature = (result: Record<string, unknown>, feature: Record<string, unknown>) => {
  const options = pixiTable(feature["pypi-options"]);
  const overrides = pixiTable(options["dependency-overrides"]);
  const merged = Object.assign({}, overrides, result);
  return merged;
};

const pixiDeclarations = (
  overrides: Record<string, unknown>,
  context: { source: string; environment: string; platform: string },
): PythonDeclaration[] => {
  const { source, environment, platform } = context;
  const scope = platform
    ? `environment:${environment}; platform:${platform}`
    : `environment:${environment}`;
  const declarations = Object.entries(overrides).map(([rawName, raw]): PythonDeclaration => {
    const name = normalizePythonName(rawName);
    const value = pixiOverrideValue(raw);
    const kind: PythonDeclaration["kind"] = "override";
    const ecosystem: PythonDeclaration["ecosystem"] = "PyPI";
    const fields = { source, scope, kind, ecosystem };
    const declaration = Object.assign({ name, value }, fields);
    return declaration;
  });
  return declarations;
};

const pixiOverrideValue = (value: unknown): string => {
  if (typeof value === "string") {
    if (!value.trim()) throw new Error("Empty Pixi override");
    const safe = sanitizePythonValue(value);
    return safe;
  }
  const source = pixiTable(value);
  assertPythonSource(source, PIXI_OVERRIDE_FIELDS, "pixi");
  const serialized = serializePythonSource(source);
  return serialized;
};
