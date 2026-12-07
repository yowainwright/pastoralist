import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { TomlError } from "smol-toml";
import type { PastoralistJSON } from "../../../types";
import type { NativeProject } from "../../types";
import { readPythonToml } from "../utils";
import { PYTHON_MANIFEST_FILENAME } from "../constants";
import { PDM_LOCK_FILENAME } from "./constants";
import { declaresPdm, readPdmManifest, readPdmOverrides } from "./utils";
import { readPdmTracking } from "./lockfile";

export const detectPdmProject = (root: string, hasJavaScriptManifest: boolean): boolean => {
  const path = resolve(root, PYTHON_MANIFEST_FILENAME);
  if (!existsSync(path)) return false;
  if (existsSync(resolve(root, PDM_LOCK_FILENAME))) return true;
  try {
    const document = readPythonToml(path);
    const detected = declaresPdm(document);
    return detected;
  } catch (error) {
    const unrelatedMalformedToml = hasJavaScriptManifest && error instanceof TomlError;
    if (unrelatedMalformedToml) return false;
    throw error;
  }
};

export const loadPdmProject = (path: string) => {
  const document = readPythonToml(path);
  const { manifest, version, requirements, lockfile } = readPdmManifest(path, document);
  const overrides = readPdmOverrides(document);
  const { dependencies } = manifest;
  const name = manifest.name ?? "root";
  const config: PastoralistJSON = { name, version, dependencies, overrides };
  const input = { manifest, requirements, overrides, lockfile };
  const { tracking, packageCount } = readPdmTracking(input);
  const nativeProject: NativeProject = { manager: "pdm", tracking, packageCount };
  const project = { config, nativeProject };
  return project;
};
