import type { PythonDeclaration } from "../types";
import { isRecord } from "../../../utils";
import {
  assertPythonSource,
  normalizePythonName,
  sanitizePythonValue,
  serializePythonSource,
} from "../utils";

export const readHatchDeclarations = (
  settings: Record<string, unknown>,
  source: string,
): PythonDeclaration[] => {
  const defaults = {};
  const envs = Object.assign({ default: defaults }, hatchTable(settings.envs));
  const context = { settings, envs };
  const declarations = Object.keys(envs).flatMap((environment) => {
    const values = inheritedHatchSources(environment, context, []);
    const scope = `environment:${environment}`;
    const entries = hatchDeclarations(values, source, scope);
    return entries;
  });
  return declarations;
};

const hatchDeclarations = (
  values: Record<string, unknown>,
  source: string,
  scope: string,
): PythonDeclaration[] => {
  const entries = Object.entries(values).map(([rawName, raw]) => {
    const name = normalizePythonName(rawName);
    const value = hatchSourceValue(raw);
    const fields: Pick<PythonDeclaration, "source" | "scope" | "kind" | "ecosystem"> = {
      source,
      scope,
      kind: "source",
      ecosystem: "PyPI",
    };
    const declaration = Object.assign({ name, value }, fields);
    return declaration;
  });
  return entries;
};

const hatchTable = (value: unknown): Record<string, unknown> => {
  const empty = {};
  if (value === undefined) return empty;
  if (!isRecord(value)) throw new Error("Expected a Hatch table");
  return value;
};

const inheritedHatchSources = (
  name: string,
  context: { settings: Record<string, unknown>; envs: Record<string, unknown> },
  stack: string[],
): Record<string, unknown> => {
  if (stack.includes(name)) throw new Error("Hatch source inheritance cycle");
  const environment = readHatchEnvironment(context.envs, name);
  const sources = hatchTable(environment.sources);
  if (name === "default") {
    const defaults = Object.assign({}, hatchTable(context.settings.sources), sources);
    return defaults;
  }
  const detached = environment.detached === true || environment.template === name;
  if (detached) return sources;
  const template = String(environment.template ?? "default");
  const parents = stack.concat(name);
  const inherited = inheritedHatchSources(template, context, parents);
  const merged = Object.assign({}, inherited, sources);
  return merged;
};

const readHatchEnvironment = (envs: Record<string, unknown>, name: string) => {
  if (!Object.hasOwn(envs, name)) throw new Error(`Unknown Hatch template: ${name}`);
  const environment = hatchTable(envs[name]);
  return environment;
};

const hatchSourceValue = (raw: unknown): string => {
  if (typeof raw === "string") {
    if (!raw.trim()) throw new Error("Empty Hatch source path");
    if (raw.includes("{")) throw new Error("Unresolved Hatch source context");
    const path = sanitizePythonValue(raw);
    return path;
  }
  const source = hatchTable(raw);
  assertPythonSource(source, HATCH_SOURCE_FIELDS, "hatch");
  const dynamic = Object.values(source).some(
    (value) => typeof value === "string" && value.includes("{"),
  );
  if (dynamic) throw new Error("Unresolved Hatch source context");
  const value = serializePythonSource(source);
  return value;
};

const HATCH_SOURCE_FIELDS = new Set([
  "path",
  "git",
  "url",
  "index",
  "workspace",
  "editable",
  "subdirectory",
  "branch",
  "tag",
  "rev",
]);
