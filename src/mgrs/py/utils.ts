import { readFileSync } from "node:fs";
import { parse } from "smol-toml";
import type { Options } from "../../types";

export const readPythonToml = (path: string): Record<string, unknown> => {
  const content = readFileSync(path, "utf8");
  const document = parse(content);
  return document;
};

export const pythonRequirement = (requirement: string): [string, string] => {
  const match = /^([a-z0-9](?:[a-z0-9._-]*[a-z0-9])?)(?=[\s[<>=!~@;(]|$)([\s\S]*)$/i.exec(
    requirement.trim(),
  );
  if (!match) throw new Error(`Unsupported Python requirement: ${requirement}`);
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
