import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { TomlError } from "smol-toml";
import type { PastoralistJSON } from "../../../types";
import type { DependencyManifest } from "../../../core/dep-tracker";
import { isRecord } from "../../../utils";
import type { NativeProject } from "../../types";
import {
  readPythonToml,
  pythonWorkspacePath,
  pythonWorkspaceMembers,
  pythonRelativePath,
} from "../utils";
import type { PythonDeclaration } from "../types";
import { PYTHON_MANIFEST_FILENAME } from "../constants";
import { UV_LOCK_FILENAME } from "./constants";
import {
  readUvManifest,
  readUvOverrides,
  readUvDeclarations,
  readUvSources,
  uvSettings,
} from "./utils";
import { readUvTracking } from "./lockfile";

export const detectUvProject = (root: string, hasJavaScriptManifest: boolean): boolean => {
  const selected = resolve(root, PYTHON_MANIFEST_FILENAME);
  if (!existsSync(selected)) return false;
  try {
    const path = pythonWorkspacePath(selected, "uv");
    if (!existsSync(path)) return false;
    if (existsSync(resolve(root, UV_LOCK_FILENAME))) return true;
    const document = readPythonToml(path);
    const detected = declaresUv(document);
    return detected;
  } catch (error) {
    const unrelatedMalformedToml = hasJavaScriptManifest && error instanceof TomlError;
    if (unrelatedMalformedToml) return false;
    throw error;
  }
};

export const loadUvProject = (selected: string) => {
  const path = pythonWorkspacePath(selected, "uv");
  const root = dirname(path);
  const document = readPythonToml(path);
  const supported = declaresUv(document) || existsSync(resolve(root, UV_LOCK_FILENAME));
  if (!supported)
    throw new Error(`Unsupported Python package manager at ${path}; expected [tool.uv] or uv.lock`);
  const manifest = readUvManifest(path, document);
  const paths = pythonWorkspaceMembers(path, uvSettings(document).workspace);
  const manifests = paths.map((member) => readUvManifest(member, readPythonToml(member)));
  const overrides = readUvOverrides(document);
  const { dependencies, version } = manifest;
  const name = manifest.name ?? "root";
  const config: PastoralistJSON = { name, version, dependencies, overrides };
  const snapshot = readUvTracking(root, manifests);
  const nativeProject = uvNativeProject(document, manifests, snapshot, root);
  const project = { config, nativeProject };
  return project;
};

const uvNativeProject = (
  document: Record<string, unknown>,
  manifests: DependencyManifest[],
  snapshot: Pick<NativeProject, "tracking" | "packageCount">,
  root: string,
): NativeProject => {
  const rootDeclarations = readUvDeclarations(document, "pyproject.toml");
  const memberDeclarations = uvMemberDeclarations(root, manifests);
  const allDeclarations = rootDeclarations.concat(memberDeclarations);
  const extended =
    manifests.length > 1 ||
    allDeclarations.some((item) => item.kind !== "override" || item.scope !== "");
  const declarations = extended ? allDeclarations : undefined;
  const sources = manifests.map((manifest) => pythonRelativePath(root, manifest.path));
  const fields: Pick<NativeProject, "manager" | "declarations" | "manifests" | "root" | "sources"> =
    { manager: "uv", declarations, manifests, root, sources };
  const nativeProject = Object.assign({ input: "pyproject.toml" }, snapshot, fields);
  return nativeProject;
};

const uvMemberDeclarations = (
  root: string,
  manifests: DependencyManifest[],
): PythonDeclaration[] => {
  const members = manifests.slice(1);
  const declarations = members.flatMap(({ path }) => uvMemberSources(root, path));
  return declarations;
};

const uvMemberSources = (root: string, path: string): PythonDeclaration[] => {
  const source = pythonRelativePath(root, path);
  const document = readPythonToml(path);
  const sources = readUvSources(document, source);
  const member = dirname(source);
  const memberScope = `member:${member}`;
  const scoped = sources.map((declaration) => {
    const hasScope = declaration.scope.length > 0;
    const scope = hasScope ? `${memberScope}; ${declaration.scope}` : memberScope;
    const result = Object.assign({}, declaration, { scope });
    return result;
  });
  return scoped;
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
