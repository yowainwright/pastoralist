import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { TomlError } from "smol-toml";
import type { PastoralistJSON } from "../../../types";
import type { NativeProject } from "../../types";
import {
  readPythonToml,
  pythonWorkspacePath,
  pythonWorkspaceMembers,
  pythonRequirement,
  sanitizePythonValue,
  pythonMarkerScope,
} from "../utils";
import type { PythonDeclaration } from "../types";
import { readPythonRequirementFile, stripRequirementHashes } from "../pip/utils";
import { PYTHON_MANIFEST_FILENAME } from "../constants";
import { PDM_LOCK_FILENAME } from "./constants";
import { declaresPdm, readPdmManifest, readPdmOverrides, pdmSettings } from "./utils";
import { readPdmTracking } from "./lockfile";

type PdmProjectFields = Pick<NativeProject, "manager" | "declarations" | "root" | "sources">;

export const detectPdmProject = (root: string, hasJavaScriptManifest: boolean): boolean => {
  const selected = resolve(root, PYTHON_MANIFEST_FILENAME);
  if (!existsSync(selected)) return false;
  try {
    const path = pythonWorkspacePath(selected, "pdm");
    if (existsSync(resolve(root, PDM_LOCK_FILENAME))) return true;
    const document = readPythonToml(path);
    const detected = declaresPdm(document);
    return detected;
  } catch (error) {
    const unrelatedMalformedToml = hasJavaScriptManifest && error instanceof TomlError;
    if (unrelatedMalformedToml) return false;
    throw error;
  }
};

export const loadPdmProject = (selected: string, overrideSource?: string) => {
  const path = pythonWorkspacePath(selected, "pdm");
  const root = dirname(path);
  const visitedSources = new Set<string>();
  const document = readPythonToml(path);
  const { manifest, version, lockfile } = readPdmManifest(path, document);
  const fileDeclarations = pdmFileDeclarations(path, overrideSource, visitedSources);
  const overrides = fileDeclarations ? {} : readPdmOverrides(document);
  const { dependencies, name = "root" } = manifest;
  const config: PastoralistJSON = { name, version, dependencies, overrides };
  const paths = pythonWorkspaceMembers(path, pdmSettings(document).workspace);
  const declarations = fileDeclarations ?? pdmWorkspaceDeclarations(paths, overrides);
  const trackingOverrides = pdmTrackingOverrides(fileDeclarations, overrides);
  const snapshot = pdmWorkspaceTracking(paths, trackingOverrides, lockfile);
  const sources = overrideSource ? Array.from(visitedSources) : ["pyproject.toml"];
  const fields: PdmProjectFields = { manager: "pdm", declarations, root, sources };
  const nativeProject = Object.assign({ input: "pyproject.toml" }, snapshot, fields);
  const project = { config, nativeProject };
  return project;
};

const pdmTrackingOverrides = (
  declarations: PythonDeclaration[] | undefined,
  overrides: Record<string, string>,
): Record<string, string> => {
  if (!declarations) return overrides;
  const global = declarations.filter((declaration) => declaration.scope === "");
  const entries = global.map(({ name, value }) => {
    const specifier = value.replace(/^@\s*/, "");
    const entry = [name, specifier];
    return entry;
  });
  const effective = Object.fromEntries(entries);
  return effective;
};

const pdmWorkspaceTracking = (
  paths: string[],
  overrides: Record<string, string>,
  lockfile: string,
) => {
  const members = paths.map((member) => readPdmManifest(member, readPythonToml(member)));
  const snapshots = members.map((member) =>
    readPdmTracking(Object.assign({}, member, { overrides, lockfile })),
  );
  const tracking = Object.assign({}, ...snapshots.map((snapshot) => snapshot.tracking));
  const { packageCount } = snapshots[0];
  const manifests = members.map((member) => member.manifest);
  const snapshot = { tracking, packageCount, manifests };
  return snapshot;
};

const pdmWorkspaceDeclarations = (
  paths: string[],
  overrides: Record<string, string>,
): PythonDeclaration[] | undefined => {
  if (paths.length === 1) return undefined;
  const declarations = Object.entries(overrides).map(([name, raw]): PythonDeclaration => {
    const value = sanitizePythonValue(raw);
    const declaration: PythonDeclaration = {
      name,
      value,
      source: "pyproject.toml",
      scope: "",
      kind: "override",
      ecosystem: "PyPI",
    };
    return declaration;
  });
  return declarations;
};

const pdmFileDeclarations = (
  path: string,
  overrideSource?: string,
  sources = new Set<string>(),
): PythonDeclaration[] | undefined => {
  if (!overrideSource) return undefined;
  const root = dirname(path);
  const selected = resolve(root, overrideSource);
  const entries = readPythonRequirementFile(selected, root, sources);
  const declarations = entries.map(pdmFileDeclaration);
  return declarations;
};

const pdmFileDeclaration = ({
  requirement,
  source,
}: {
  requirement: string;
  source: string;
}): PythonDeclaration => {
  const cleanRequirement = stripRequirementHashes(requirement);
  const [name, specifier] = pythonRequirement(cleanRequirement);
  const value = sanitizePythonValue(specifier);
  const scope = pythonMarkerScope(cleanRequirement);
  const kind: PythonDeclaration["kind"] = "override";
  const ecosystem: PythonDeclaration["ecosystem"] = "PyPI";
  const fields = { source, scope, kind, ecosystem };
  const declaration = Object.assign({ name, value }, fields);
  return declaration;
};
