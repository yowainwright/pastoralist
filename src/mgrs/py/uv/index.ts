import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { TomlError } from "smol-toml";
import type { PastoralistJSON } from "../../../types";
import { isRecord } from "../../../utils";
import type { NativeProject } from "../../types";
import { readPythonToml } from "../utils";
import { PYTHON_MANIFEST_FILENAME } from "../constants";
import { UV_LOCK_FILENAME } from "./constants";
import { readUvManifest, readUvOverrides } from "./utils";
import { readUvTracking } from "./lockfile";

export const detectUvProject = (root: string, hasJavaScriptManifest: boolean): boolean => {
  const path = resolve(root, PYTHON_MANIFEST_FILENAME);
  if (!existsSync(path)) return false;
  if (existsSync(resolve(root, UV_LOCK_FILENAME))) return true;
  try {
    const document = readPythonToml(path);
    const detected = declaresUv(document);
    return detected;
  } catch (error) {
    const unrelatedMalformedToml = hasJavaScriptManifest && error instanceof TomlError;
    if (unrelatedMalformedToml) return false;
    throw error;
  }
};

export const loadUvProject = (path: string) => {
  const root = dirname(path);
  const document = readPythonToml(path);
  const supported = declaresUv(document) || existsSync(resolve(root, UV_LOCK_FILENAME));
  if (!supported)
    throw new Error(`Unsupported Python package manager at ${path}; expected [tool.uv] or uv.lock`);
  const manifest = readUvManifest(path, document);
  const overrides = readUvOverrides(document);
  const { dependencies, version } = manifest;
  const name = manifest.name ?? "root";
  const config: PastoralistJSON = { name, version, dependencies, overrides };
  const { tracking, packageCount } = readUvTracking(root, [manifest]);
  const nativeProject: NativeProject = { manager: "uv", tracking, packageCount };
  const project = { config, nativeProject };
  return project;
};

const declaresUv = ({ tool }: Record<string, unknown>): boolean => {
  if (!isRecord(tool)) return false;
  const settings = tool.uv;
  if (!isRecord(settings)) return false;
  const keys = Object.keys(settings);
  const onlyPip = keys.length === 1 && keys[0] === "pip";
  const declared = !onlyPip;
  return declared;
};
