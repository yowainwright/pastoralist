import { dirname } from "node:path";
import type { PythonDeclaration, PythonProject } from "../types";
import {
  createPythonProject,
  pythonMarkerScope,
  pythonRelativePath,
  pythonRequirement,
  sanitizePythonValue,
} from "../utils";
import { readPythonRequirementFile, stripRequirementHashes } from "./utils";

export const loadPipProject = (path: string, root = dirname(path)): PythonProject => {
  const sources = new Set<string>();
  const entries = readPythonRequirementFile(path, root, sources);
  const declarations = entries.flatMap((entry) => requirementDeclaration(entry));
  const project = createPythonProject(path, "pip", declarations, root);
  const input = pythonRelativePath(root, path);
  const inputSources = Array.from(sources);
  const fields = { input, sources: inputSources };
  const nativeProject = Object.assign({}, project.nativeProject, fields);
  const result = Object.assign({}, project, { nativeProject });
  return result;
};

const requirementDeclaration = (entry: {
  requirement: string;
  source: string;
  constraint: boolean;
}): PythonDeclaration[] => {
  const requirement = stripRequirementHashes(entry.requirement);
  const [name, specifier] = pythonRequirement(requirement);
  const direct = /^(?:\[[^\]]+\])?\s*@/.test(specifier);
  const exact = isExactPin(specifier);
  const kind = requirementKind(entry.constraint, direct);
  const tracked = entry.constraint || direct || exact;
  const empty: PythonDeclaration[] = [];
  if (!tracked) return empty;
  const value = sanitizePythonValue(specifier);
  const scope = pythonMarkerScope(requirement);
  const { source } = entry;
  const declaration: PythonDeclaration = { name, value, kind, source, scope, ecosystem: "PyPI" };
  const declarations = [declaration];
  return declarations;
};

const isExactPin = (specifier: string): boolean => {
  const normalized = specifier.replace(/^((?:\[[^\]]+\])?\s*)\(([^()]*)\)(?=\s*(?:;|$))/, "$1$2");
  const exact = /^(?:\[[^\]]+\])?\s*={2,3}\s*[^,;*\s]+\s*(?:;|$)/.test(normalized);
  return exact;
};

const requirementKind = (constraint: boolean, direct: boolean): PythonDeclaration["kind"] => {
  if (constraint) return "constraint";
  if (direct) return "source";
  return "pin";
};
