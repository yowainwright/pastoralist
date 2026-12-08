import { parseDocument } from "yaml";
import { isRecord } from "../../../utils";
import { sanitizePythonValue } from "../utils";

export const readNativeYaml = (content: string): Record<string, unknown> => {
  const document = parseDocument(content, { schema: "core", uniqueKeys: true, version: "1.2" });
  const invalid = document.errors.length > 0 || document.warnings.length > 0;
  if (invalid) throw new Error("Invalid YAML or unsupported YAML tag");
  const data: unknown = document.toJS({ maxAliasCount: 20 });
  if (!isRecord(data)) throw new Error("Expected a native YAML mapping");
  return data;
};

export const readCondaPins = (
  content: string,
  pinFile = false,
): Array<{ name: string; value: string }> => {
  if (/#\s*\[/.test(content)) throw new Error("Conda selectors are not supported in pin inputs");
  const values = pinFile ? pinFileLines(content) : readNativeYaml(content).pinned_packages;
  const empty: Array<{ name: string; value: string }> = [];
  if (values === undefined) return empty;
  const valid = Array.isArray(values) && values.every((value) => typeof value === "string");
  if (!valid) throw new Error("Expected a list of Conda pin strings");
  const pins = values.map(condaPin);
  return pins;
};

const pinFileLines = (content: string): string[] => {
  const lines = content.split(/\r?\n/).map((line) => line.replace(/#.*$/, "").trim());
  const pins = lines.filter(Boolean);
  return pins;
};

const condaPin = (raw: string): { name: string; value: string } => {
  const value = sanitizePythonValue(raw.trim());
  const packageSpec = value.split("::").at(-1) ?? "";
  const match = /^([A-Za-z0-9_.-]+)(?:[\s=<>!~][A-Za-z0-9_.+*,=<>!~| -]+)?$/.exec(packageSpec);
  if (!match) throw new Error("Unsupported Conda pin MatchSpec");
  const [, name] = match;
  const pin = { name, value };
  return pin;
};
